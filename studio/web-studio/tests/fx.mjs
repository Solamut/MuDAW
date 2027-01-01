// SPDX-License-Identifier: AGPL-3.0-only
// Effects panel, live processing, input gain, comparison and loop range in a real browser.
// Build first, then run from studio/: node web-studio/tests/fx.mjs
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24} from '../src/core/wav.mjs';

let ran = 0, bad = 0;
const check = (ok, what, detail = '') => { ++ran; if (!ok) ++bad; console.log(`${ok ? '✔' : '✖'} ${what}${detail !== '' ? ` — ${detail}` : ''}`); };
const song = k => Buffer.from(wav24(voice(48000, 1, 10).map(x => x.map(v => v * k)), 48000).bytes).toString('base64');
const site = await serve(), browser = await launch(), errors = [];
async function open(k = 1) {
  const p = await (await browser.newContext({viewport: {width: 1440, height: 860}})).newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.goto(site.url()); await p.waitForFunction(() => window.__studio, null, {timeout: 30000});
  await p.evaluate(async w => { const s = window.__studio; await s.importFiles([new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], 'vocal.wav')], s.project.tracks[1].id, 0); }, song(k));
  await p.click('#btnRack');
  return p;
}
const idle = p => p.waitForFunction(() => !window.__studio.engine.busy, null, {timeout: 60000});
const values = (p, id) => p.evaluate(id => window.__studio.project.tracks[1].chain.find(s => s.id === id).values, id);
const show = (p, id) => p.click(`.tool-sticker[data-tool=${id}] img`);
const type = async (p, id, v) => { await p.fill(`[data-pnum="${id}"]`, v); await p.press(`[data-pnum="${id}"]`, 'Enter'); };

