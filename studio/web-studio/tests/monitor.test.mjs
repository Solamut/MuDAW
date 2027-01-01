// SPDX-License-Identifier: AGPL-3.0-only
// Live monitoring: what the singer hears while recording must add no audible delay.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Monitor, Clamp, monitorPlan, fullPlan, coresFor, verdict, GOOD_MS, FAIR_MS} from '../src/core/monitor.mjs';
import {assess, probe, lagOf} from '../src/core/latency.mjs';
import {fresh} from '../src/core/tools.mjs';
import {load, Tool} from '../../web/host.mjs';
import {voice} from '../../web/signal.mjs';

const RATE = 48000;
const wasm = id => readFileSync(new URL(`../../build-web/${id}-simd.wasm`, import.meta.url));
const modules = Object.fromEntries(['eq', 'glue', 'push'].map(id => [id, wasm(id)]));
const slot = (id, values = {}, more = {}) => ({id, on: true, values: {...fresh(id), ...values}, ...more});
const LOUD_EQ = {on6: 1, type6: 1, freq6: 3000, gain6: 9, q6: 1};
const track = (...chain) => ({id: 'v', kind: 'vocal', input: 0, chain});
const ALL = () => track(slot('eq', LOUD_EQ), slot('glue', {precomp: 20, threshold: -30, ratio: 6, attack: 1}), slot('push', {drive: 6, ceiling: -6}));

async function opened(plan, want = 1) {
  const m = new Monitor(RATE);
  await m.open({...plan, modules}); m.want = want; m.mix = want;
  return m;
}
function play(m, mic, backing = null, n = 128) {
  const len = (mic ?? backing[0]).length, L = new Float32Array(len), R = new Float32Array(len);
  for (let i = 0; i + n <= len; i += n) m.process(mic ? [mic.subarray(i, i + n)] : [], backing?.map(b => b.subarray(i, i + n)) ?? null, L.subarray(i, i + n), R.subarray(i, i + n));
  return [L, R];
}
const first = x => x.findIndex(v => Math.abs(v) > 1e-6);
const peak = x => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
const apart = (a, b) => a.reduce((d, v, i) => Math.max(d, Math.abs(v - b[i])), 0);

test('EQ, compressor and limiter together add zero samples, even across blocks', async () => {
  const plan = monitorPlan(ALL());
  assert.deepEqual(plan.slots.map(s => s.id), ['eq', 'glue', 'push']);
  for (const at of [0, 127, 1000]) {
    const mic = new Float32Array(4096); mic[at] = .5;
    const [L, R] = play(await opened(plan), mic);
    assert.equal(first(L), at); assert.equal(first(R), at);
  }
});

test('the offline limiter and compressor look-ahead would fail the audible limit, so the monitor must not use them', async () => {
  const late = async (id, set) => { const t = new Tool(await load(modules[id]), id); t.set({...fresh(id), ...set}); t.prepare(RATE, 128, 1); const n = t.latency; t.close(); return n / 48; };
  assert.ok(await late('push', {}) > GOOD_MS); assert.ok(await late('push', {bypass: 1}) > GOOD_MS);
  assert.equal(await late('glue', {precomp: 20}), 20);
  const m = new Monitor(RATE);
  await assert.rejects(m.open({slots: [{id: 'glue', set: {...fresh('glue'), precomp: 20}}], modules}), /960/, 'a delayed effect is refused, not silently accepted');
});

test('each of the three effects is really heard', async () => {
  const mic = voice(RATE, 1, 1)[0].subarray(0, 47872), full = play(await opened(monitorPlan(ALL())), mic)[0];
  for (const k of [0, 1, 2]) {
    const t = ALL(); t.chain[k].on = false;
    assert.ok(apart(full, play(await opened(monitorPlan(t)), mic)[0]) > .01, `removing ${t.chain[k].id} changes the sound`);
  }
  assert.ok(peak(full) <= 10 ** (-6 / 20) + 1e-6, 'the limiter ceiling is respected');
});

test('input gain follows the track: a manual value stays, an automatic one is undone afterwards', () => {
  const t = track(slot('eq')); assert.deepEqual([monitorPlan(t, 2).gain, monitorPlan(t, 2).back], [2, 1]);
  delete t.input; assert.deepEqual([monitorPlan(t, 2).gain, monitorPlan(t, 2).back], [2, .5]);
});

