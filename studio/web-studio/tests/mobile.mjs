// SPDX-License-Identifier: AGPL-3.0-only
// 手機版從頭用一遍。改自上游 ScissorSound 的 tests/mobile.mjs。
// 在 studio/ 先 build 再執行：node web-studio/tests/mobile.mjs（ENGINE=webkit 不測錄音）
import {resolve} from 'node:path';
import {mkdirSync, readFileSync} from 'node:fs';
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24, readWav24} from '../src/core/wav.mjs';
import {MOBILE} from '../src/ui/mobile-strings.mjs';

const shots = resolve('web-studio/dist/shots'), kit = process.env.ENGINE === 'webkit';
mkdirSync(shots, {recursive: true});
let ran = 0, bad = 0;
const check = (ok, what, detail = '') => { ++ran; if (!ok) ++bad; console.log(`${ok ? '✔' : '✖'} ${what}${detail ? ` — ${detail}` : ''}`); };
const wav = (ch, s, k = 1) => Buffer.from(wav24(voice(48000, ch, s).map(x => x.map(v => v * k)), 48000).bytes), bk = wav(2, 8, .5), dryV = wav(1, 6);
const site = await serve(), browser = await launch(), errors = [], pages = new Set();
// 印出當下的狀態，偶發的問題才查得到
const scene = async () => { for (const p of pages) console.log('  狀態', await p.evaluate(() => { const s = window.__studio; return JSON.stringify({clicks: window.__clicks, sel: s.ui.sel, tracks: s.project.tracks.map(t => [t.id, t.preset, t.clips.length, t.chain.map(x => x.id).join()]), busy: s.ui.busy, exporting: !!s.ui.exporting, main: document.querySelector('.m-main').innerText.slice(0, 160)}); }).catch(e => e.message)); };
async function open(lang, w = 390, h = 844, {init, ua, query = '', locale} = {}) {
  const ctx = await browser.newContext({viewport: {width: w, height: h}, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true, ...(locale ? {locale} : {}), ...(ua ? {userAgent: ua} : {})});
  await ctx.addInitScript(() => { window.__clicks = []; document.addEventListener('click', e => { const b = e.target.closest?.('[data-act]'); window.__clicks.push([Math.round(performance.now()), b?.dataset.act ?? e.target.id ?? '', b?.dataset.id ?? '', e.target.isConnected].join(' ')); }, true); });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000); page.what = lang; pages.add(page); page.on('close', () => pages.delete(page));
  page.on('pageerror', e => errors.push(`${lang}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${lang}: ${m.text()}`); });
  await page.goto(site.url(query).replace('lang=zh-TW', lang ? `lang=${lang}` : 'x'));
  await page.waitForFunction(() => window.__studio?.mob);
  await page.waitForTimeout(200);
  return page;
}
// 版面：不橫向捲、不重疊、夠大、沒被切掉、語言沒混到。
const audit = (page, lang) => page.evaluate(lang => {
  const out = [], root = document.querySelector('#mapp'), dlg = document.querySelector('dialog[open]'), scope = dlg ?? root, de = document.documentElement;
  if (de.scrollWidth > de.clientWidth) out.push(`橫向溢出 ${de.scrollWidth}>${de.clientWidth}`);
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const hit = [...scope.querySelectorAll('button,.seg span,.m-check,.m-name,input[type=range],a.link-btn')].filter(e => seen(e) && (dlg || !e.closest('dialog,.m-toast')));
  const label = e => (e.dataset.act ?? e.id ?? e.className) + ':' + (e.textContent ?? '').trim().slice(0, 14);
  for (const e of hit) { const r = e.getBoundingClientRect(); if (r.height < 43.5 || (r.width < 43.5 && !e.matches('.link-btn'))) out.push(`太小 ${label(e)} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`); if (e.scrollWidth > e.clientWidth + 1 && e.tagName === 'BUTTON' && !e.matches('.m-tr-name')) out.push(`字超出 ${label(e)}`);
    if (!e.closest('.m-chips,.m-chain,.m-who') && (r.left < -.5 || r.right > de.clientWidth + .5)) out.push(`超出畫面 ${label(e)}`); }
  const zone = e => e.closest('.m-dock,.m-top,.m-main,dialog')?.className;
  for (let i = 0; i < hit.length; ++i) for (let j = i + 1; j < hit.length; ++j) { const a = hit[i], b = hit[j]; if (zone(a) !== zone(b) || a.contains(b) || b.contains(a)) continue; const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) out.push(`重疊 ${label(a)} × ${label(b)}`); }
  for (const e of scope.querySelectorAll('button,p,span,b,small')) if (seen(e) && parseFloat(getComputedStyle(e).fontSize) < 13 && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && !e.closest('.seal')) out.push(`字太小 ${label(e)}`);
  const text = [...scope.querySelectorAll('*')].filter(e => !e.closest('.seg') && seen(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())).map(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' ')).join('\n') + [...scope.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join('\n');
  if (/undefined|\{[abc]\}|NaN/.test(text)) out.push('缺字');
  const m = lang === 'en' && /[\u3400-\u9fff]/.exec(text); if (m) out.push(`英文版有中文：${text.slice(Math.max(0, m.index - 10), m.index + 10)}`);
  for (const b of scope.querySelectorAll('button')) if (seen(b) && !b.textContent.trim() && !b.getAttribute('aria-label')) out.push(`圖示沒有名稱 ${label(b)}`);
  return out;
}, lang);
const good = async (page, lang, what) => { const r = await audit(page, lang); check(!r.length, `${lang} ${page.viewportSize().width}：${what}`, r.join('；')); };
const settled = page => page.waitForTimeout(250).then(() => page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id)); }, null, {timeout: 60000}));
const pick = async (page, sel, name, buffer) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.tap(sel)]); await c.setFiles({name, mimeType: 'audio/wav', buffer}); };
const snap = (page, name) => page.screenshot({path: `${shots}/${kit ? 'webkit-' : ''}m-${name}.png`});
async function song(page) {
  await pick(page, '[data-act="backing"]', '伴奏.wav', bk); await page.waitForFunction(() => window.__studio.project.tracks[0].clips.length === 1);
  await pick(page, '.m-track:nth-of-type(2) [data-act="load"]', '人聲.wav', dryV); await page.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1);
}
async function save(page) {
  await page.tap('[data-act="export"]'); await page.waitForSelector('[data-act="download"]', {timeout: 60000});
  const [d] = await Promise.all([page.waitForEvent('download'), page.tap('[data-act="download"]')]);
  return {name: d.suggestedFilename(), raw: new Uint8Array(readFileSync(await d.path()))};
}

