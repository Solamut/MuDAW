// SPDX-License-Identifier: AGPL-3.0-only
// Recordings must never be lost: exercises every known failure path. Run from studio/: node web-studio/tests/browser-safety.mjs
import {readFileSync} from 'node:fs';
import {launch, serve} from './browser-lib.mjs';
const site = await serve(), browser = await launch(), results = [];
const check = (ok, what, detail = '') => { results.push(!!ok); console.log(`${ok ? '✔' : '✖'} ${what}${detail === '' ? '' : ` — ${detail}`}`); };
// Capture the microphones, audio contexts and workers created by the page so that tests can break them.
const hooks = () => {
  const w = window; w.__mics = []; w.__ctx = []; w.__workers = []; w.__asks = 0;
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async c => { ++w.__asks; await new Promise(r => setTimeout(r, w.__slowMic ?? 0)); const s = await gum(c); w.__mics.push(s); return s; };
  const AC = w.AudioContext; w.AudioContext = class extends AC { constructor(...a) { super(...a); w.__ctx.push(this); } };
  const WK = w.Worker; w.Worker = class extends WK { constructor(...a) { super(...a); w.__workers.push(this); if (w.__killWorkers) setTimeout(() => this.dispatchEvent(new ErrorEvent('error', {message: 'killed'})), 30); } };
  const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { if (w.__full) throw new DOMException('full', 'QuotaExceededError'); return put.apply(this, a); };
};
const context = async () => { const c = await browser.newContext({viewport: {width: 1440, height: 900}, acceptDownloads: true}); await c.addInitScript(hooks); return c; };
const errors = [];
const open = async (c, q = '') => { const p = await c.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(site.url(q)); await p.waitForFunction(() => window.__studio); return p; };
const quiet = p => p.evaluate(() => window.__studio.doc.change('t', q => { q.countIn = 0; q.metronome = false; }));
const clips = p => p.evaluate(() => window.__studio.project.tracks[1].clips.map(c => ({...c, frames: window.__studio.project.sources[c.source].frames})));
const take = async (p, ms) => { await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec); await p.waitForTimeout(ms);
  // The simulated audio device can fall behind on a busy machine, so wait for recorded audio too (sent in blocks of 16384).
  await p.waitForFunction(n => !window.__studio.ui.rec || window.__studio.ui.rec.chunks.reduce((s, c) => s + c.data.length, 0) >= n, ms * 48 - 16384, {timeout: 15000}); };
const until = (p, f, arg) => p.waitForFunction(f, arg, {timeout: 15000}).then(() => true, () => false);

