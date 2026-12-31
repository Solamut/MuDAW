// SPDX-License-Identifier: AGPL-3.0-only
// 把錄音室包成 index.html，加上 fx/ 裡一款一個的效果器核心（用到才下載）。要從 localhost 或 https 打開。
// 用法（在 studio/ 執行）：node web-studio/build.mjs build-web web-studio/dist
// 每個模組包在自己的函式裡（名字不會互撞），import/export 換成物件存取；不做壓縮，原始碼完整留在檔案裡（AGPL）。
import {readFileSync, writeFileSync, mkdirSync, rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {brotliCompressSync, constants} from 'node:zlib';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {dirname, resolve, relative} from 'node:path';
import {ORDER} from './src/core/tools.mjs';
import {SITE} from './src/ui/strings.mjs';

const here = dirname(fileURLToPath(import.meta.url)), studio = resolve(here, '..');
const read = p => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

export function bundle(entry) {
  const order = [], seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = read(file);
    for (const m of src.matchAll(/^import\s+(?:\{[^}]*\}|\*\s+as\s+\w+)\s+from\s+'([^']+)';?$/gm)) visit(resolve(dirname(file), m[1].split('?')[0]));
    order.push(file);
  };
  visit(resolve(entry));
  const name = f => relative(studio, f).replace(/\\/g, '/');
  const parts = order.map(file => {
    let src = read(file);
    const names = [];
    src = src.replace(/^import\s+(\{[^}]*\}|\*\s+as\s+(\w+))\s+from\s+'([^']+)';?$/gm, (_, what, star, path) => {
      const key = name(resolve(dirname(file), path));
      if (star) return `const ${star} = __m[${JSON.stringify(key)}];`;
      return `const ${what.replace(/\s+as\s+/g, ': ')} = __m[${JSON.stringify(key)}];`;
    });
    src = src.replace(/^export\s+((?:async\s+)?function\*?|class|const|let)\s+(\w+)(.*)$/gm, (_, kind, first, rest) => {
      names.push(first);
      if (kind === 'const' || kind === 'let') {
        // 同一行宣告好幾個：export const A = 1, B = 2;（只看最外層的逗號）
        let depth = 0, cur = '';
        for (const ch of rest) {
          if ('([{'.includes(ch)) ++depth; else if (')]}'.includes(ch)) --depth;
          if (ch === ',' && depth === 0) { const m = cur.match(/^\s*(\w+)\s*=/); if (m && cur !== rest) names.push(m[1]); cur = ''; continue; }
          cur += ch;
        }
        const m = cur.match(/^\s*(\w+)\s*=/);
        if (m && cur.trim() !== rest.trim()) names.push(m[1]);
      }
      return `${kind} ${first}${rest}`;
    });
    if (/^\s*(import|export)\s/m.test(src)) throw new Error(`${name(file)} 有打包程式看不懂的 import/export`);
    return `__m[${JSON.stringify(name(file))}] = (() => {\n${src}\nreturn {${[...new Set(names)].join(', ')}};\n})();`;
  });
  return `'use strict';\nconst __m = {};\n${parts.join('\n')}\n`;
}

