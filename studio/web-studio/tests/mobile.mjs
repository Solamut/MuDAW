// SPDX-License-Identifier: AGPL-3.0-only
// Phone layout walkthrough. Adapted from tests/mobile.mjs in upstream ScissorSound.
// Build first, then run from studio/: node web-studio/tests/mobile.mjs (ENGINE=webkit skips recording)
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
// Print the current state so that intermittent failures can be diagnosed.
const scene = async () => { for (const p of pages) console.log('  state', await p.evaluate(() => { const s = window.__studio; return JSON.stringify({clicks: window.__clicks, sel: s.ui.sel, tracks: s.project.tracks.map(t => [t.id, t.preset, t.clips.length, t.chain.map(x => x.id).join()]), busy: s.ui.busy, exporting: !!s.ui.exporting, main: document.querySelector('.m-main').innerText.slice(0, 160)}); }).catch(e => e.message)); };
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
// Layout: no horizontal scrolling, overlap, clipping, undersized targets or mixed languages.
const audit = (page, lang) => page.evaluate(lang => {
  const out = [], root = document.querySelector('#mapp'), dlg = document.querySelector('dialog[open]'), scope = dlg ?? root, de = document.documentElement;
  if (de.scrollWidth > de.clientWidth) out.push(`horizontal overflow ${de.scrollWidth}>${de.clientWidth}`);
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const hit = [...scope.querySelectorAll('button,.seg span,.m-check,.m-name,input[type=range],a.link-btn')].filter(e => seen(e) && (dlg || !e.closest('dialog,.m-toast')));
  const label = e => (e.dataset.act ?? e.id ?? e.className) + ':' + (e.textContent ?? '').trim().slice(0, 14);
  for (const e of hit) { const r = e.getBoundingClientRect(); if (r.height < 43.5 || (r.width < 43.5 && !e.matches('.link-btn'))) out.push(`too small ${label(e)} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`); if (e.scrollWidth > e.clientWidth + 1 && e.tagName === 'BUTTON' && !e.matches('.m-tr-name')) out.push(`text overflows ${label(e)}`);
    if (!e.closest('.m-chips,.m-chain,.m-scroll,.chain-strip,.pk-kinds') && (r.left < -.5 || r.right > de.clientWidth + .5)) out.push(`off screen ${label(e)}`); }
  const zone = e => e.closest('.m-dock,.m-top,.m-main,.m-fx,dialog')?.className;
  for (let i = 0; i < hit.length; ++i) for (let j = i + 1; j < hit.length; ++j) { const a = hit[i], b = hit[j]; if (zone(a) !== zone(b) || a.contains(b) || b.contains(a)) continue; const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) out.push(`overlap ${label(a)} × ${label(b)}`); }
  for (const e of scope.querySelectorAll('button,p,span,b,small')) if (seen(e) && parseFloat(getComputedStyle(e).fontSize) < 13 && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && !e.closest('.seal')) out.push(`font too small ${label(e)}`);
  const text = [...scope.querySelectorAll('*')].filter(e => !e.closest('.seg') && seen(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())).map(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' ')).join('\n') + [...scope.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label')).join('\n');
  if (/undefined|\{[abc]\}|NaN/.test(text)) out.push('missing text');
  const m = lang === 'en' && /[\u3400-\u9fff]/.exec(text); if (m) out.push(`Chinese in the English version: ${text.slice(Math.max(0, m.index - 10), m.index + 10)}`);
  for (const b of scope.querySelectorAll('button')) if (seen(b) && !b.textContent.trim() && !b.getAttribute('aria-label')) out.push(`unnamed icon ${label(b)}`);
  return out;
}, lang);
const good = async (page, lang, what) => { const r = await audit(page, lang); check(!r.length, `${lang} ${page.viewportSize().width}: ${what}`, r.join('; ')); };
const settled = page => page.waitForTimeout(250).then(() => page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id)); }, null, {timeout: 60000}));
const pick = async (page, sel, name, buffer) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.tap(sel)]); await c.setFiles({name, mimeType: 'audio/wav', buffer}); };
const snap = (page, name) => page.screenshot({path: `${shots}/${kit ? 'webkit-' : ''}m-${name}.png`});
async function song(page) {
  await pick(page, '[data-act="backing"]', '伴奏.wav', bk); await page.waitForFunction(() => window.__studio.project.tracks[0].clips.length === 1);
  await pick(page, '.m-track:nth-of-type(2) [data-act="load"]', '人聲.wav', dryV); await page.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1);
}
async function save(page) {
  await page.tap('#mOut'); await page.tap('.m-dlg [data-act="export"]'); await page.waitForSelector('[data-act="download"]', {timeout: 60000});
  const [d] = await Promise.all([page.waitForEvent('download'), page.tap('[data-act="download"]')]);
  return {name: d.suggestedFilename(), raw: new Uint8Array(readFileSync(await d.path()))};
}