async function countIn() {
  const c = await context(), p = await open(c);
  await p.evaluate(() => window.__studio.doc.change('t', q => { q.countIn = 1; }));
  await take(p, 500); await p.click('#btnRec');
  await until(p, () => !window.__studio.ui.rec);
  check((await clips(p)).length === 0 && await p.evaluate(() => window.__studio.ui.pos) === 0, 'stopping during the count-in leaves no empty clip and returns the playhead to 0');
  await take(p, 3300); await p.click('#btnRec');
  await until(p, () => window.__studio.project.tracks[1].clips.length);
  const [k] = await clips(p);
  check(k && k.at === 0 && k.length > 48000 * .7, 'recording again afterwards works', JSON.stringify(k));
  check(await p.evaluate(() => window.__mics.every(s => s.getTracks().every(t => t.readyState === 'ended'))), 'the microphone is released after stopping');
  check(await until(p, async () => !(await window.__studio.store.kv.keys()).some(x => x.startsWith('rec:'))), 'the recording journal is removed once the draft is saved');
  await c.close();
}
async function doubleClick() {
  const c = await context(), p = await open(c);
  await quiet(p); await p.evaluate(() => { window.__slowMic = 800; });
  await p.evaluate(() => { const b = document.getElementById('btnRec'); b.click(); b.click(); window.__studio.record(); });
  await until(p, () => window.__studio.ui.rec); await p.waitForTimeout(900);
  check(await p.evaluate(() => window.__asks) === 1, 'repeated Record presses while awaiting permission start only one recording');
  await p.click('#btnRec'); await until(p, () => !window.__studio.ui.rec);
  check((await clips(p)).length === 1, 'exactly one clip is created');
  await c.close();
}
async function crash() {
  const c = await context(); let p = await open(c);
  await quiet(p); await take(p, 6500);
  const cdp = await c.newCDPSession(p), dead = p.waitForEvent('crash');
  cdp.send('Page.crash').catch(() => {}); await dead; await p.close().catch(() => {});
  p = await open(c, '&x=1');
  const left = await p.evaluate(async () => (await window.__studio.store.kv.keys()).filter(k => k.startsWith('rec:')));
  check(left.length >= 6, 'tab killed while recording: the journal is on disk', `${left.length - 1} chunks`);
  check(await until(p, () => document.getElementById('askDlg').open), 'reopening offers to restore the recovered take');
  const blocks = left.filter(k => !k.endsWith('meta')).sort();
  const at = k => Number(k.split(':').pop()) - Number(blocks[0].split(':').pop()), next = await p.evaluate(async k => [...new Float32Array(await window.__studio.store.kv.get(k))], blocks[3]);
  await p.evaluate(k => window.__studio.store.kv.del(k), blocks[2]);
  await p.reload(); await p.waitForFunction(() => window.__studio);
  await until(p, () => document.getElementById('askDlg').open);
  await p.click('#askYes'); await until(p, () => window.__studio.project.tracks[1].clips.length);
  const [k] = await clips(p), seconds = k?.frames / 48000;
  check(k && seconds > 4.5, 'the recovered take keeps its length despite a missing chunk', `${seconds?.toFixed(2)} s`);
  // The missing chunk is all zeros and later samples keep their positions.
  const hole = await p.evaluate(([a, b, next]) => { const s = window.__studio, x = s.engine.sources.get(s.project.tracks[1].clips[0].source)[0]; return [x.subarray(a, b).every(v => v === 0), next.some(v => v !== 0) && next.every((v, i) => x[b + i] === v)]; }, [at(blocks[2]), at(blocks[3]), next]);
  check(hole.every(Boolean), 'a missing chunk becomes silence and later audio does not shift', hole.join());
  await until(p, async () => !(await window.__studio.store.kv.keys()).some(x => x.startsWith('rec:')));
  await p.reload(); await p.waitForFunction(() => window.__studio); await p.waitForTimeout(600);
  check(!await p.evaluate(() => document.getElementById('askDlg').open) && (await clips(p)).length === 1, 'a restored take is not offered again');
  await c.close();
}
// If saving fails after recovery, the only copy on disk must survive and later takes must not be overwritten.
async function recoverFull() {
  const c = await context(); let p = await open(c);
  await quiet(p); await take(p, 3500);
  const cdp = await c.newCDPSession(p), dead = p.waitForEvent('crash');
  cdp.send('Page.crash').catch(() => {}); await dead; await p.close().catch(() => {});
  p = await open(c); await until(p, () => document.getElementById('askDlg').open); await p.click('#askNo');
  await take(p, 1500); await p.click('#btnRec'); await until(p, () => window.__studio.project.tracks[1].clips.length);
  await until(p, () => window.__studio.ui.savedRev === window.__studio.ui.rev);
  const [sung] = await clips(p), logs = () => p.evaluate(async () => (await window.__studio.store.kv.keys()).filter(k => k.startsWith('rec:')).length);
  await until(p, async () => new Set((await window.__studio.store.kv.keys()).filter(k => k.startsWith('rec:')).map(k => k.split(':')[1])).size === 1);
  const n0 = await logs();
  await p.evaluate(() => { window.__full = true; });
  await p.click('#saveChip'); await p.click('[data-lib=place]'); await until(p, () => window.__studio.project.tracks.length > 2);
  await p.waitForTimeout(500); await p.click('#saveChip'); await p.waitForTimeout(500);
  check(n0 > 2 && await logs() === n0, 'saving fails after recovery: Local data opens and the journal stays on disk', `${n0} → ${await logs()}`);
  check(await p.locator('[data-lib=place]').count() === 0, 'a restored take is not listed again');
  const back = await p.evaluate(() => window.__studio.project.tracks.map(t => t.clips.map(k => [k.at, k.length])));
  check(JSON.stringify((await clips(p))[0]) === JSON.stringify(sung) && back[2]?.[0]?.[0] === 0, 'a recovered take goes to a new track at its original position without overwriting later takes', JSON.stringify(back));
  const asked = new Promise(r => p.once('dialog', d => { const t = d.type(); d.accept().then(() => r(t)); }));
  await p.evaluate(() => { window.__full = false; });
  await p.reload(); check(await Promise.race([asked, new Promise(r => setTimeout(() => r('none'), 1000))]) === 'beforeunload', 'closing the page with unsaved work triggers the browser prompt');
  await p.waitForFunction(() => window.__studio);
  check(await until(p, () => document.getElementById('askDlg').open), 'the unsaved recording can be recovered after reopening');
  await c.close();
}
async function wiped() {
  const c = await context(), p = await open(c);
  await quiet(p); await take(p, 1500); await p.click('#btnRec'); await until(p, () => window.__studio.project.tracks[1].clips.length);
  await until(p, () => window.__studio.ui.savedRev === window.__studio.ui.rev);
  const cdp = await c.newCDPSession(p);
  await cdp.send('Storage.clearDataForOrigin', {origin: new URL(site.url()).origin, storageTypes: 'indexeddb'}); await p.waitForTimeout(300);
  await p.evaluate(() => window.__studio.doc.change('n', q => { q.name = '丙'; }));
  await p.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev, null, {timeout: 25000});
  const keys = await p.evaluate(async () => window.__studio.store.kv.keys());
  check(keys.some(k => k.startsWith('src:')), 'site data cleared while open: the next save writes the full recording again', keys.join());
  await p.reload(); await p.waitForFunction(() => window.__studio);
  check((await clips(p)).length === 1 && await p.evaluate(() => !Object.values(window.__studio.project.sources).some(s => s.missing)), 'the recording is complete after reopening');
  await c.close();
}
async function twoTabs() {
  const c = await context(), a = await open(c), b = await c.newPage();
  await b.goto(site.url('&b')); await b.locator('#notice').waitFor({timeout: 15000}).catch(() => {});
  check(await b.locator('#notice').isVisible() && !await b.evaluate(() => !!window.__studio?.project), 'a second tab does not open the draft and explains why', await b.textContent('#noticeTitle'));
  await a.evaluate(() => window.__studio.doc.change('n', q => { q.name = '甲'; }));
  // Wait for the actual save before closing; a fixed delay is not enough on slow machines.
  check(await until(a, () => window.__studio.ui.savedRev === window.__studio.ui.rev), 'the first tab saves automatically before closing');
  await a.close({runBeforeUnload: false});
  check(await until(b, () => window.__studio?.project.name === '甲'), 'closing the first tab lets the second open the latest draft', await b.evaluate(() => window.__studio?.project?.name ?? 'not open'));
  await c.close();
}
async function micGone() {
  const c = await context(), p = await open(c);
  await quiet(p); await take(p, 2000);
  await p.evaluate(() => { const t = window.__mics.at(-1).getAudioTracks()[0]; t.stop(); t.dispatchEvent(new Event('ended')); });
  await until(p, () => window.__studio.project.tracks[1].clips.length);
  const [k] = await clips(p), note = await p.evaluate(() => `${document.getElementById('toast').textContent}${document.querySelector('.storage-bar')?.textContent ?? ''}`);
  check(k?.length > 48000 && /斷線/.test(note), 'microphone unplugged: recording stops, keeps the audio and explains why', note);
  await take(p, 1500);
  await p.evaluate(() => window.__ctx.at(-1).close());
  await until(p, () => !window.__studio.ui.rec);
  check((await p.evaluate(() => window.__studio.project.tracks[1].clips.length)) >= 1 && await p.evaluate(() => Object.keys(window.__studio.project.sources).length) >= 2, 'audio device stops: the recording is kept');
  await c.close();
}
async function full() {
  const c = await context(), p = await open(c);
  await quiet(p); await take(p, 1500);
  await p.evaluate(() => { window.__full = true; });
  check(await until(p, () => /空間不夠/.test(document.querySelector('.storage-bar')?.textContent ?? '')), 'storage fills up while recording: an alert appears immediately');
  await p.waitForTimeout(700); await p.click('#btnRec'); await until(p, () => window.__studio.project.tracks[1].clips.length);
  await p.waitForTimeout(500);
  check((await clips(p)).length === 1 && /沒存進|還沒存/.test(await p.textContent('.storage-bar')), 'the recording is kept and the page reports that the draft was not saved', await p.textContent('#saveChip'));
  await p.evaluate(() => { window.__full = false; window.__studio.doc.change('n', q => { q.name = '乙'; }); });
  await until(p, () => window.__studio.ui.savedRev === window.__studio.ui.rev);
  await p.reload(); await p.waitForFunction(() => window.__studio);
  check((await clips(p)).length === 1, 'saving resumes once space is available and survives a reload');
  await c.close();
}
async function exportFails() {
  const c = await context(), p = await open(c);
  await quiet(p); await take(p, 1500); await p.click('#btnRec'); await until(p, () => window.__studio.project.tracks[1].clips.length);
  await p.evaluate(() => { window.__killWorkers = true; }); await p.click('#btnRack'); await p.click('[data-preset=calm]');
  await p.click('#btnExport'); await p.click('#exportGo');
  const said = await until(p, () => /處理失敗/.test(document.getElementById('exportStatus').textContent));
  check(said && await p.locator('#exportGo').isEnabled(), 'worker crash during export: the failing track is named and the button is enabled again', await p.textContent('#exportStatus'));
  await p.evaluate(() => { window.__killWorkers = false; });
  const [dl] = await Promise.all([p.waitForEvent('download', {timeout: 20000}), p.click('#exportGo')]);
  check(readFileSync(await dl.path()).length > 48000 * 6, 'retrying the export succeeds', dl.suggestedFilename());
  check(await p.locator('#seal').isVisible(), 'the seal is shown when the export completes');
  // If the system takes the audio device away, export may continue or report failure, but must not hang.
  await p.evaluate(() => { document.getElementById('exportStatus').textContent = ''; return window.__ctx.at(-1).close(); });
  await p.click('#exportGo');
  const t0 = Date.now(), over = await p.waitForFunction(() => !document.getElementById('exportGo').disabled && /沒有回應|封好了/.test(document.getElementById('exportStatus').textContent), null, {timeout: 25000}).then(() => true, () => false);
  check(over, 'audio device lost during export: it does not hang and reports an outcome', `${((Date.now() - t0) / 1000).toFixed(0)} s: ${await p.textContent('#exportStatus')}`);
  await c.close();
}
async function backup() {
  const c = await context(), p = await open(c);
  await quiet(p); await take(p, 1500); await p.click('#btnRec'); await until(p, () => window.__studio.project.tracks[1].clips.length);
  const grab = () => p.evaluate(() => { const s = window.__studio, x = s.engine.sources.get(s.project.tracks[1].clips[0].source)[0]; let h = 0; for (const v of x) h = (h * 31 + Math.round(v * 8388608)) | 0; return `${x.length}:${h}`; });
  const before = await grab();
  await p.click('#saveChip');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btnBackup')]), bytes = readFileSync(await dl.path());
  const load = async b => { const [f] = await Promise.all([p.waitForEvent('filechooser'), p.click('#btnOpen')]); await f.setFiles({name: 'x.mujiu', mimeType: 'application/octet-stream', buffer: b}); };
  const bad = Buffer.from(bytes); bad[bad.length - 9] ^= 4;
  await load(bad); await until(p, () => /壞掉/.test(document.getElementById('toast').textContent));
  check(await grab() === before, 'opening a damaged backup reports the problem and leaves the current song unchanged', await p.textContent('#toast'));
  await p.evaluate(() => { document.getElementById('dataDlg').open || document.getElementById('saveChip').click(); });
  await load(bytes); await until(p, () => document.getElementById('askDlg').open); await p.click('#askYes');
  await until(p, () => /備份打開/.test(document.getElementById('toast').textContent));
  check(await grab() === before, 'a backup round trip preserves every recorded sample', dl.suggestedFilename());
  await p.evaluate(() => { document.getElementById('dataDlg').open || document.getElementById('saveChip').click(); });
  await p.click('#btnWipe'); await until(p, () => document.getElementById('askDlg').open);
  // A layout save is pending while a slow wipe runs; it must not write after the wipe.
  const go = p.waitForNavigation({timeout: 8000}).catch(() => {});
  await p.evaluate(() => { const s = window.__studio, clear = s.store.clear.bind(s.store); s.store.clear = async () => { await clear(); await new Promise(r => setTimeout(r, 600)); }; document.getElementById('trackHeaders').querySelector('.th-name').dispatchEvent(new WheelEvent('wheel', {deltaY: -100, bubbles: true, cancelable: true})); requestAnimationFrame(() => setTimeout(() => document.getElementById('askYes').click())); });
  await go;
  await p.waitForFunction(() => window.__studio);
  const keys = await p.evaluate(async () => (await window.__studio.store.kv.keys()).filter(k => k !== 'project'));
  check(!keys.length && !(await clips(p)).length, 'wiping local data removes everything', keys.join());
  await c.close();
}
const all = {countIn, doubleClick, crash, recoverFull, wiped, twoTabs, micGone, full, exportFails, backup}, pick = process.argv.slice(2);
try { await Promise.all(Object.entries(all).filter(([k]) => !pick.length || pick.includes(k)).map(([k, f]) => f().catch(e => check(false, `${k} aborted`, String(e.message).slice(0, 300))))); }
finally { await browser.close(); site.close(); }
check(!errors.length, 'no uncaught page errors', errors.join(' | ').slice(0, 400));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exitCode = results.every(Boolean) ? 0 : 1;