test('bypass, disabled effects, duplicates and effects that need time', () => {
  const t = track(slot('hush'), slot('eq'), slot('eq', {}, {key: 'eq2'}), slot('space'), slot('glue', {}, {on: false}));
  assert.deepEqual(monitorPlan(t).slots.map(s => s.key), ['eq', 'eq2']); assert.deepEqual(monitorPlan(t).skipped, ['hush', 'space']);
  assert.deepEqual(monitorPlan({...t, bypassAll: true}).slots, []);
  assert.deepEqual(fullPlan(monitorPlan(t)).slots.map(s => s.id), ['eq', 'eq', 'glue', 'push']); assert.deepEqual(coresFor(fullPlan(monitorPlan(t))), ['eq', 'glue']);
});

test('voice and backing in phase never exceed the ceiling; with monitoring off the backing is untouched', async () => {
  const hot = new Float32Array(4096).fill(.95), m = await opened(monitorPlan(track()));
  const [L] = play(m, hot, [hot, hot]); assert.ok(peak(L) <= 10 ** (-.3 / 20) + 1e-6, `${peak(L)}`);
  const off = await opened(monitorPlan(ALL()), 0), loud = Float32Array.from({length: 4096}, (_, i) => 1.3 * Math.sin(i / 9)), [l, r] = play(off, hot, [loud, hot]);
  assert.deepEqual(l, loud); assert.deepEqual(r, hot);
});

test('the instant limiter has no overshoot and recovers', () => {
  const c = new Clamp(RATE, {ceiling: -6, release: 50}), x = new Float32Array(48000).fill(.1); x[100] = 5; x[101] = -5;
  c.run([x]); assert.ok(peak(x) <= 10 ** (-6 / 20) + 1e-6); assert.ok(x[102] < .02); assert.ok(Math.abs(x[47999] - .1) < 1e-4);
});

test('bad numbers stop the monitor instead of reaching the headphones', async () => {
  const m = Object.assign(new Monitor(RATE), {want: 1, mix: 1}); assert.throws(() => m.process([new Float32Array(128).fill(NaN)], null, new Float32Array(128), new Float32Array(128)));
});

// ===== The worklet =====
async function worklet() {
  let Kind; const saved = {}; for (const k of ['sampleRate', 'currentFrame', 'AudioWorkletProcessor', 'registerProcessor']) saved[k] = globalThis[k];
  Object.assign(globalThis, {sampleRate: RATE, currentFrame: 0, AudioWorkletProcessor: class { constructor() { this.sent = []; this.port = {postMessage: m => this.sent.push(m)}; } }, registerProcessor: (_, k) => { Kind = k; }});
  await import(`../src/audio/monitor.worklet.mjs?${Math.random()}`);
  const p = new Kind(), send = m => p.port.onmessage({data: m});
  const wait = async type => { for (let i = 0; i < 200; ++i) { const m = p.sent.find(x => x.type === type); if (m) return m; await new Promise(r => setTimeout(r, 5)); } throw new Error(`no ${type}`); };
  const block = (mic, back) => { const L = new Float32Array(128), R = new Float32Array(128); p.process([mic ? [mic] : [], back ? [back, back] : []], [[L, R]]); globalThis.currentFrame += 128; return L; };
  return {p, send, wait, block, done: () => Object.assign(globalThis, saved)};
}
const ONE = new Float32Array(128).fill(.25), BACK = new Float32Array(128).fill(.5);

test('worklet: silent until opened, and a late start cannot reopen after it was turned off', async () => {
  const w = await worklet();
  try {
    assert.deepEqual(w.block(ONE, BACK), BACK);
    w.send({type: 'open', serial: 1, level: 1, ...monitorPlan(ALL()), modules}); w.send({type: 'off'});
    await new Promise(r => setTimeout(r, 150));
    for (let i = 0; i < 10; ++i) assert.deepEqual(w.block(ONE, BACK), BACK);
    assert.ok(!w.p.sent.some(m => m.type === 'monitor-ready'));
    w.send({type: 'open', serial: 5, level: 1, ...monitorPlan(track()), modules}); await w.wait('monitor-ready');
    for (let i = 0; i < 4; ++i) w.block(ONE, BACK);
    assert.ok(Math.abs(w.block(ONE, BACK)[0] - .75) < 1e-6);
    w.send({type: 'off'}); for (let i = 0; i < 4; ++i) w.block(ONE, BACK); assert.deepEqual(w.block(ONE, BACK), BACK);
  } finally { w.done(); }
});

