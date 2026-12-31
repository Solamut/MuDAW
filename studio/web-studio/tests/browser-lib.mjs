// SPDX-License-Identifier: AGPL-3.0-only
// 瀏覽器測試共用：無頭、靜音、假的麥克風裝置，不碰真的麥克風。
// 要 Playwright：npm i --no-save playwright（或 PW=別處的 playwright／playwright-core 路徑）。
// 瀏覽器：BROWSER=執行檔路徑；沒給就用 Playwright 自己下載的 Chromium。
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execSync} from 'node:child_process';
const pw = createRequire(import.meta.url)(process.env.PW ?? 'playwright');

const memoryUsed = () => {
  try {
    if (process.platform === 'darwin') return 100 - Number(execSync('memory_pressure', {stdio: ['ignore', 'pipe', 'ignore']}).toString().match(/free percentage: (\d+)/)[1]);
    if (process.platform === 'linux') { const m = readFileSync('/proc/meminfo', 'utf8'), g = k => Number(m.match(new RegExp(`${k}:\\s+(\\d+)`))[1]); return 100 - g('MemAvailable') / g('MemTotal') * 100; }
  } catch { /* 量不到就不管 */ }
  return 0;
};
// ENGINE=webkit：接近 iPhone 的引擎（沒有假麥克風，錄音要略過）。
export async function launch() {
  const browser = process.env.ENGINE === 'webkit' ? await pw.webkit.launch({headless: true}) : await pw.chromium.launch({executablePath: process.env.BROWSER, headless: true,
    args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']});
  const close = browser.close.bind(browser);
  const dog = setInterval(() => { const used = memoryUsed(); if (used >= Number(process.env.WATCHDOG ?? 92)) { console.log(`系統記憶體用到 ${used}%，關掉瀏覽器`); close().catch(() => {}); } }, 3000);
  browser.close = async () => { clearInterval(dog); await close(); };
  return browser;
}
// 用 http://127.0.0.1 開（分頁鎖、麥克風都要安全環境），並記下每一個連線：只能有載入頁面，和用到效果器時的 fx/。down 設成 true 模擬效果器下載不到。
// 網址要用 127.0.0.1：測試用的建置只准從本機的 fx/ 載入效果器。
export async function serve() {
  const root = resolve('web-studio/dist'), hits = [];
  const server = createServer(async (q, r) => { hits.push(`${q.method} ${q.url}`); 
    const fx = q.url.match(/^\/(fx\/[\w-]+\.js)$/)?.[1];
    if (fx && api.down) { r.statusCode = 503; return r.end(); }
    if (fx && api.slow) await new Promise(ok => setTimeout(ok, api.slow));
    r.setHeader('content-type', fx ? 'text/javascript' : 'text/html; charset=utf-8');
    try { r.end(readFileSync(resolve(root, fx ?? 'index.html'))); } catch { r.statusCode = 404; r.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const api = {hits, down: false, slow: 0, url: (q = '') => `http://127.0.0.1:${server.address().port}/?mute&lang=zh-TW${q}`, close: () => server.close(), unref: () => server.unref()};
  return api;
}
