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
  await p.goto(site.url()); await p.waitForFunction(() => window.__studio);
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
  await p.goto(site.url()); await p.waitForFunction(() => window.__studio); await p.click('#btnRack'); await p.click('[data-preset="cloud"]'); await show(p, 'glue'); await type(p, 'ratio', '5');
  await p.evaluate(async w => { const s = window.__studio; await s.importFiles([new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], 'v.wav')], s.project.tracks[1].id, 0); }, song(.1)); await idle(p);
  const t = () => p.evaluate(() => { const t = window.__studio.project.tracks[1]; return [t.input, t.vol]; }), a = await t(); check(a[0] > 5, 'choosing and tweaking a preset before recording still measures the first take', a[0]);
  await p.click('[data-input]'); await p.click('#inputDlg .seg label:has([value=follow])'); await p.click('#inputOk'); const b = await t(); check(b[0] == null && Math.abs(b[1] - Math.min(12, a[0])) < .11, 'returning to automatic moves the fader so the volume does not drop', b.join());
  await p.context().close();
}
async function fresh() {
  const p = await open();
  await p.evaluate(() => { const s = window.__studio; s.addTool(s.project.tracks[1].id, 'glue'); }); await idle(p);
  check(await p.evaluate(() => window.__studio.project.tracks[1].input) === 0, 'an effect added by hand works on the file level (0 dB input)');
  await p.context().close();
}
try { await Promise.all([panel, live, fresh, remeasure, presetFirst].map(f => f().catch(e => check(false, `${f.name} did not finish`, String(e.message).slice(0, 400))))); check(!errors.length, 'no uncaught page errors', errors.slice(0, 4).join(' | ')); }
finally { await browser.close(); site.close(); }
console.log(`\nEffects: ${ran - bad}/${ran} passed`);
process.exitCode = bad ? 1 : 0;