test('worklet: a failing effect reports itself and leaves the backing playing', async () => {
  const w = await worklet();
  try {
    w.send({type: 'open', serial: 1, level: 1, ...monitorPlan(ALL()), modules: {...modules, glue: new Uint8Array(8)}}); await w.wait('monitor-failed');
    assert.deepEqual(w.block(ONE, BACK), BACK);
    w.send({type: 'open', serial: 9, level: 1, ...monitorPlan(track()), modules}); await w.wait('monitor-ready');
    assert.deepEqual(w.block(new Float32Array(128).fill(NaN), BACK), BACK); assert.equal(w.p.sent.filter(m => m.type === 'monitor-failed').length, 2);
  } finally { w.done(); }
});

// ===== The audible-delay test =====
test('pass marks: 5 ms passes, 5 to 10 ms is borderline, over 10 ms fails, and uncertainty counts against the result', () => {
  assert.deepEqual([0, GOOD_MS, GOOD_MS + .001, FAIR_MS, FAIR_MS + .001, NaN].map(x => verdict(x)), ['good', 'good', 'fair', 'fair', 'bad', 'bad']);
  assert.equal(verdict(4.99, .02), 'fair'); assert.equal(verdict(9.99, .02), 'bad');
});

// The same loop the in-app test uses: the tone enters where the microphone would, then leaves through a device delay.
async function loop(plan, delay, extra = 0) {
  const w = await worklet(), tone = probe(RATE), out = new Float32Array(tone.length + RATE);
  try {
    w.send({type: 'open', serial: 1, level: 1, measure: true, ...plan, modules}); await w.wait('monitor-ready');
    w.send({type: 'probe', id: 'late', serial: 0, data: tone}); assert.ok(!w.p.sent.some(m => m.type === 'probe-start'), 'a tone for an earlier measurement is ignored');
    w.send({type: 'probe', id: 'p', serial: 1, data: tone});
    for (let i = 0; i + 128 <= out.length; i += 128) out.set(w.block(null, BACK).slice(), i);
    assert.ok(w.p.sent.some(m => m.type === 'probe-end'));
  } finally { w.done(); }
  const heard = new Float32Array(out.length + delay + extra); for (let i = 0; i < tone.length; ++i) heard[i + delay + extra] = .3 * out[i];
  return assess(tone, [{first: 0, data: heard}], 0, RATE, {echo: .15});
}
test('with all three effects on, the measured delay equals the device delay and the pass mark is enforced', async () => {
  const full = fullPlan(monitorPlan(ALL())), bare = monitorPlan(track());
  for (const [delay, want] of [[200, 'good'], [400, 'fair'], [1440, 'bad']]) {
    const a = await loop(bare, delay), b = await loop(full, delay);
    assert.ok(a.ok && b.ok, `${a.why} ${b.why}`); assert.equal(a.frames, delay); assert.ok(Math.abs(b.frames - delay) <= 1, `${b.frames}`); assert.equal(verdict(b.ms, b.error), want);
  }
  assert.equal(verdict((await loop(full, 200)).ms), 'good'); assert.equal(verdict((await loop(full, 200, 264)).ms), 'fair', 'the 5.5 ms look-ahead limiter would be caught');
});

test('changing effects while monitoring: new settings apply without a gap, and the latest change wins', async () => {
  const plan = (...c) => monitorPlan(track(...c)), m = await opened(plan(slot('eq', LOUD_EQ), slot('push', {ceiling: -6}))), steps = m.steps;
  const mic = Float32Array.from({length: 48000}, (_, i) => .9 * Math.sin(i * .3)); play(m, mic);
  await m.update({...plan(slot('eq', LOUD_EQ), slot('push', {ceiling: -20})), modules});
  assert.equal(m.steps, steps, 'only values changed: nothing is rebuilt'); assert.ok(peak(play(m, mic)[0]) <= 10 ** (-20 / 20) + 1e-6);
  // Two quick changes: the slower first one must not overwrite the second.
  const one = m.update({...plan(slot('eq'), slot('glue'), slot('push')), modules}), two = m.update({...plan(), modules}); await Promise.all([one, two]);
  assert.equal(m.steps.length, 0); assert.ok(apart(play(m, mic)[0].subarray(4800), mic.subarray(4800)) < 1e-6, 'all effects removed: the voice is untouched');
  m.close();
});

