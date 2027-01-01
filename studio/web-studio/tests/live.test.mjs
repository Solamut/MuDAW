// SPDX-License-Identifier: AGPL-3.0-only
// The live monitor chain must sound like the offline render used for export.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LiveChain, liveStage} from '../src/core/live.mjs';
import {TrackRenderer} from '../src/core/render.mjs';
import {defaults, PRESETS} from '../src/core/tools.mjs';
import {voice} from '../../web/signal.mjs';

const R = 48000, dir = new URL(`../../${process.env.WASM ?? 'build-web'}/`, import.meta.url);
const modules = Object.fromEntries(['click', 'ride', 'eq', 'ess', 'glue', 'space', 'push'].map(id => [id, new WebAssembly.Module(readFileSync(new URL(`${id}-simd.wasm`, dir)))]));
const chain = PRESETS.cloud.on.map(id => ({id, on: true, set: {...defaults(id), ...PRESETS.cloud.set[id]}}));
const render = async slots => new TrackRenderer(modules).run({rate: R, audio: voice(R, 2, 12), slots: slots.map(({id, set}) => ({id, set})), input: 'x', gain: 2}, () => false);
const feed = () => ({data: voice(R, 2, 12).map(x => x.map(v => v * 2)), shift: 0, gain: 2});
function run(live, from, blocks, base = null) {
  const out = [new Float32Array(blocks * 128), new Float32Array(blocks * 128)]; let live0 = -1;
  for (let i = 0; i < blocks; ++i) {
    const o = [0, 1].map(c => base ? base[c].slice(from + i * 128, from + (i + 1) * 128) : new Float32Array(128));
    if (live.process(o, from + i * 128, 128) && live0 < 0) live0 = i;
    out[0].set(o[0], i * 128); out[1].set(o[1], i * 128);
  }
  return {out, live0};
}
const worst = (a, b, at) => { let m = 0; for (let i = at; i < a.length; ++i) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

test('live stage starts after the last enabled heavy tool', () => {
  assert.equal(liveStage([{id: 'hush', on: true}, {id: 'click', on: true}, {id: 'room', on: false}, {id: 'eq', on: true}]), 1);
  assert.equal(liveStage([{id: 'eq', on: true}]), 0);
  assert.equal(liveStage([{id: 'eq', on: true}, {id: 'magnet', on: true}]), 2);
});

test('played from the start, the live chain matches the export render', async () => {
  const live = new LiveChain(R); await live.open({slots: chain, modules, channels: 2}); live.setFeed(feed());
  const {audio} = await render(chain), {out, live0} = run(live, 0, 1500, audio);
  assert.ok(live0 * 128 / R < 1.2, `caught up after ${live0} blocks`);
  for (const c of [0, 1]) assert.ok(worst(out[c], audio[c].subarray(0, out[c].length), 0) < 2e-3, String(worst(out[c], audio[c], 0)));
});

test('after a seek it catches up without a gap and converges on the render', async () => {
  const live = new LiveChain(R); await live.open({slots: chain, modules, channels: 2}); live.setFeed(feed());
  const {audio} = await render(chain), from = 5 * R + 77, {out, live0} = run(live, from, 1200, audio);
  assert.ok(live0 > 0 && live0 * 128 / R < 1.2, `caught up after ${live0} blocks`);
  assert.ok(worst(out[0], audio[0].subarray(from, from + out[0].length), R) < .02, String(worst(out[0], audio[0].subarray(from, from + out[0].length), R)));
});

test('switching a tool off keeps the timing and nulls against the input', async () => {
  const live = new LiveChain(R); await live.open({slots: chain.map(s => ({...s, on: false})), modules, channels: 2}); live.setFeed(feed());
  const dry = voice(R, 2, 12), {out} = run(live, R, 600, dry.map(x => x));
  assert.equal(worst(out[0], dry[0].subarray(R, R + out[0].length), 0), 0);
});

test('parameter changes are heard immediately and do not click', async () => {
  const tone = Float32Array.from({length: 6 * R}, (_, i) => .1 * Math.sin(2 * Math.PI * 300 * i / R)), live = new LiveChain(R);
  await live.open({slots: [{id: 'eq', on: true, set: defaults('eq')}], modules, channels: 1}); live.setFeed({data: [tone], shift: 0, gain: 1});
  run(live, 0, 200);
  live.set('eq', {on3: 1, freq3: 300, gain3: 12});
  const {out} = run(live, 200 * 128, 200), jump = out[0].reduce((m, v, i, a) => i ? Math.max(m, Math.abs(v - a[i - 1])) : 0, 0);
  assert.ok(Math.max(...out[0].subarray(4800)) > .35, 'gain audible within 100 ms');
  assert.ok(jump < .4 * 2 * Math.PI * 300 / R * 1.2, `largest step ${jump}`);
});

test('the mixer plays the render until the live chain has caught up, and export never uses it', async () => {
  const {Mixer} = await import('../src/core/mix.mjs'), live = new LiveChain(R);
  await live.open({slots: [{id: 'eq', on: true, set: {...defaults('eq'), output: 6}}], modules, channels: 1});
  const x = voice(R, 1, 6), m = new Mixer(R), ex = new Mixer(R), p = [{id: 'v', vol: 0, pan: 0}];
  for (const k of [m, ex]) { k.setAudio('v', x); k.setParams(p, false); }
  live.setFeed({data: x, shift: 0, gain: 1}); m.setLive('v', live);
  const L = new Float32Array(128), Q = new Float32Array(128), a = new Float32Array(128), b = new Float32Array(128); let first, last;
  for (let i = 0; i < 900; ++i) { m.process(L, Q, i * 128, 128); ex.process(a, b, i * 128, 128); const e = v => Math.sqrt(v.reduce((s, q) => s + q * q, 0)); if (i < 40) first = Math.max(first ?? 0, worst(L, a, 0)); if (i > 850 && e(a) > .01) last = e(L) / e(a); }
  assert.equal(first, 0); assert.ok(Math.abs(last - 10 ** (6 / 20)) < .02, String(last));
});

test('the spectrum reads a full-scale sine as 0 dB at the right frequency', async () => {
  const {Spectrum} = await import('../src/core/spectrum.mjs'), s = new Spectrum(2048), f = 1500;
  s.feed(Float32Array.from({length: 2048}, (_, i) => Math.sin(2 * Math.PI * f * i / R)));
  assert.ok(Math.abs(s.at(f - 30, f + 30, R)) < .5, String(s.at(f - 30, f + 30, R)));
  assert.ok(s.at(5000, 6000, R) < -80);
});

test('muting a clip silences the live chain at once', async () => {
  const {Mixer} = await import('../src/core/mix.mjs'), m = new Mixer(R), live = new LiveChain(R), data = voice(R, 2, 12);
  await live.open({slots: chain, modules, channels: 2}); live.setFeed(feed());
  m.setAudio('a', data); m.setParams([{id: 'a', vol: 0, pan: 0}]); m.setLive('a', live);
  const L = new Float32Array(128), Q = new Float32Array(128); let before = 0, after = 0, pos = R * 2;
  for (let i = 0; i < 1500; ++i, pos += 128) { m.process(L, Q, pos, 128); before = Math.max(before, ...L); }
  assert.ok(m.tracks.get('a').fresh && before > .01);
  m.setParams([{id: 'a', vol: 0, pan: 0, gates: [[0, R * 12]]}]);
  for (let i = 0; i < 200; ++i, pos += 128) { m.process(L, Q, pos, 128); after = Math.max(after, ...L.map(Math.abs)); }
  assert.equal(after, 0); live.close();
});

test('a fixed input gain makes the ceiling a true dBFS value', async () => {
  const loud = voice(R, 2, 6), top = loud[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0); for (const x of loud) for (let i = 0; i < x.length; ++i) x[i] *= .98 / top;
  const slots = [{id: 'push', set: {...defaults('push'), drive: 12, ceiling: -6}}];
  const out = await new TrackRenderer(modules).run({rate: R, audio: loud, slots, input: 'x', gain: .5, fixed: true}, () => false);
  const peak = 20 * Math.log10(out.audio.reduce((m, x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0));
  assert.ok(peak <= -5.9 && peak > -8, `peak ${peak}`);
});