async function layout(lang, w, h) {
  const page = await open(lang, w, h);
  await good(page, lang, 'welcome'); await snap(page, `${lang}-${w}-home`);
  await song(page); await page.waitForTimeout(400);
  await page.tap('.m-chips [data-id="cloud"]'); await settled(page); await good(page, lang, 'workspace'); await snap(page, `${lang}-${w}-work`);
  await page.tap('.m-track:nth-of-type(2) [data-act="pick"]'); await page.tap('[data-act="more"]'); await good(page, lang, 'track settings');
  await page.tap('[data-act="mixer"]'); await good(page, lang, 'mixer'); await snap(page, `${lang}-${w}-mixer`); await page.tap('[data-act="mixer"]');
  for (const id of ['eq', 'glue', 'space']) { await page.tap(`.m-chain [data-id="${id}"]`); await page.waitForTimeout(350); await good(page, lang, `effect editor ${id}`); await snap(page, `${lang}-${w}-fx-${id}`); await page.tap('[data-act="fx-close"]'); }
  await page.evaluate(() => scrollTo(0, 99999)); await page.waitForTimeout(100); await snap(page, `${lang}-${w}-mix`);
  await page.tap('#mSet'); await good(page, lang, 'settings'); await snap(page, `${lang}-${w}-set`); check(!await page.isVisible('#rowLayout') && await page.isVisible('#devIn'), 'phone settings omit the desktop layout controls'); await page.tap('#settingsClose');
  await page.tap('#mSave'); await page.waitForTimeout(150); await good(page, lang, 'local data'); await page.tap('#dataClose');
  await page.context().close();
}
async function flow() {
  const page = await open('zh-TW', 375, 812), st = f => page.evaluate(f);
  await song(page);
  check(await st(() => window.__studio.project.tracks[1].clips.length) === 1, 'imports a backing track and a vocal');
  await page.tap('.m-chips [data-id="cloud"]'); await settled(page);
  await page.tap('.m-play'); await page.waitForFunction(() => window.__studio.ui.playing && window.__studio.ui.pos > 9600, null, {timeout: 30000});
  const lv = () => page.evaluate(async () => { const s = window.__studio, id = s.project.tracks[1].id; let a = 0, b = 0; for (let k = 0; k < 12; ++k) { await new Promise(r => setTimeout(r, 45)); a = Math.max(a, s.ui.meters.tracks[id] ?? 0); b = Math.max(b, s.ui.meters.tracks[`${id}#dry`] ?? 0); } return [a, b]; });
  const wet = await lv(); await page.tap('[data-act="before"]'); await page.waitForTimeout(150); const raw = await lv(); await page.tap('[data-act="after"]'); await page.waitForTimeout(150); const back = await lv();
  check(wet[0] > 0 && !wet[1] && !raw[0] && raw[1] > 0 && back[0] > 0 && !back[1], 'original / processed can be switched during playback', JSON.stringify([wet, raw, back].map(x => x.map(v => +v.toFixed(3)))));
  check(await st(() => window.__studio.mob.dry.size) === 0, 'switching back releases the memory used by the original');
  if (!kit) {
    const a = await save(page), f = readWav24(a.raw);
    let peak = 0; for (const x of f.channels[0]) peak = Math.max(peak, Math.abs(x));
    check(f.rate === 48000 && f.channels.length === 2 && peak > .05, 'export: a 24-bit stereo WAV containing audio', `${a.name}, ${(f.channels[0].length / 48000).toFixed(1)} s`);
    await good(page, 'zh-TW', 'export finished'); await snap(page, 'export');
    await page.tap('[data-act="sheet-close"]'); await page.tap('[data-act="before"]'); const b = await save(page);
    check(Buffer.compare(Buffer.from(a.raw), Buffer.from(b.raw)) === 0, 'exporting while listening to the original still exports the processed version'); await page.tap('[data-act="sheet-close"]');
    // Cancel during export.
    await page.tap('#mOut'); await page.tap('.m-dlg [data-act="export"]'); await page.evaluate(() => document.querySelector('.m-dlg').close()); await page.waitForTimeout(500);
    check(!await st(() => window.__studio.ui.exporting) && await page.locator('#mOut').isEnabled(), 'an export can be cancelled and started again');
    // Completion that coincides with a cancel must not reopen the result.
    await page.tap('#mOut'); const shut = await page.evaluate(async () => { const e = window.__studio.engine, old = e.exportMix, d = document.querySelector('.m-dlg'); let hit = false; e.exportMix = async (...a) => { const r = await old.apply(e, a); hit = d.open; d.close(); return r; }; document.querySelector('[data-act="export"]').click(); for (let k = 0; k < 100 && (!hit || window.__studio.ui.exporting); ++k) await new Promise(x => setTimeout(x, 50)); await new Promise(x => setTimeout(x, 200)); e.exportMix = old; const ok = [hit, !d.open]; if (d.open) d.close(); return ok; });
    check(shut.every(Boolean), 'cancel and completion at the same time: the result does not reappear', shut.join());
  }
  const slot = id => page.evaluate(id => window.__studio.project.tracks[1].chain.find(s => s.id === id), id);
  await page.tap('.m-chain [data-id="glue"]'); await page.waitForSelector('.m-fx [data-pnum="ratio"]');
  await page.fill('.m-fx [data-pnum="ratio"]', '4:1'); await page.press('.m-fx [data-pnum="ratio"]', 'Enter');
  check((await slot('glue')).values.ratio === 4, 'effect editor: a typed ratio is applied', JSON.stringify((await slot('glue')).values.ratio));
  await page.tap('.m-fx [data-toggle="ess"]'); check((await slot('ess')).on === false, 'effect editor: the power button switches an effect off');
  const order = await st(() => window.__studio.project.tracks[1].chain.map(s => s.id).join()); await page.tap('[data-act="fx-move"][data-id="-1"]');
  check(await st(() => window.__studio.project.tracks[1].chain.map(s => s.id).join()) !== order, 'effect editor: an effect can be moved earlier');
  // Swiping along a slider changes it relative to its value; brushing it vertically does not.
  const drag = (dx, dy) => page.evaluate(([dx, dy]) => { const row = document.querySelector('.m-fx [data-prange="knee"]').closest('.fx-row'), r = row.getBoundingClientRect(), at = (t, x, y) => row.dispatchEvent(new PointerEvent(t, {bubbles: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y})), wrap = row.closest('.tool-editor-wrap'), cap = wrap.setPointerCapture; wrap.setPointerCapture = () => {}; const x = r.left + 180, y = r.top + 20; at('pointerdown', x, y); for (let k = 1; k <= 5; ++k) at('pointermove', x + dx * k / 5, y + dy * k / 5); at('pointerup', x + dx, y + dy); wrap.setPointerCapture = cap; }, [dx, dy]);
  await page.tap('.m-fx .tool-sticker[data-tool="glue"] img'); await page.waitForTimeout(200); const k0 = (await slot('glue')).values.knee; await drag(2, 60); const k1 = (await slot('glue')).values.knee; await drag(50, 0); const k2 = (await slot('glue')).values.knee;
  check(k0 === k1 && k2 > k1, 'effect editor: sliders ignore a vertical brush and follow a sideways drag', [k0, k1, k2].join());
  await page.tap('[data-act="fx-go"][data-id="1"]'); check(await st(() => { const s = window.__studio; return document.querySelector('.m-fx .tool-card').dataset.tool === s.project.tracks[1].chain[s.project.tracks[1].chain.findIndex(x => x.id === 'glue') + 1].id; }), 'effect editor: the arrows step through the effects without reordering');
  await page.tap('[data-act="fx-close"]'); await settled(page);
  // The playhead stays centred and scrolling the timeline moves the position.
  await page.waitForSelector('.m-scroll', {state: 'visible'}); await page.waitForTimeout(500);
  await page.evaluate(() => { document.querySelector('.m-scroll').scrollLeft = 48; }); await page.waitForFunction(() => Math.abs(window.__studio.ui.pos / 48000 - 2) < .1, null, {timeout: 5000}).catch(() => {});
  check(await st(() => Math.abs(window.__studio.ui.pos / 48000 - 2) < .1), 'scrolling the timeline moves the playhead', String(await st(() => window.__studio.ui.pos / 48000)));
  // Tapping a clip opens its own actions.
  await page.tap('.m-track:nth-of-type(2) .m-wave', {position: {x: 60, y: 20}}); await page.waitForSelector('[data-act="clip-split"]'); await good(page, 'zh-TW', 'clip actions');
  await page.tap('[data-act="clip-split"]'); check(await st(() => window.__studio.project.tracks[1].clips.length) === 2, 'a clip can be split at the playhead');
  await page.tap('.m-dock [data-act="undo"]'); await page.waitForTimeout(150); check(await st(() => window.__studio.project.tracks[1].clips.length) === 1, 'undo from the transport row');
  await page.tap('.m-dock [data-act="redo"]'); await page.waitForTimeout(150); check(await st(() => window.__studio.project.tracks[1].clips.length) === 2, 'redo from the transport row'); await page.tap('.m-dock [data-act="undo"]'); await settled(page);
  if (await page.isVisible('[data-act="clip-done"]')) await page.tap('[data-act="clip-done"]');
  // Buttons must not be replaced while progress updates.
  const same = await page.evaluate(async () => { const s = window.__studio, b = document.querySelector('#mOut'), id = s.project.tracks[1].id; for (let k = 0; k < 8; ++k) { s.ui.busy[id] = {busy: true, progress: k / 8}; s.mob.paint(); await new Promise(r => setTimeout(r, 40)); } const ok = b.isConnected && /%/.test(document.querySelector('.m-track:nth-of-type(2) small').textContent); s.ui.busy[id] = {}; s.mob.paint(); return ok; });
  check(same, 'progress updates change only the text and do not rebuild the buttons');
  // WebKit gives the click after a touch a different pointerId; the repaint must not wait for the fallback timer.
  await page.evaluate(() => { const b = document.querySelector('[data-act="mixer"]'); window.__lag = new Promise(r => b.addEventListener('click', () => { const t = performance.now(), see = () => document.querySelector('.m-ch') ? r(performance.now() - t) : setTimeout(see, 5); setTimeout(see); }, {once: true})); });
  await page.tap('[data-act="mixer"]'); const lag = await page.evaluate(() => window.__lag); check(lag < 200, 'a tap repaints at once', `${Math.round(lag)} ms`);
  await page.tap('[data-act="mixer"]'); await page.waitForSelector('.m-chain [data-id="glue"]');
  const other = await page.evaluate(async () => { const s = window.__studio, b = document.querySelector('.m-chain [data-id="glue"]'), fire = (t, id, type = 'touch') => b.parentElement.dispatchEvent(new PointerEvent(t, {bubbles: true, pointerId: id, pointerType: type}));
    fire('pointerdown', 21); fire('pointerdown', 22); fire('pointerup', 22); fire('click', 1, 'mouse'); s.doc.quiet(p => { p.tracks[1].chain.find(x => x.id === 'glue').on = false; }); s.mob.paint(); await new Promise(r => setTimeout(r, 120)); const kept = b.isConnected; s.doc.quiet(p => { p.tracks[1].chain.find(x => x.id === 'glue').on = true; }); fire('pointerup', 21); await new Promise(r => setTimeout(r, 500)); return kept; });
  check(other, 'a click from one finger does not release another that is still down');
  // A repaint requested between press and release must not replace the button.
  const held = await page.evaluate(async () => { const s = window.__studio, b = document.querySelector('.m-chain [data-id="glue"]'), was = String(!b.classList.contains('off')); b.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})); s.doc.change('k', p => { p.tracks[1].chain.find(x => x.id === 'glue').on = was !== 'true'; }); s.mob.paint(); await new Promise(r => setTimeout(r, 120)); const kept = b.isConnected; b.dispatchEvent(new PointerEvent('pointerup', {bubbles: true})); await new Promise(r => setTimeout(r, 700)); const now = String(!document.querySelector('.m-chain [data-id="glue"]').classList.contains('off')); return kept && now !== was; });
  check(held, 'repaints wait until the finger is lifted');
  if (!kit) {
    await page.tap('[data-act="add"]'); await page.waitForFunction(() => window.__studio.project.tracks.length === 3); await page.waitForTimeout(150);
    await page.tap('.m-track:nth-of-type(3) [data-act="rec-here"]'); await page.waitForSelector('#mOpen'); await good(page, 'zh-TW', 'before recording'); await page.tap('[data-act="rec-go"]');
    await page.waitForSelector('.m-recbar.counting'); await good(page, 'zh-TW', 'recording'); check(/^[1-4]$/.test(await page.textContent('.m-count')), 'count-in is shown');
    await page.waitForFunction(() => window.__studio.ui.rec && window.__studio.ui.pos > window.__studio.ui.rec.from + 60000, null, {timeout: 15000}); await snap(page, 'recording');
    await page.tap('.m-recbar [data-act="rec"]'); await page.waitForFunction(() => window.__studio.project.tracks[2].clips.length === 1);
    const rec = await st(() => { const s = window.__studio, c = s.project.tracks[2].clips[0], x = s.engine.sources.get(c.source)[0]; let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return {at: c.at, sec: c.length / 48000, peak: m, pos: s.ui.pos, from: 0}; });
    check(rec.sec > 1 && rec.peak > .01 && Math.abs(rec.pos - rec.at) < 4800, 'real audio is recorded and the playhead returns to the start of the take', JSON.stringify(rec));
    await page.tap('.m-track:nth-of-type(3) [data-act="pick"]'); await page.tap('[data-act="more"]'); await good(page, 'zh-TW', 'three tracks, track settings');
    const c0 = await st(() => { const c = window.__studio.project.tracks[2].clips[0]; return c.at - c.offset; }); await page.tap('[data-act="early"]');
    check(await st(() => { const c = window.__studio.project.tracks[2].clips[0]; return c.at - c.offset; }) === c0 - 960 && (await page.textContent('.m-nudge output')) === '-20 ms', 'timing: 20 ms earlier');
    await page.tap('.m-panel [data-act="remove"]'); check(await st(() => window.__studio.project.tracks.length) === 2, 'deletes the harmony track');
    await page.tap('.m-toast [data-act="undo"]'); check(await st(() => window.__studio.project.tracks.length === 3 && window.__studio.project.tracks[2].clips.length === 1), 'undo restores the recording');
    // Screen lock: keep what has been recorded.
    await page.tap('.m-recbtn'); await page.waitForFunction(() => window.__studio.ui.rec && window.__studio.ui.pos > window.__studio.ui.rec.from + 30000, null, {timeout: 15000});
    const n = await st(() => Object.keys(window.__studio.project.sources).length);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(k => !window.__studio.ui.rec && Object.keys(window.__studio.project.sources).length > k, n, {timeout: 8000}).then(() => check(true, 'locking the screen while recording stops and keeps the take'), () => check(false, 'locking the screen while recording stops and keeps the take'));
    check(/離開畫面/.test(await page.textContent('.m-toast')), 'explains that leaving the page stopped the recording', await page.textContent('.m-toast')); await page.evaluate(() => { delete document.hidden; });
    // Leaving while permission is pending must not start a background recording.
    const bg = await page.evaluate(async () => { const s = window.__studio, md = navigator.mediaDevices, g = md.getUserMedia.bind(md); let got; md.getUserMedia = async q => { await new Promise(r => setTimeout(r, 400)); return got = await g(q); }; const p = s.record(); await new Promise(r => setTimeout(r, 100)); Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange')); await p; const early = !got; await new Promise(r => setTimeout(r, 600)); delete document.hidden; md.getUserMedia = g; return [early, !s.ui.rec, !s.ui.arming, got.getTracks().every(t => t.readyState === 'ended')]; });
    check(bg.every(Boolean), 'leaving while permission is pending cancels and releases the microphone', bg.join());
  }
  await page.tap('[data-act="mixer"]');
  await page.evaluate(() => { const i = document.querySelector('.m-ch:nth-of-type(1) [data-act="vol"]'); i.value = -12; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); });
  check(await page.waitForFunction(() => document.querySelector('.m-ch:nth-of-type(1) output').textContent.trim() === '-12.0 dB', null, {timeout: 5000}).then(() => true, () => false), 'volume fader');
  const tracks = await st(() => window.__studio.project.tracks.length);
  await page.tap('#mSet'); await page.tap('.seg label:has([value=en])'); await good(page, 'en', 'language change'); await page.tap('#settingsClose'); await good(page, 'en', 'workspace after language change');
  check(await st(() => window.__studio.project.tracks.length) === tracks, 'changing the language does not modify the project');
  await page.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev, null, {timeout: 15000}); await page.reload(); await page.waitForFunction(() => window.__studio?.mob);
  check(await st(() => window.__studio.project.tracks[1].clips.length) >= 1, 'the draft survives a reload');
  await page.context().close();
}
// In-app browser without a microphone, permission denied, unsupported constraints, and a second tab.
async function mic() {
  const X_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70';
  const app = await open('zh-TW', 375, 812, {init: () => Object.defineProperty(navigator, 'mediaDevices', {value: undefined}), ua: X_IOS});
  check(await app.isVisible('#mMicBar'), 'in-app browser without a microphone: explained on arrival'); await app.tap('[data-act="rec"]');
  check((await app.textContent('#mMicTip')) === MOBILE['zh-TW'].micApp, 'pressing Record explains how to switch to Safari or Chrome'); await good(app, 'zh-TW', 'microphone help'); await app.context().close();
  if (kit) return;
  const page = await open('en', 390, 844, {query: '&nostorage', init: () => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; }});
  await page.tap('[data-act="rec"]'); await page.waitForSelector('#mMicTip');
  check((await page.textContent('#mMicTip')) === MOBILE.en.micDenied && !(await page.evaluate(() => window.__studio.ui.rec || window.__studio.ui.arming)), 'microphone denied: explained, and the interface keeps working');
  check(await page.locator('.m-steps li').count() === 3 && await page.isVisible('[data-act="rec-again"]'), 'microphone denied: shows the steps to unblock it and a retry'); await good(page, 'en', 'microphone blocked');
  check(await page.isVisible('.m-warn'), 'drafts unavailable: also reported on phones'); await page.context().close();
  const p2 = await open('en', 390, 844, {init: () => { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__tries = 0; navigator.mediaDevices.getUserMedia = c => { ++window.__tries; return c.audio === true ? real(c) : Promise.reject(Object.assign(new Error('x'), {name: 'OverconstrainedError'})); }; }});
  await p2.tap('[data-act="rec"]'); await p2.tap('[data-act="rec-go"]'); await p2.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 8000});
  check(await p2.evaluate(() => window.__tries) === 2, 'falls back to basic microphone settings when constraints are unsupported');
  const second = await p2.context().newPage(); await second.goto(site.url()); await second.waitForSelector('#notice:not([hidden])');
  check(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && !await second.isVisible('#mapp'), 'a second tab is also blocked on phones'); await p2.context().close({runBeforeUnload: false});
}
// A temporary microphone must not write its latency to the project.
async function spare() {
  if (kit) return;
  const page = await open('zh-TW', 390, 844), take = async (want, ms = 100) => page.evaluate(async ([want, ms]) => {
    const s = window.__studio, nap = ms => new Promise(r => setTimeout(r, ms)), dlg = document.getElementById('askDlg');
    await s.platform.audio.choose('in', want); s.platform.audio.guessMs = () => ms; s.ui.pos = 0;
    const r = s.record(); if (want) { while (!dlg.open) await nap(20); document.getElementById('askYes').click(); } await r;
    const used = s.ui.rec?.latency; await nap(700); await s.stopRecording(); return [used, s.project.latencyMs, s.project.tracks.find(t => t.id === s.ui.sel).clips.length];
  }, [want, ms]);
  await page.evaluate(() => { const s = window.__studio; s.doc.change('t', p => { p.countIn = 0; }); s.ui.sel = s.project.tracks[1].id; });
  const a = await take('gone'); check(a[0] === 4800 && a[1] === 0 && a[2] === 1, 'temporary microphone: the estimated latency applies to this take only', a.join());
  const nudge = () => page.evaluate(() => { const c = window.__studio.project.tracks[1].clips[0]; return [c.at - c.offset, window.__studio.project.latencyMs]; });
  await page.tap('.m-track:nth-of-type(2) [data-act="pick"]'); await page.tap('[data-act="more"]'); let was = await nudge(); await page.tap('[data-act="early"]'); let now = await nudge();
  check(now[0] === was[0] - 960 && now[1] === 0, 'take from a temporary microphone: timing adjustments move only this take', `${was}→${now}`);
  const b = await take(''); check(b[0] === 4800 && b[1] === 100, 'selected microphone: the estimated latency is still remembered', b.join());
  was = await nudge(); await page.tap('[data-act="early"]'); now = await nudge(); check(now[1] === 120, 'take from the selected microphone: timing adjustments are remembered', `${was}→${now}`);
  const c = await take('gone', 35); check(c[0] === 1680 && c[1] === 120, 'switching to a temporary microphone later uses its own latency and leaves the project\'s unchanged', c.join());
  const d = await take('gone', 0); check(d[0] === 5760 && d[1] === 120, 'temporary microphone reports no latency: the project\'s value is used for this take', d.join());
  await page.context().close();
}
// iOS only shows its prompt for a request made during the tap itself.
async function micTap() {
  const page = await open('en', 390, 844, {init: () => {
    Object.defineProperty(navigator, 'brave', {value: {}});
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__asks = []; window.__got = []; window.__hold = null; let tap = false;
    addEventListener('click', () => { tap = true; setTimeout(() => { tap = false; }); }, true);
    navigator.mediaDevices.getUserMedia = async c => { window.__asks.push(tap); if (window.__deny) throw new DOMException('no', 'NotAllowedError'); await window.__hold; const s = await real(c); window.__got.push(...s.getTracks()); return s; };
  }});
  const asks = () => page.evaluate(() => window.__asks), liveMics = () => page.evaluate(() => window.__got.filter(t => t.readyState === 'live').length), rec = () => page.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 8000}).then(() => true, () => false);
  await page.tap('[data-act="rec"]'); check((await asks()).join() === 'true', 'the first press of Record asks for the microphone at once');
  if (kit) return page.context().close(); // no fake microphone in WebKit
  await page.waitForFunction(() => window.__got.length); await page.tap('[data-act="sheet-close"]'); await page.waitForTimeout(200);
  check(await liveMics() === 0, 'closing the sheet without recording turns the microphone off');
  await page.evaluate(() => { window.__hold = new Promise(r => { window.__free = r; }); });
  await page.tap('[data-act="rec"]'); await page.tap('[data-act="sheet-close"]'); await page.waitForTimeout(100); await page.evaluate(() => window.__free()); await page.waitForTimeout(400);
  check(await liveMics() === 0, 'permission granted after the sheet was closed does not leave the microphone on');
  await page.evaluate(() => { window.__hold = new Promise(r => { window.__free = r; }); window.__asks = []; });
  await page.tap('[data-act="rec"]'); await page.tap('[data-act="rec-go"]'); await page.waitForTimeout(200); await page.evaluate(() => window.__free());
  check(await rec() && (await asks()).join() === 'true', 'starting while the prompt is open asks only once, then records', (await asks()).join());
  await page.waitForTimeout(600); await page.evaluate(() => window.__studio.stopRecording()); await page.waitForTimeout(300);
  await page.evaluate(() => { window.__asks = []; }); await page.tap('[data-act="rec"]');
  check(await rec() && (await asks()).join() === 'true', 'later recordings also ask within the tap', (await asks()).join());
  await page.waitForTimeout(600); await page.evaluate(() => window.__studio.stopRecording()); await page.waitForTimeout(300);
  await page.evaluate(() => { window.__deny = true; Object.defineProperty(navigator, 'userAgent', {value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1'}); });
  await page.tap('[data-act="rec"]'); await page.waitForSelector('.m-steps');
  check((await page.textContent('.m-steps li')) === MOBILE.en.micIosApp[0], 'Brave on iPhone: the steps point to the phone settings, not Safari');
  await page.context().close();
}
// A browser that never answers, then a retry after a refusal. WebKit has no fake microphone, so it gets a tone.
async function micWait() {
  const page = await open('en', 390, 844, {init: () => {
    const own = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices), real = /AppleWebKit(?!.*Chrom)/.test(navigator.userAgent) ? async () => { const c = new AudioContext(), o = c.createOscillator(), d = c.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; } : own; window.__mode = 'hang'; window.__inTap = [];
    addEventListener('click', () => { window.__tap = true; queueMicrotask(() => { }); setTimeout(() => { window.__tap = false; }); }, true);
    navigator.mediaDevices.getUserMedia = c => { window.__inTap.push(!!window.__tap); return window.__mode === 'hang' ? new Promise(() => {}) : window.__mode === 'deny' ? Promise.reject(new DOMException('no', 'NotAllowedError')) : real(c); };
  }});
  const go = async () => { await page.tap('[data-act="rec"]'); if (await page.isVisible('[data-act="rec-go"]')) await page.tap('[data-act="rec-go"]'); }, arming = () => page.evaluate(() => window.__studio.ui.arming);
  await go(); check(await page.waitForSelector('#mMicSlow', {timeout: 15000}).then(() => true, () => false), 'microphone unanswered: says it is still waiting'); await good(page, 'en', 'microphone unanswered');
  await page.tap('[data-act="sheet-close"]'); await page.waitForFunction(() => !window.__studio.ui.arming, null, {timeout: 4000}).catch(() => {}); check(!await arming() && await page.isEnabled('[data-act="rec"]'), 'microphone unanswered: Cancel frees the record button'); check(!(await page.textContent('.m-toast')).trim(), 'cancelling yourself is not reported as a lost microphone');
  await page.evaluate(() => { window.__mode = 'deny'; }); await go(); await page.waitForSelector('[data-act="rec-again"]'); check(await page.evaluate(() => window.__studio.ui.arming) === false, 'refused: back to idle');
  await page.evaluate(() => { window.__mode = 'ok'; window.__inTap = []; }); await page.tap('[data-act="rec-again"]'); await page.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 8000}).catch(() => {});
  const r = await page.evaluate(() => ({rec: !!window.__studio.ui.rec, asks: window.__inTap})); check(r.rec && r.asks.length === 1 && r.asks[0], 'retry asks within the tap, once, and then records', JSON.stringify(r));
  await page.waitForTimeout(600); await page.evaluate(() => window.__studio.stopRecording()); await page.context().close();
}
// Automation, sends and the effects browser on a phone.
async function shape(lang, w, h) {
  const page = await open(lang, w, h), T = () => page.evaluate(() => window.__studio.project.tracks[1]);
  await song(page); await page.tap('.m-track:nth-of-type(2) [data-act="pick"]');
  await page.tap('.m-tools [data-act="auto"]'); await page.waitForSelector('.m-autobar'); await good(page, lang, 'automation');
  const box = await page.locator('.m-track:nth-of-type(2) .auto-in').boundingBox(), tap = (x, k) => page.touchscreen.tap(box.x + x, box.y + box.height * k);
  await tap(30, .5); await page.waitForTimeout(500); await tap(90, .8); await page.waitForTimeout(500);
  let v = (await T()).auto?.vol; check(v?.length === 2 && v[0][1] > v[1][1], `${lang}: tapping adds points`, JSON.stringify(v));
  await tap(90, .8); await tap(90, .8); await page.waitForTimeout(500); check((await T()).auto?.vol?.length === 1, `${lang}: double-tapping a point deletes it`);
  // iOS Safari reports "mouse" for the click that follows a touch (WebKit 282988).
  await page.evaluate(() => { const a = document.querySelector('.m-track:nth-of-type(2) .auto'), r = a.querySelector('.auto-in').getBoundingClientRect(), o = {bubbles: true, clientX: r.left + 150, clientY: r.top + 20}; a.dispatchEvent(new PointerEvent('pointerdown', {...o, pointerId: 9, pointerType: 'touch'})); a.dispatchEvent(new PointerEvent('pointerup', {...o, pointerId: 9, pointerType: 'touch'})); a.dispatchEvent(new PointerEvent('click', {...o, pointerType: 'mouse'})); });
  check((await T()).auto?.vol?.length === 2, `${lang}: a tap adds a point even when its click claims to be a mouse`);
  await page.tap('[data-act="auto-add"]'); await page.waitForTimeout(450); await snap(page, `auto-${lang}-${w}`);
  await page.tap('.m-autobar [data-act="auto"]'); await page.tap('[data-act="more"]'); check(await page.isDisabled('.m-panel [data-act="vol"]'), `${lang}: an automated fader is locked`); await good(page, lang, 'track settings with automation');
  await page.tap('[data-act="mixer"]'); await page.evaluate(() => { const i = document.querySelector('.m-ch:nth-of-type(2) [data-act="send"]'); i.value = 500; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); });
  await page.waitForTimeout(150); check((await T()).send > -60, `${lang}: the mixer page sets the reverb send`); await good(page, lang, 'mixer with sends');
  await page.tap('[data-act="reverb"]'); await page.tap('[data-rv="room:mist"]'); await page.tap('#reverbBody summary'); await good(page, lang, 'reverb window'); await snap(page, `reverb-${lang}-${w}`); await page.tap('#reverbClose');
  await page.tap('[data-act="mixer"]'); await page.tap('[data-act="fx"]'); await page.tap('.add-tool-btn'); await page.waitForTimeout(100); await good(page, lang, 'effects browser'); await snap(page, `picker-${lang}-${w}`);
  await page.tap('[data-kind="space"]'); await page.tap('#pickerGrid [data-add="space"]'); check((await T()).chain[0]?.id === 'space', `${lang}: tapping a row adds the effect`);
  await page.tap('[data-act="fx-close"]'); await settled(page); await page.tap('#mOut'); await page.tap('.m-dlg [data-act="stems"]'); check(await page.locator('#mOne option').count() === 4, `${lang}: stems include the reverb return`);
  await page.context().close();
}
const jobs = {flow, mic, micTap, micWait, spare, shape: () => shape('zh-TW', 390, 844), shapeTiny: () => shape('en', 320, 568), zh: () => layout('zh-TW', 390, 844), en: () => layout('en', 375, 812), tiny: () => layout('en', 320, 568), side: () => layout('zh-TW', 844, 390)}, only = process.argv.slice(2);
try {
  const todo = Object.entries(jobs).filter(([k]) => !only.length || only.includes(k));
  await Promise.all([1, 2, 3].map(async () => { for (let j; (j = todo.shift());) await j[1]().catch(e => check(false, `${j[0]} did not finish`, String(e.message).slice(0, 500)) ?? scene()); }));
  check(!errors.length, 'no uncaught page errors', errors.slice(0, 4).join(' | '));
  check(site.hits.every(h => /^GET \/(\?|favicon|fx\/)/.test(h)), 'no connections beyond the page and effects');
} finally { await browser.close(); site.close(); }
console.log(`\nMobile: ${ran - bad}/${ran} passed`);
process.exitCode = bad ? 1 : 0;