const mime = {svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp'};
const art = n => `data:${mime[n.split('.').pop()]};base64,${readFileSync(resolve(here, 'src/ui/art', n)).toString('base64')}`;

// 效果器只准從這個資料夾載入，同網域的其他程式（沐玖 APP）一樣擋掉。正式網址換了要一起改。
const FX_LIVE = 'https://mujiu.solamut.com/daw/fx/', FX_LOCAL = 'http://127.0.0.1:*/fx/ http://localhost:*/fx/';

export function build(wasmDir = 'build-web', release = false) {
  // AGPL 第 13 條：正式站的「原始碼」要指到這一版，不是一直在變的主分支。要在算 CSP 雜湊之前換好。
  const sha = process.env.GITHUB_SHA ?? '', link = `source: '${SITE.source}'`;
  let app = bundle(resolve(here, 'src/main.mjs'));
  if (/^[0-9a-f]{40}$/.test(sha)) {
    if (!app.includes(link)) throw new Error('找不到原始碼連結');
    app = app.replace(link, `source: '${SITE.source}/tree/${sha}'`);
  }
  const worker = bundle(resolve(here, 'src/audio/render.worker.mjs'));
  const mixer = bundle(resolve(here, 'src/audio/mixer.worklet.mjs'));
  const recorder = bundle(resolve(here, 'src/audio/recorder.worklet.mjs'));
  for (const s of [app, worker, mixer, recorder]) if (/<\/script|<!--/i.test(s)) throw new Error('程式碼不能直接放進網頁');
  const css = read(resolve(here, 'src/ui/mujiu.css')) + read(resolve(here, 'src/ui/mobile.css'));
  const cssDone = css.replace(/url\(art\/([\w.-]+)\)/g, (_, n) => `url(${art(n)})`);
  const hash = createHash('sha256').update(app).digest('base64');
  // connect-src 'none'：禁止程式用 fetch、XHR、WebSocket、sendBeacon 對外連線。之後要加伴奏下載，先改隱私說明再放行。
  // blob: 只給自己產生的背景程式與 AudioWorklet。fx/ 是用到才載入的效果器（另外核對 SRI 雜湊）。
  const csp = `default-src 'none'; script-src 'sha256-${hash}' ${release ? FX_LIVE : FX_LOCAL} blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
  const wasm = Object.fromEntries(ORDER.map(id => [id, readFileSync(resolve(wasmDir, `${id}-simd.wasm`))]));
  // 效果器核心各自一個檔，檔名帶內容雜湊，可以永久快取。用 <script> 載入而不是 fetch，connect-src 才能維持 'none'。
  const fx = Object.fromEntries(ORDER.map(id => {
    const js = `// SPDX-License-Identifier: AGPL-3.0-only\n(self.mujiuFx ??= {}).${id} = '${wasm[id].toString('base64')}';\n`, sum = createHash('sha384').update(js).digest();
    return [id, {src: `fx/${id}-${sum.toString('hex').slice(0, 12)}.js`, sri: `sha384-${sum.toString('base64')}`, js}];
  }));
  const cores = `<script type="text/plain" id="fx-list">${JSON.stringify(Object.fromEntries(Object.entries(fx).map(([id, {src, sri}]) => [id, {src, sri}])))}</script>`;
  const arts = ORDER.map(id => `<script type="text/plain" id="art-${id}">${art(id + '.svg')}</script>`).join('\n');
  const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const legalFiles = ['web-studio/NOTICE.txt', 'core/push/COPYING.libebur128', 'core/room/LICENSE.nara-wpe', 'core/space/LICENSE.CloudSeed', 'web-studio/ART-LICENSE.md', 'LICENSE'];
  const legal = [...legalFiles.map(f => read(resolve(studio, f)).trim())].join(`\n\n${'='.repeat(60)}\n\n`);
  const fill = {csp, css: cssDone, app, worker, mixer, recorder, cores, arts, legal: escape(legal)};
  const html = read(resolve(here, 'src/ui/index.src.html')).replace(/\{\{(?:art:([\w.-]+)|(\w+))\}\}/g, (_, a, k) => a ? art(a) : fill[k]);
  // 成品再核對一次：雜湊對不上，瀏覽器會擋掉整支程式。
  const run = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  if (!run || !html.includes(`sha256-${createHash('sha256').update(run).digest('base64')}`)) throw new Error('CSP 雜湊和程式碼不符');
  return {html, app, worker, mixer, recorder, fx};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), [wasmDir = 'build-web', out = 'web-studio/dist'] = args.filter(a => !a.startsWith('--'));
  // 公開部署用 --release：營運者與聯絡方式沒填就不給過（個資法第 8 條要告知）。
  if (args.includes('--release') && !(SITE.operator && SITE.contact)) { console.error('src/ui/strings.mjs 的 SITE.operator 與 SITE.contact 還沒填，不能公開部署。'); process.exit(1); }
  const {html, fx} = build(wasmDir, args.includes('--release'));
  mkdirSync(out, {recursive: true});
  writeFileSync(resolve(out, 'index.html'), html);
  writeFileSync(resolve(out, '_headers'), readFileSync(resolve(here, 'public/_headers')));
  // 先壓好，由 edge.mjs 送出：下載量約剩三分之一。
  const pack = raw => brotliCompressSync(raw, {params: {[constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length}});
  const raw = Buffer.from(html), br = pack(raw);
  writeFileSync(resolve(out, 'index.html.br'), br);
  rmSync(resolve(out, 'fx'), {recursive: true, force: true}); mkdirSync(resolve(out, 'fx'));
  let each = 0;
  for (const {src, js} of Object.values(fx)) { const b = pack(Buffer.from(js)); each += b.length; writeFileSync(resolve(out, src), js); writeFileSync(resolve(out, `${src}.br`), b); }
  console.log(`index.html ${(raw.length / 1e6).toFixed(2)} MB，Brotli ${(br.length / 1e3).toFixed(0)} KB；效果器用到才下載，全部共 ${(each / 1e3).toFixed(0)} KB`);
}
