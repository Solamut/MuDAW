// SPDX-License-Identifier: AGPL-3.0-only
// Effects panel, live processing, input gain, comparison and loop range in a real browser.
// Build first, then run from studio/: node web-studio/tests/fx.mjs
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {readFileSync} from 'node:fs';
import {wav24} from '../src/core/wav.mjs';
import {Mixer, openReverb} from '../src/core/mix.mjs';
import {mixOf} from '../src/core/automation.mjs';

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
  await p.click('[data-preset="cloud"]'); await idle(p); await show(p, 'eq');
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
  await show(p, 'eq'); await p.click('[data-input]'); await p.fill('#inputDb', '2'); await p.click('#inputOk'); await p.click('[data-preset="rain"]'); await load(.1); await idle(p); check(await input() === 2, 'an input gain set by hand is never replaced');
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
// The effects browser, the card overview, the shared reverb and automation curves.
async function browse() {
  const p = await open(), chain = () => p.evaluate(() => window.__studio.project.tracks[1].chain.map(s => s.id).join());
  await p.click('.add-tool-btn'); check(await p.locator('#pickerGrid [data-add]').count() === 10, 'the effects browser lists every effect');
  await p.click('[data-kind="dynamics"]'); check(await p.locator('#pickerGrid [data-add]').count() === 4, 'a category narrows the list');
  await p.fill('#pickerFind', 'reverb'); check(await p.locator('#pickerGrid [data-add]').count() < 4 && await p.isVisible('[data-add="space"]'), 'search covers all categories and English names');
  await p.fill('#pickerFind', 'zzz'); check(await p.isVisible('.picker-all'), 'an empty search says so');
  await p.fill('#pickerFind', ''); await p.click('[data-add="glue"]'); check(await chain() === 'glue' && await p.isVisible('.tool-card[data-tool="glue"]'), 'picking a row adds the effect and opens it');
  await p.click('[data-all]'); check(await p.isVisible('.fx-card[data-tool="glue"]') && !await p.isVisible('.tool-card'), 'back to the overview');
  const before = (await values(p, 'glue')).threshold, d = await p.locator('.dial:has([data-dial="glue/threshold"])').boundingBox(), steps = await p.evaluate(() => window.__studio.doc.undoList.length);
  await p.mouse.move(d.x + 20, d.y + 20); await p.mouse.down(); await p.mouse.move(d.x + 20, d.y - 20, {steps: 8}); await p.mouse.up();
  check((await values(p, 'glue')).threshold > before + 1 && await p.evaluate(() => window.__studio.doc.undoList.length) === steps + 1, 'turning a knob changes the setting in one undo step', `${before} → ${(await values(p, 'glue')).threshold}`);
  await p.focus('[data-dial="glue/threshold"]'); const at = (await values(p, 'glue')).threshold; await p.keyboard.press('ArrowDown'); check((await values(p, 'glue')).threshold < at && await p.evaluate(() => document.activeElement.dataset.dial) === 'glue/threshold', 'arrow keys turn a focused knob');
  await p.dblclick('.dial:has([data-dial="glue/threshold"])', {force: true}); check((await values(p, 'glue')).threshold === before, 'double-click resets a knob');
  await p.click('[data-tune="glue"]'); check(await p.isVisible('.tool-card[data-tool="glue"]'), 'Edit opens the full editor'); await p.click('[data-all]');
  await p.click('[data-drop="glue"]'); check(await chain() === '', 'a card can be removed');
  await p.context().close();
}
async function curves() {
  const p = await open(), T = () => p.evaluate(() => window.__studio.project.tracks[1]), lane = async () => p.locator('.lane:nth-child(2) .auto-in').boundingBox();
  await p.keyboard.press('a'); check(await p.getAttribute('#btnAuto', 'aria-pressed') === 'true' && await p.locator('.auto').count() === 2, 'A shows a curve on every track');
  let b = await lane(); await p.click('#btnSnap');
  await p.mouse.click(b.x + 80, b.y + b.height * .5); await p.mouse.click(b.x + 240, b.y + b.height * .9);
  let t = await T(); check(t.auto?.vol?.length === 2 && Math.abs(t.auto.vol[0][0] - 96000) < 1500 && t.auto.vol[0][1] > t.auto.vol[1][1], 'clicking adds points where you click', JSON.stringify(t.auto));
  await p.mouse.move(b.x + 240, b.y + b.height * .9); await p.mouse.down(); await p.mouse.move(b.x + 200, b.y + b.height * .2, {steps: 6}); await p.mouse.up();
  const moved = (await T()).auto.vol; check(Math.abs(moved[1][0] - 240000) < 1500 && moved[1][1] > moved[0][1], 'dragging moves a point', JSON.stringify(moved));
  await p.keyboard.press('ArrowDown'); check((await T()).auto.vol[1][1] < moved[1][1], 'arrow keys adjust the selected point');
  await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z'); check((await T()).auto.vol[1][1] === t.auto.vol[1][1], 'undo steps back through the keyboard nudge and the drag');
  await p.waitForTimeout(450); await p.mouse.dblclick(b.x + 80, b.y + b.height * .5); check((await T()).auto.vol.length === 1, 'double-click deletes a point');
  await p.keyboard.press('Control+z'); check((await T()).clips.length === 1 && (await T()).auto.vol.length === 2, 'deleting a point never touches the clip');
  // Undo in the middle of a drag must not hand the drag to another point.
  await p.waitForTimeout(450); await p.mouse.move(b.x + 400, b.y + b.height * .5); await p.mouse.down(); await p.keyboard.press('Control+z'); const held = JSON.stringify((await T()).auto.vol);
  await p.mouse.move(b.x + 300, b.y + b.height * .9, {steps: 4}); await p.mouse.up(); check(JSON.stringify((await T()).auto.vol) === held && JSON.parse(held).length === 2, 'undo during a drag ends the drag');
  await p.keyboard.press('a'); check(await p.isDisabled('.th-row:nth-child(2) [data-act="vol"]') && await p.isVisible('.th-row:nth-child(2) [data-act="auto-open"]'), 'with the curves hidden, the fader is locked and a marker leads back');
  const at = f => p.evaluate(f => { const s = window.__studio; return s.play(f).then(() => new Promise(ok => setTimeout(() => { s.stop(); ok(document.querySelector('.th-row:nth-child(2) .th-db').textContent); }, 60))); }, f);
  check(await at(0) !== await at(48000 * 8), 'the locked fader shows the value at the playhead');
  // Effect parameters and the send.
  await p.click('.add-tool-btn'); await p.click('[data-add="eq"]'); await p.click('[data-all]');
  await p.click('#btnAuto'); await p.selectOption('.th-row:nth-child(2) .auto-pick', 'eq/output'); b = await lane(); await p.mouse.click(b.x + 100, b.y + b.height * .8);
  check((await T()).chain[0].auto?.output?.length === 1 && await p.locator('[data-auto-param="eq/output"]').count() >= 0, 'effect settings can be automated');
  await p.click('.fx-card img'); check(await p.isVisible('.tool-card [data-auto-param="eq/output"]') && await p.locator('.tool-card [data-prange="output"]').count() === 0, 'an automated setting says so in the editor instead of showing a dead slider');
  await p.click('#btnReverb'); await p.click('[data-rv="room:palace"]'); await p.evaluate(() => { const i = document.querySelectorAll('#reverbBody [data-rv^="send:"]')[1]; i.value = 600; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); }); await p.click('#reverbClose');
  const r = await p.evaluate(() => ({r: window.__studio.project.reverb, s: window.__studio.project.tracks[1].send})); check(r.r?.room === 'palace' && r.s > -30 && r.s < 0, 'the reverb window sets the space and each send', JSON.stringify(r.s));
  // The worklet export must equal the same mix computed here.
  await idle(p); await p.evaluate(() => { window.__studio.doc.change('l', q => { q.limiter = false; }); }); await idle(p);
  const got = await p.evaluate(async () => { const s = window.__studio, m = await s.engine.exportMix(s.project), a = await s.fetchAudio(s.project.tracks[1].id), b64 = x => { const u = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); let o = ''; for (let i = 0; i < u.length; i += 32768) o += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(o); }; return {project: s.project, frames: m.frames, L: b64(m.L), R: b64(m.R), audio: a.map(b64)}; });
  const arr = s => { const u = Uint8Array.from(Buffer.from(s, 'base64')); return new Float32Array(u.buffer); }, mix = new Mixer(48000), v = got.project.tracks[1], L = new Float32Array(got.frames), R = new Float32Array(got.frames);
  mix.setAudio(v.id, got.audio.map(arr)); mix.setBus(await openReverb(await WebAssembly.compile(readFileSync('build-web/space-simd.wasm')), 48000, got.project.reverb)); mix.setParams([{id: v.id, ...mixOf(v), mute: false, solo: false}], false, got.project.reverb); mix.process(L, R, 0, got.frames);
  const diff = (a, b) => a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0), gL = arr(got.L), gR = arr(got.R);
  check(diff(L, gL) === 0 && diff(R, gR) === 0 && gL.some(x => Math.abs(x) > .01), 'the exported mix includes curves, send and reverb, sample for sample', `${diff(L, gL)}`);
  await p.click('#btnExport'); await p.click('[name=expKind][value=stems] + span'); check(/殘響回送/.test(await p.textContent('#exportList')), 'the stem list includes the reverb return');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#exportGo')]); const names = await p.evaluate(() => window.__lastExport.stems); check(!!d && names.length === 2 && /殘響回送/.test(names[1]), 'the ZIP contains the reverb return', names.join());
  await p.click('#exportClose'); await p.click('[data-preset="cloud"]'); check(/自動化也一起換掉/.test(await p.textContent('#toast')), 'a one-tap preset says when it replaces effect automation');
  await p.click('#btnAuto').catch(() => {}); await p.evaluate(() => window.__studio.save()); await p.reload(); await p.waitForFunction(() => window.__studio); check((await T()).auto?.vol?.length === 2 && (await p.evaluate(() => window.__studio.project.reverb.room)) === 'palace', 'curves and the reverb survive a reload');
  await p.context().close();
}
async function reverbDown() {
  const p = await open(); site.down = true; await p.click('#btnPlay'); await p.evaluate(() => { const s = window.__studio; s.doc.change('send', q => { q.tracks[1].send = -6; q.reverb = {on: true, vol: 0, room: 'hall', values: {size: 62, decay: 2.4, brightness: 58, lowcut: 220, predelay: 32, width: 100, highcut: 20000}}; }); s.sendParams(); });
  check(await p.waitForFunction(() => /殘響沒有載入成功/.test(document.getElementById('toast').textContent), null, {timeout: 8000}).then(() => true, () => false), 'a reverb that cannot load is reported'); site.down = false;
  errors.splice(0, errors.length, ...errors.filter(e => !/503/.test(e)));
  await p.context().close();
}
const jobs = [browse, curves, panel, live, looping, twins, remeasure, presetFirst, fresh].filter(f => process.argv.length < 3 || process.argv.includes(f.name));
// At most four pages at once, so slower machines are not overloaded.
const worker = async () => { for (let f; f = jobs.shift();) await f().catch(e => check(false, `${f.name} did not finish`, String(e.message).slice(0, 400))); };
try { await Promise.all([1, 2, 3, 4].map(worker));
  if (process.argv.length < 3 || process.argv.includes('reverbDown')) await reverbDown().catch(e => check(false, 'reverbDown did not finish', String(e.message).slice(0, 400))); // alone: it blocks downloads for every page
  check(!errors.length, 'no uncaught page errors', errors.slice(0, 4).join(' | ')); }
finally { await browser.close(); site.close(); }
console.log(`\nEffects: ${ran - bad}/${ran} passed`);
process.exitCode = bad ? 1 : 0;