test('adding or removing an effect while monitoring does not click', async () => {
  const mic = Float32Array.from({length: 9600}, (_, i) => .5 * Math.sin(i * .02)), step = x => x.reduce((d, v, i) => i ? Math.max(d, Math.abs(v - x[i - 1])) : 0, 0);
  const some = monitorPlan(track(slot('push', {drive: 12, ceiling: -12}))), m = await opened(monitorPlan(track())), heard = [];
  for (const plan of [monitorPlan(track()), some, monitorPlan(track()), {...some, gain: .5}]) { await m.update({...plan, modules}); heard.push(...play(m, mic.subarray(heard.length % 9600, heard.length % 9600 + 2304))[0]); }
  assert.ok(step(heard) < .02, `largest jump ${step(heard)}`); assert.equal(m.prev, null, 'the old chain is released');
  m.close();
});

test('the level meter shows what is really heard', async () => {
  const mic = Float32Array.from({length: 4800}, (_, i) => .5 * Math.sin(i * .3)), back = new Float32Array(4800).fill(.2), m = await opened(monitorPlan(track()));
  m.level = .5; play(m, mic, [back, back]); const r = m.read();
  assert.ok(Math.abs(r.mic - .5) < .01 && Math.abs(r.voice - .25) < .01 && Math.abs(r.L - .45) < .01 && r.L === r.R, JSON.stringify(r));
  assert.equal(m.read().voice, 0, 'reading clears it'); play(m, null, [back, back]); const q = m.read(); assert.equal(q.mic, 0); assert.equal(q.voice, 0); assert.ok(q.L > .19);
});

test('a measurement that did not really hear the tone never yields a number', () => {
  const p = probe(RATE), size = p.length + RATE;
  const heard = (...parts) => { const h = new Float32Array(size); for (const [gain, delay, from = 0, to = p.length] of parts) for (let i = from; i < to; ++i) h[i + delay] += gain * p[i]; return h; };
  const run = h => assess(p, [{first: 0, data: h}], 0, RATE, {echo: .15}), B = k => [24000 * k, 24000 * (k + 1)];
  assert.ok(run(heard([1, 96])).ok); assert.equal(run(heard([1, 96])).frames, 96);
  assert.equal(run(new Float32Array(size)).why, 'quiet'); assert.equal(run(heard([1e-9, 96])).why, 'quiet');
  assert.equal(run(heard([1, 96, ...B(0)])).why, 'quiet');
  assert.equal(run(heard([1, 96, 0, 72000], [1, 1440, 72000, p.length])).why, 'unsteady');
  assert.equal(run(heard([1, 96], [.2, 1440])).why, 'echo');
  assert.equal(run(heard([.5, 432], [.45, 552])).why, 'echo', 'two close paths are ambiguous');
  assert.equal(run(heard([3, 96])).why, 'clip');
  const noise = new Float32Array(size); let s = 7; for (let i = 0; i < size; ++i) { s = s * 16807 % 2147483647; noise[i] = s / 2147483647 - .5; } assert.equal(run(noise).why, 'quiet');
  const h = heard([1, 16576]), cut = [{first: 0, data: h.slice(0, 16384)}, {first: 32768, data: h.slice(32768)}]; assert.equal(assess(p, cut, 0, RATE).why, 'gap');
  // Everyday conditions still work: quiet, noisy, DC offset, inverted polarity.
  const q = heard([-.05, 480]); for (let i = 0; i < size; ++i) q[i] += .004 * noise[i] + .01; const r = run(q); assert.ok(r.ok, r.why); assert.equal(r.frames, 480);
});

test('finds how late one microphone connection is against another', () => {
  let s = 7; const noise = Float32Array.from({length: 20000}, () => (s = s * 16807 % 2147483647) / 2147483647 - .5);
  const at = k => noise.slice(8000 - k, 17600 - k);
  for (const k of [0, 96, 480, 2880, 6000]) assert.equal(lagOf(at(k), at(0)), k);
  assert.equal(lagOf(at(0), at(480)), 0, 'the newer one being later is not a reason to switch');
  assert.equal(lagOf(new Float32Array(9600), new Float32Array(9600)), 0, 'silence says nothing');
});