async function panel() {
  const p = await open();
  await p.click('[data-preset="cloud"]'); await idle(p); await show(p, 'glue');
  const before = await values(p, 'glue');
  await p.focus('[data-pnum="threshold"]'); await p.press('[data-pnum="threshold"]', 'Enter');
  check((await values(p, 'glue')).threshold === before.threshold, 'leaving a value untouched keeps its full precision', before.threshold);
  await type(p, 'threshold', '-18.5'); await type(p, 'ratio', '∞');
  let v = await values(p, 'glue'); check(v.threshold === -18.5 && v.ratio === 100, 'typed values are applied, including an infinite ratio', `${v.threshold}, ${v.ratio}`);
  await type(p, 'ratio', 'abc'); check((await values(p, 'glue')).ratio === 100 && await p.inputValue('[data-pnum="ratio"]') === '∞:1', 'unreadable input is ignored and the old value returns');
  await p.dblclick('[data-prange="attack"]'); check((await values(p, 'glue')).attack === 12, 'double-click resets a parameter');
  await p.hover('[data-prange="attack"]'); await p.evaluate(() => document.activeElement.blur()); await p.mouse.wheel(0, -100); await p.waitForTimeout(100);
  check((await values(p, 'glue')).attack === 12, 'the wheel does nothing until a control has focus');
  await p.focus('[data-prange="attack"]'); await p.mouse.wheel(0, -100); await p.waitForTimeout(100);
  check((await values(p, 'glue')).attack > 12, 'the wheel adjusts the focused control');
  // Each gesture is its own undo step.
  await type(p, 'knee', '3'); await type(p, 'knee', '9'); await p.dblclick('[data-prange="knee"]'); await p.evaluate(() => document.activeElement.blur()); const undo = async () => { await p.click('#btnUndo'); return (await values(p, 'glue')).knee; };
  const steps = [await undo(), await undo(), await undo()]; check(steps.includes(9) && steps.includes(3), 'separate edits of one parameter undo one at a time', steps.join());
  await p.click('[data-ab]'); await type(p, 'knee', '20'); await p.click('[data-ab]'); const a = (await values(p, 'glue')).knee; await p.click('[data-ab]');
  check(a !== 20 && (await values(p, 'glue')).knee === 20, 'A/B switches between two settings');
  await show(p, 'eq'); await p.click('[data-band="2"]'); await type(p, 'freq2', '3.6k'); check((await values(p, 'eq')).freq2 === 3600, 'frequencies accept k');
  await p.selectOption('[data-pselect="type2"]', '5'); check(await p.isDisabled('[data-pnum="gain2"]'), 'gain is disabled for shapes that have none');
  const g = await p.locator('.tool-graph').boundingBox(), on = async () => Object.entries(await values(p, 'eq')).filter(([k, x]) => /^on/.test(k) && x).length, n = await on();
  await p.mouse.dblclick(g.x + g.width * .5, g.y + g.height * .12); check(await on() === n + 1, 'double-clicking the graph adds a band');
  await p.context().close();
}
async function live() {
  const p = await open(1.4);
  await p.click('[data-preset="cloud"]'); await idle(p);
  const input = await p.evaluate(() => window.__studio.project.tracks[1].input);
  check(typeof input === 'number' && await p.textContent('[data-input]').then(t => !/自動/.test(t)), 'one-tap stores a fixed input gain', input);
  await show(p, 'eq'); await p.click('#btnPlay');
  await p.waitForSelector('.fx-live:not([hidden])', {timeout: 20000}).then(() => check(true, 'live processing starts during playback'), () => check(false, 'live processing starts during playback'));
  const level = async () => { let m = 0; for (let i = 0; i < 12; ++i) { m = Math.max(m, await p.evaluate(() => window.__studio.ui.meters.tracks[window.__studio.project.tracks[1].id] ?? 0)); await p.waitForTimeout(40); } return m; };
  const loud = await level(), t0 = Date.now(); await type(p, 'output', '-24');
  await p.waitForFunction(x => (window.__studio.ui.meters.tracks[window.__studio.project.tracks[1].id] ?? 9) < x, loud * .3, {timeout: 700, polling: 20}).then(() => check(true, 'a parameter change is heard before the background render', `${Date.now() - t0} ms`), () => check(false, 'a parameter change is heard before the background render'));
  await type(p, 'output', '0');
  const rev = await p.evaluate(() => JSON.stringify(window.__studio.project)); await p.waitForSelector('.fx-live:not([hidden])'); await p.click('[data-listen]');
  check(await p.getAttribute('[data-listen]', 'aria-pressed') === 'true' && await p.evaluate(() => JSON.stringify(window.__studio.project)) === rev, 'band solo is monitoring only and does not change the project');
  await show(p, 'glue'); check(await p.getAttribute('[data-listen]', 'aria-pressed') === 'false', 'opening another effect ends the solo');
  await p.click('#btnBypassAll'); check(await p.getAttribute('#btnBypassAll', 'aria-pressed') === 'true' && await p.evaluate(() => JSON.stringify(window.__studio.project) && !window.__studio.project.tracks[1].bypassAll), 'comparing with the original does not change the project'); await p.click('#btnBypassAll');
  // Switching tracks or collapsing the panel returns to normal monitoring.
  await p.click('#btnBypassAll'); await p.click('.th-row[data-track="backing"] .th-name').catch(() => p.click('.th-row[data-track="backing"]')); check(await p.evaluate(() => window.__studio.ui.compare) === null, 'selecting another track ends the comparison');
  await p.evaluate(() => document.querySelectorAll('.th-row')[1].click()); await p.click('#btnPlay'); await idle(p);
  // Drag on the ruler to set a loop, double-click to clear it.
  const r = await p.locator('#ruler').boundingBox(); await p.mouse.move(r.x + 100, r.y + 10); await p.mouse.down(); await p.mouse.move(r.x + 320, r.y + 10, {steps: 5}); await p.mouse.up();
  const range = await p.evaluate(() => window.__studio.ui.range); check(range && range[1] > range[0] && await p.isVisible('#loopRange') && await p.evaluate(() => window.__studio.ui.loop), 'dragging on the ruler sets a loop range', range?.join('–'));
  await p.mouse.dblclick(r.x + 200, r.y + 10); check(await p.evaluate(() => window.__studio.ui.range) === null, 'double-clicking the ruler clears it');
  // Input gain dialog.
  await p.click('#btnRack'); await p.click('#btnBypassAll'); await p.waitForTimeout(300);
  check(await p.getAttribute('#btnBypassAll', 'aria-pressed') === 'true' && await p.evaluate(() => window.__studio.ui.compare !== null), 'comparison also works with the panel collapsed');
  await p.click('#btnBypassAll'); check(await p.evaluate(() => window.__studio.ui.compare) === null, 'pressing it again returns to the processed sound'); await p.click('#btnRack');
  await p.click('[data-input]'); await p.fill('#inputDb', '-3'); await p.click('#inputOk'); check(await p.evaluate(() => window.__studio.project.tracks[1].input) === -3, 'the input gain can be set by hand');
  await p.context().close();
}
async function remeasure() {
  const p = await open(.1), input = () => p.evaluate(() => window.__studio.project.tracks[1].input), load = k => p.evaluate(async w => { const s = window.__studio, id = s.project.tracks[1].id; await s.importFiles([new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], 'v.wav')], id, 0); }, song(k));
  await p.click('[data-preset="cloud"]'); await idle(p); const quiet = await input();
  await load(1.4); await idle(p); const loud = await input(); check(quiet - loud > 15, 'replacing the whole take measures the one-tap input gain again', `${quiet} → ${loud}`);
  await p.click('[data-input]'); await p.fill('#inputDb', '2'); await p.click('#inputOk'); await p.click('[data-preset="rain"]'); await load(.1); await idle(p); check(await input() === 2, 'an input gain set by hand is never replaced');
  await p.context().close();
}
async function presetFirst() {
  const p = await (await browser.newContext({viewport: {width: 1440, height: 860}})).newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errors.push(e.message));
  await p.goto(site.url()); await p.waitForFunction(() => window.__studio, null, {timeout: 30000}); await p.click('#btnRack'); await p.click('[data-preset="cloud"]'); await show(p, 'glue'); await type(p, 'ratio', '5');
  await p.evaluate(async w => { const s = window.__studio; await s.importFiles([new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], 'v.wav')], s.project.tracks[1].id, 0); }, song(.1)); await idle(p);
  const t = () => p.evaluate(() => { const t = window.__studio.project.tracks[1]; return [t.input, t.vol]; }), a = await t(); check(a[0] > 5, 'choosing and tweaking a preset before recording still measures the first take', a[0]);
  await p.click('[data-input]'); await p.click('#inputDlg .seg label:has([value=follow])'); await p.click('#inputOk'); const b = await t(); check(b[0] == null && Math.abs(b[1] - Math.min(12, a[0])) < .11, 'returning to automatic moves the fader so the volume does not drop', b.join());
  await p.context().close();
}
async function looping() {
  const p = await open(); await p.click('[data-preset="cloud"]'); await idle(p); await show(p, 'eq');
  // A loop shorter than the effects' warm-up, changed while it plays.
  await p.evaluate(() => { const s = window.__studio, n = window.__log = {ended: 0, started: 0, pos: [], lost: 0}; s.platform.audio.onMixer(m => { if (m.type === 'ended') ++n.ended; if (m.type === 'started') ++n.started; if (m.type === 'meter' && m.pos !== null) n.pos.push(m.pos); if (m.type === 'live-meter') n.live = m.pos; }); s.ui.range = [96000, 129600]; s.ui.loop = true; s.play(96000); });
  await p.waitForSelector('.fx-live:not([hidden])', {timeout: 20000}); await p.waitForFunction(() => window.__log.live !== undefined, null, {timeout: 15000}); await p.waitForTimeout(1500);
  const r = await p.evaluate(async () => {
    const s = window.__studio, id = s.project.tracks[1].id, seen = [], off = s.platform.audio.onMixer(m => { if (m.type === 'meter') seen.push({pos: m.pos, lvl: m.tracks[id] ?? 0}); if (m.type === 'live-meter' && seen.length) seen.at(-1).live = true; });
    const wait = ms => new Promise(r => setTimeout(r, ms)), peak = () => Math.max(...seen.splice(0).map(x => x.lvl));
    await wait(1500); const loud = peak(), n = document.querySelector('[data-pnum="output"]'); n.value = '-24'; n.dispatchEvent(new Event('change', {bubbles: true}));
    await wait(200); seen.length = 0; await wait(2200); const all = seen.slice(), quiet = peak(); off?.();
    return {loud, quiet, turns: all.filter((x, i) => i && x.pos < all[i - 1].pos).length, live: all.slice(0, -1).filter(x => !x.live).length, inside: all.every(x => x.pos >= 96000 && x.pos < 129600), ended: window.__log.ended, started: window.__log.started};
  });
  check(r.turns >= 2 && r.inside && r.ended === 0 && r.started === 1, 'the loop repeats without stopping the transport', JSON.stringify(r));
  check(r.live === 0 && r.quiet < r.loud * .2, 'every pass, including its start, plays the new setting', `${r.loud.toFixed(3)} → ${r.quiet.toFixed(3)}, ${r.live} blocks without live processing`);
  // Reverb length changes the tail; it must not restart the live chain.
  await show(p, 'space'); await p.waitForTimeout(400);
  const gaps = await p.evaluate(async () => {
    let meters = 0, live = 0; const s = window.__studio, off = s.platform.audio.onMixer(m => { if (m.type === 'meter') ++meters; if (m.type === 'live-meter') ++live; });
    for (let i = 0; i < 20; ++i) { const n = document.querySelector('[data-pnum="decay"]'); n.value = String(1 + i * .1); n.dispatchEvent(new Event('change', {bubbles: true})); await new Promise(r => setTimeout(r, 50)); }
    off?.(); return meters - live;
  });
  check(gaps <= 1, 'changing the reverb length while looping never drops back to the old render', `${gaps} blocks`);
  // Looping a selected clip survives undo, which clears the selection.
  await p.evaluate(() => { const s = window.__studio; s.stop(); s.ui.range = null; s.ui.clip = s.project.tracks[1].clips[0].id; s.play(470000); }); await p.click('#btnUndo'); await p.waitForTimeout(600);
  check(await p.evaluate(() => window.__studio.ui.playing && window.__studio.ui.clip === null), 'undo while looping keeps playing'); await p.evaluate(() => { const s = window.__studio; window.__log.pos.length = 0; });
  await p.waitForTimeout(600); const back = await p.evaluate(() => window.__log.pos.some((v, i, a) => i && v < a[i - 1]) || window.__studio.ui.pos < 400000); check(back, 'and the selected clip still loops');
  // Clicking empty space is a deliberate deselect: play from there, not from the old loop.
  const lane = await p.locator('.lane').nth(1).boundingBox(), end = await p.evaluate(() => { const c = document.querySelectorAll('.lane')[1].querySelector('.clip').getBoundingClientRect(); return c.right; });
  await p.mouse.click(end + 60, lane.y + lane.height / 2); await p.waitForTimeout(400);
  check(await p.evaluate(() => window.__studio.ui.pos >= 470000), 'clicking empty space does not jump back to the looped clip', await p.evaluate(() => window.__studio.ui.pos));
  await p.evaluate(() => { const s = window.__studio; s.stop(); window.__log.started = 0; s.ui.range = [96000, 129600]; s.play(96000); }); await p.waitForTimeout(300);
  await p.click('#btnLoop'); await p.waitForFunction(() => window.__studio.ui.pos > 134400, null, {timeout: 5000}).then(() => check(true, 'turning the loop off plays on past its end'), () => check(false, 'turning the loop off plays on past its end'));
  check(await p.evaluate(() => window.__log.started) === 1, 'and does not restart playback'); await p.context().close();
}
async function twins() {
  const p = await open(); const add = async id => { await p.click('.add-tool-btn'); await p.click(`#pickerGrid [data-add="${id}"]`); }, chain = () => p.evaluate(() => window.__studio.project.tracks[1].chain.map(s => [s.key ?? s.id, s.values.ratio, s.on]));
  const card = () => p.getAttribute('.tool-card', 'data-tool');
  await add('glue'); await add('eq'); await add('glue'); check(await card() === 'glue-2' && await p.locator('.tool-sticker').count() === 3, 'the same effect can be added twice');
  const names = await p.locator('.ts-nick').allTextContents(); check(/1$/.test(names[0]) && /2$/.test(names[2]) && !/\d$/.test(names[1]), 'duplicates are numbered', names.join(', '));
  await type(p, 'ratio', '8'); await show(p, 'glue'); await type(p, 'ratio', '2'); let c = await chain(); check(c[0][1] === 2 && c[2][1] === 8, 'each keeps its own settings', JSON.stringify(c));
  await p.click('[data-toggle="glue-2"]'); c = await chain(); check(c[0][2] && !c[2][2], 'each has its own power switch'); await p.click('[data-toggle="glue-2"]');
  await show(p, 'glue-2'); await p.click('.add-tool-btn'); await p.click('#pickerCopy'); c = await chain(); check(c[3]?.[0] === 'glue-3' && c[3][1] === 8 && await card() === 'glue-3', 'an effect can be duplicated with its settings', JSON.stringify(c));
  await p.click('[data-remove]'); await idle(p); await show(p, 'glue-2'); await p.click('#btnPlay'); await p.waitForSelector('.fx-live:not([hidden])', {timeout: 20000}); await p.waitForTimeout(1500);
  const out = () => p.locator('[data-fxm="in"] em').textContent(); await type(p, 'makeup', '-20').catch(() => {}); const second = await out(); await show(p, 'glue'); await p.waitForTimeout(500); const first = await out();
  check(/\d/.test(first) && /\d/.test(second), 'each has its own meters', `${first} / ${second}`);
  await p.click('[data-listen]'); check(await p.evaluate(() => document.querySelector('.tool-card').dataset.tool === 'glue') && await p.getAttribute('[data-listen]', 'aria-pressed') === 'true', 'detector listening follows the open one'); await p.click('#btnPlay');
  await p.evaluate(() => window.__studio.save()); await p.reload(); await p.waitForFunction(() => window.__studio, null, {timeout: 30000}); c = await chain(); check(c.map(x => x[0]).join() === 'glue,eq,glue-2' && c[2][1] === 8 && await p.evaluate(() => window.__studio.project.version) === 4, 'duplicates survive a reload', JSON.stringify(c));
  await p.context().close();
}
async function fresh() {
  const p = await open();
  await p.evaluate(() => { const s = window.__studio; s.addTool(s.project.tracks[1].id, 'glue'); }); await idle(p);
  check(await p.evaluate(() => window.__studio.project.tracks[1].input) === 0, 'an effect added by hand works on the file level (0 dB input)');
  await p.context().close();
}
const jobs = [panel, live, looping, twins, remeasure, presetFirst, fresh].filter(f => process.argv.length < 3 || process.argv.includes(f.name));
// At most four pages at once, so slower machines are not overloaded.
const worker = async () => { for (let f; f = jobs.shift();) await f().catch(e => check(false, `${f.name} did not finish`, String(e.message).slice(0, 400))); };
try { await Promise.all([1, 2, 3, 4].map(worker)); check(!errors.length, 'no uncaught page errors', errors.slice(0, 4).join(' | ')); }
finally { await browser.close(); site.close(); }
console.log(`\nEffects: ${ran - bad}/${ran} passed`);
process.exitCode = bad ? 1 : 0;