async function layout(lang, w, h) {
  const page = await open(lang, w, h);
  await good(page, lang, '開場'); await snap(page, `${lang}-${w}-home`);
  await song(page); await page.waitForTimeout(400);
  await page.tap('.m-chips [data-id="cloud"]'); await settled(page); await good(page, lang, '工作畫面'); await snap(page, `${lang}-${w}-work`);
  await page.tap('.m-track:nth-of-type(2) [data-act="more"]'); await good(page, lang, '更多');
  await page.evaluate(() => scrollTo(0, 99999)); await page.waitForTimeout(100); await snap(page, `${lang}-${w}-mix`);
  await page.tap('#mSet'); await good(page, lang, '設定'); await snap(page, `${lang}-${w}-set`); check(!await page.isVisible('#rowLayout') && await page.isVisible('#devIn'), '手機設定沒有桌機的版面大小'); await page.tap('#settingsClose');
  await page.tap('#mSave'); await page.waitForTimeout(150); await good(page, lang, '本機資料'); await page.tap('#dataClose');
  await page.context().close();
}
async function flow() {
  const page = await open('zh-TW', 375, 812), st = f => page.evaluate(f);
  await song(page);
  check(await st(() => window.__studio.project.tracks[1].clips.length) === 1, '匯入伴奏與人聲');
  await page.tap('.m-chips [data-id="cloud"]'); await settled(page);
  await page.tap('.m-play'); await page.waitForFunction(() => window.__studio.ui.playing && window.__studio.ui.pos > 9600, null, {timeout: 30000});
  const lv = () => page.evaluate(async () => { const s = window.__studio, id = s.project.tracks[1].id; let a = 0, b = 0; for (let k = 0; k < 12; ++k) { await new Promise(r => setTimeout(r, 45)); a = Math.max(a, s.ui.meters.tracks[id] ?? 0); b = Math.max(b, s.ui.meters.tracks[`${id}#dry`] ?? 0); } return [a, b]; });
  const wet = await lv(); await page.tap('[data-act="before"]'); await page.waitForTimeout(150); const raw = await lv(); await page.tap('[data-act="after"]'); await page.waitForTimeout(150); const back = await lv();
  check(wet[0] > 0 && !wet[1] && !raw[0] && raw[1] > 0 && back[0] > 0 && !back[1], '原音／調聲後：播放中直接換', JSON.stringify([wet, raw, back].map(x => x.map(v => +v.toFixed(3)))));
  check(await st(() => window.__studio.mob.dry.size) === 0, '切回來就把原音那份記憶體還掉');
  if (!kit) {
    const a = await save(page), f = readWav24(a.raw);
    let peak = 0; for (const x of f.channels[0]) peak = Math.max(peak, Math.abs(x));
    check(f.rate === 48000 && f.channels.length === 2 && peak > .05, '匯出：24-bit 立體聲 WAV，有聲音', `${a.name}，${(f.channels[0].length / 48000).toFixed(1)} 秒`);
    await good(page, 'zh-TW', '匯出完成'); await snap(page, 'export');
    await page.tap('[data-act="sheet-close"]'); await page.tap('[data-act="before"]'); const b = await save(page);
    check(Buffer.compare(Buffer.from(a.raw), Buffer.from(b.raw)) === 0, '停在「原音」時匯出，存下來的仍是調好的'); await page.tap('[data-act="sheet-close"]');
    // 匯出中取消
    await page.tap('[data-act="export"]'); await page.evaluate(() => document.querySelector('.m-dlg').close()); await page.waitForTimeout(500);
    check(!await st(() => window.__studio.ui.exporting) && await page.locator('[data-act="export"]').isEnabled(), '匯出中取消：可以再按一次');
    // 取消的同時剛好完成：不能再彈出來
    const shut = await page.evaluate(async () => { const e = window.__studio.engine, old = e.exportMix, d = document.querySelector('.m-dlg'); let hit = false; e.exportMix = async (...a) => { const r = await old.apply(e, a); hit = d.open; d.close(); return r; }; document.querySelector('[data-act="export"]').click(); for (let k = 0; k < 100 && (!hit || window.__studio.ui.exporting); ++k) await new Promise(x => setTimeout(x, 50)); await new Promise(x => setTimeout(x, 200)); e.exportMix = old; const ok = [hit, !d.open]; if (d.open) d.close(); return ok; });
    check(shut.every(Boolean), '取消和完成同時發生：不會又彈出來', shut.join());
  }
  await page.tap('.m-chain [data-id="ess"]');
  check(await st(() => window.__studio.project.tracks[1].chain.find(s => s.id === 'ess').on) === false, '點工具可以關掉');
  // 處理進度一直在變時，按鈕不能被換掉
  const same = await page.evaluate(async () => { const s = window.__studio, b = document.querySelector('[data-act="export"]'), id = s.project.tracks[1].id; for (let k = 0; k < 8; ++k) { s.ui.busy[id] = {busy: true, progress: k / 8}; s.mob.paint(); await new Promise(r => setTimeout(r, 40)); } const ok = b.isConnected && /%/.test(document.querySelector('.m-track:nth-of-type(2) small').textContent); s.ui.busy[id] = {}; s.mob.paint(); return ok; });
  check(same, '處理中只更新進度的字，不重建按鈕');
  // 按下到放開之間要求重畫：按鈕不能被換掉
  const held = await page.evaluate(async () => { const s = window.__studio, b = document.querySelector('.m-chain [data-id="glue"]'), was = b.getAttribute('aria-pressed'); b.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})); s.doc.change('k', p => { p.tracks[1].chain.find(x => x.id === 'glue').on = was !== 'true'; }); s.mob.paint(); await new Promise(r => setTimeout(r, 120)); const kept = b.isConnected; b.dispatchEvent(new PointerEvent('pointerup', {bubbles: true})); await new Promise(r => setTimeout(r, 700)); const now = document.querySelector('.m-chain [data-id="glue"]').getAttribute('aria-pressed'); return kept && now !== was; });
  check(held, '手指按著時不重畫，放開後才更新');
  if (!kit) {
    await page.tap('[data-act="add"]'); await page.waitForFunction(() => window.__studio.project.tracks.length === 3); await page.waitForTimeout(150);
    await page.tap('.m-track:nth-of-type(3) [data-act="rec-here"]'); await page.waitForSelector('#mOpen'); await good(page, 'zh-TW', '錄音前說明'); await page.tap('[data-act="rec-go"]');
    await page.waitForSelector('.m-recbar.counting'); await good(page, 'zh-TW', '錄音中'); check(/^[1-4]$/.test(await page.textContent('.m-count')), '預備拍倒數');
    await page.waitForFunction(() => window.__studio.ui.rec && window.__studio.ui.pos > window.__studio.ui.rec.from + 60000, null, {timeout: 15000}); await snap(page, 'recording');
    await page.tap('.m-recbar [data-act="rec"]'); await page.waitForFunction(() => window.__studio.project.tracks[2].clips.length === 1);
    const rec = await st(() => { const s = window.__studio, c = s.project.tracks[2].clips[0], x = s.engine.sources.get(c.source)[0]; let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return {at: c.at, sec: c.length / 48000, peak: m, pos: s.ui.pos, from: 0}; });
    check(rec.sec > 1 && rec.peak > .01 && Math.abs(rec.pos - rec.at) < 4800, '真的錄到聲音，播放點回到這段開頭', JSON.stringify(rec));
    await page.tap('.m-track:nth-of-type(3) [data-act="more"]'); await good(page, 'zh-TW', '三軌、更多');
    const c0 = await st(() => { const c = window.__studio.project.tracks[2].clips[0]; return c.at - c.offset; }); await page.tap('[data-act="early"]');
    check(await st(() => { const c = window.__studio.project.tracks[2].clips[0]; return c.at - c.offset; }) === c0 - 960 && (await page.textContent('.m-nudge output')) === '-20 ms', '對拍：提早 20 ms');
    await page.tap('.m-track:nth-of-type(3) [data-act="remove"]'); check(await st(() => window.__studio.project.tracks.length) === 2, '刪除和聲軌');
    await page.tap('.m-toast [data-act="undo"]'); check(await st(() => window.__studio.project.tracks.length === 3 && window.__studio.project.tracks[2].clips.length === 1), '復原：錄音回來');
    // 鎖螢幕：先把錄到的收好
    await page.tap('.m-recbtn'); await page.waitForFunction(() => window.__studio.ui.rec && window.__studio.ui.pos > window.__studio.ui.rec.from + 30000, null, {timeout: 15000});
    const n = await st(() => Object.keys(window.__studio.project.sources).length);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(k => !window.__studio.ui.rec && Object.keys(window.__studio.project.sources).length > k, n, {timeout: 8000}).then(() => check(true, '錄到一半鎖螢幕：停下來並保留錄音'), () => check(false, '錄到一半鎖螢幕：停下來並保留錄音'));
    check(/離開畫面/.test(await page.textContent('.m-toast')), '說明是因為離開畫面才停', await page.textContent('.m-toast')); await page.evaluate(() => { delete document.hidden; });
    // 等授權時切走：不能在背景開始錄
    const bg = await page.evaluate(async () => { const s = window.__studio, md = navigator.mediaDevices, g = md.getUserMedia.bind(md); let got; md.getUserMedia = async q => { await new Promise(r => setTimeout(r, 400)); return got = await g(q); }; const p = s.record(); await new Promise(r => setTimeout(r, 100)); Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange')); await p; const early = !got; await new Promise(r => setTimeout(r, 600)); delete document.hidden; md.getUserMedia = g; return [early, !s.ui.rec, !s.ui.arming, got.getTracks().every(t => t.readyState === 'ended')]; });
    check(bg.every(Boolean), '等授權時切走：取消，麥克風也關掉', bg.join());
  }
  await page.evaluate(() => { const i = document.querySelector('.m-track:nth-of-type(1) [data-act="vol"]'); i.value = -12; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); });
  check(await page.waitForFunction(() => document.querySelector('.m-track:nth-of-type(1) output').textContent.trim() === '-12.0 dB', null, {timeout: 5000}).then(() => true, () => false), '音量推桿');
  const tracks = await st(() => window.__studio.project.tracks.length);
  await page.tap('#mSet'); await page.tap('.seg label:has([value=en])'); await good(page, 'en', '中途換語言'); await page.tap('#settingsClose'); await good(page, 'en', '換語言後的工作畫面');
  check(await st(() => window.__studio.project.tracks.length) === tracks, '換語言不動專案');
  await page.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev, null, {timeout: 15000}); await page.reload(); await page.waitForFunction(() => window.__studio?.mob);
  check(await st(() => window.__studio.project.tracks[1].clips.length) >= 1, '重新整理後草稿還在');
  await page.context().close();
}
// 沒有麥克風的 App 內瀏覽器、麥克風被拒絕、細項不支援、第二個分頁
async function mic() {
  const X_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70';
  const app = await open('zh-TW', 375, 812, {init: () => Object.defineProperty(navigator, 'mediaDevices', {value: undefined}), ua: X_IOS});
  check(await app.isVisible('#mMicBar'), 'App 內沒有麥克風：開場就說'); await app.tap('[data-act="rec"]');
  check((await app.textContent('#mMicTip')) === MOBILE['zh-TW'].micApp, '按錄音：說明怎麼改用 Safari／Chrome'); await good(app, 'zh-TW', '麥克風說明'); await app.context().close();
  if (kit) return;
  const page = await open('en', 390, 844, {query: '&nostorage', init: () => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; }});
  await page.tap('[data-act="rec"]'); await page.tap('[data-act="rec-go"]'); await page.waitForSelector('#mMicTip');
  check((await page.textContent('#mMicTip')) === MOBILE.en.micDenied && !(await page.evaluate(() => window.__studio.ui.rec || window.__studio.ui.arming)), '拒絕麥克風：有說明，畫面照常');
  check(await page.isVisible('.m-warn'), '不能存草稿：手機也有警告'); await page.context().close();
  const p2 = await open('en', 390, 844, {init: () => { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__tries = 0; navigator.mediaDevices.getUserMedia = c => { ++window.__tries; return c.audio === true ? real(c) : Promise.reject(Object.assign(new Error('x'), {name: 'OverconstrainedError'})); }; }});
  await p2.tap('[data-act="rec"]'); await p2.tap('[data-act="rec-go"]'); await p2.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 8000});
  check(await p2.evaluate(() => window.__tries) === 2, '細項不支援時改用最簡單的麥克風設定');
  const second = await p2.context().newPage(); await second.goto(site.url()); await second.waitForSelector('#notice:not([hidden])');
  check(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && !await second.isVisible('#mapp'), '手機上第二個分頁也會擋下來'); await p2.context().close({runBeforeUnload: false});
}
// 臨時改用別支麥克風：延遲不寫進專案
async function spare() {
  if (kit) return;
  const page = await open('zh-TW', 390, 844), take = async (want, ms = 100) => page.evaluate(async ([want, ms]) => {
    const s = window.__studio, nap = ms => new Promise(r => setTimeout(r, ms)), dlg = document.getElementById('askDlg');
    await s.platform.audio.choose('in', want); s.platform.audio.guessMs = () => ms; s.ui.pos = 0;
    const r = s.record(); if (want) { while (!dlg.open) await nap(20); document.getElementById('askYes').click(); } await r;
    const used = s.ui.rec?.latency; await nap(700); await s.stopRecording(); return [used, s.project.latencyMs, s.project.tracks.find(t => t.id === s.ui.sel).clips.length];
  }, [want, ms]);
  await page.evaluate(() => { const s = window.__studio; s.doc.change('t', p => { p.countIn = 0; }); s.ui.sel = s.project.tracks[1].id; });
  const a = await take('gone'); check(a[0] === 4800 && a[1] === 0 && a[2] === 1, '改用別支麥克風：估計的延遲只用在這一次，不寫進專案', a.join());
  const nudge = () => page.evaluate(() => { const c = window.__studio.project.tracks[1].clips[0]; return [c.at - c.offset, window.__studio.project.latencyMs]; });
  await page.tap('.m-track:nth-of-type(2) [data-act="more"]'); let was = await nudge(); await page.tap('[data-act="early"]'); let now = await nudge();
  check(now[0] === was[0] - 960 && now[1] === 0, '改用別支麥克風的錄音：對拍只移這一段', `${was}→${now}`);
  const b = await take(''); check(b[0] === 4800 && b[1] === 100, '選好的麥克風：估計的延遲照舊記住', b.join());
  was = await nudge(); await page.tap('[data-act="early"]'); now = await nudge(); check(now[1] === 120, '選好的麥克風的錄音：對拍會記住', `${was}→${now}`);
  const c = await take('gone', 35); check(c[0] === 1680 && c[1] === 120, '之後再改用別支：這次用它自己的延遲，專案的不變', c.join());
  const d = await take('gone', 0); check(d[0] === 5760 && d[1] === 120, '別支麥克風沒回報延遲：這次沿用專案的', d.join());
  await page.context().close();
}
const jobs = {flow, mic, spare, zh: () => layout('zh-TW', 390, 844), en: () => layout('en', 375, 812), tiny: () => layout('en', 320, 568), side: () => layout('zh-TW', 844, 390)}, only = process.argv.slice(2);
try {
  const todo = Object.entries(jobs).filter(([k]) => !only.length || only.includes(k));
  await Promise.all([1, 2, 3].map(async () => { for (let j; (j = todo.shift());) await j[1]().catch(e => check(false, `${j[0]} 沒跑完`, String(e.message).slice(0, 500)) ?? scene()); }));
  check(!errors.length, '沒有程式錯誤', errors.slice(0, 4).join(' | '));
  check(site.hits.every(h => /^GET \/(\?|favicon|fx\/)/.test(h)), '除了頁面和效果器，沒有別的連線');
} finally { await browser.close(); site.close(); }
console.log(`\n手機版 ${ran - bad}/${ran} 過`);
process.exitCode = bad ? 1 : 0;
