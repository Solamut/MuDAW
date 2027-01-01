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

// Plays through a loop the way the audio worklet does: blocks are split at the loop end.
function playLoop(play, loop, from, total) {
  const L = new Float32Array(total), Q = new Float32Array(total); let pos = from;
  for (let i = 0; i < total;) { if (pos >= loop[1]) pos = loop[0]; const n = Math.min(128 - i % 128, total - i, loop[1] - pos); play(L.subarray(i, i + n), Q.subarray(i, i + n), pos, n); pos += n; i += n; }
  return [L, Q];
}

test('a loop never falls back to the old render, even when it is shorter than the warm-up', async () => {
  const {Mixer} = await import('../src/core/mix.mjs');
  for (const loop of [[2 * R + 33, 4 * R + 7], [3 * R, 3 * R + 9601]]) {
    const live = new LiveChain(R), m = new Mixer(R); let warm = false, lost = 0;
    await live.open({slots: chain, modules, channels: 2}); live.setFeed(feed());
    m.setAudio('v', voice(R, 2, 12)); m.setParams([{id: 'v', vol: 0, pan: 0}], false); m.setLive('v', live); m.setLoop(loop);
    playLoop((l, r, pos, n) => { m.process(l, r, pos, n); const f = m.tracks.get('v').fresh; if (f) warm = true; else if (warm) ++lost; }, loop, loop[0], 10 * R);
    assert.ok(warm, 'caught up inside the loop'); assert.equal(lost, 0); live.close();
  }
});

test('replacing the live chain keeps the old one sounding until the new one is ready', async () => {
  const {Mixer} = await import('../src/core/mix.mjs'), x = voice(R, 1, 8), m = new Mixer(R), eq = async gain => { const c = new LiveChain(R); await c.open({slots: [{id: 'eq', on: true, set: {...defaults('eq'), output: gain}}], modules, channels: 1}); c.setFeed({data: x, shift: 0, gain: 1}); return c; };
  // The stale render is silent, so any fallback to it would be audible as a hole.
  m.setAudio('v', [new Float32Array(8 * R)]); m.setParams([{id: 'v', vol: 0, pan: 0}], false);
  const a = await eq(0), L = new Float32Array(128), Q = new Float32Array(128); m.setLive('v', a); let pos = R; for (; !m.tracks.get('v').fresh || a.mix < 1; pos += 128) m.process(L, Q, pos, 128);
  const b = await eq(-6); m.setLive('v', b, null, a); let holes = 0, waited = 0;
  for (let i = 0; i < 700; ++i, pos += 128) { m.process(L, Q, pos, 128); if (b.mix < 1) ++waited; const want = Math.hypot(...x[0].subarray(pos, pos + 128)) * Math.SQRT1_2; if (want > .01 && Math.hypot(...L) < want * .45) ++holes; }
  assert.ok(waited > 20 && b.mix === 1); assert.equal(holes, 0); a.close(); b.close();
});

test('looped live input stays aligned and the join does not click', async () => {
  const {Mixer, JOINT} = await import('../src/core/mix.mjs'), f = 220.5, tone = Float32Array.from({length: 8 * R}, (_, i) => .3 * Math.sin(2 * Math.PI * f * i / R)), loop = [R + 11, 2 * R + 50];
  const expect = k => tone[k] * (k < loop[1] - JOINT ? 1 : 1 - (k - loop[1] + JOINT + .5) / JOINT) + (k < loop[1] - JOINT ? 0 : tone[k - loop[1] + loop[0]] * (k - loop[1] + JOINT + .5) / JOINT);
  for (const useLive of [false, true]) {
    const m = new Mixer(R), live = new LiveChain(R), total = 5 * R; m.setAudio('v', [tone, tone]); m.setParams([{id: 'v', vol: 0, pan: 0}], false);
    // Bypassed effects with latency: the output must equal the input exactly.
    if (useLive) { await live.open({slots: ['glue', 'ess', 'push'].map(id => ({id, on: false, set: defaults(id)})), modules, channels: 2}); live.setFeed({data: [tone, tone], shift: 0, gain: 1}); m.setLive('v', live); }
    m.setLoop(loop);
    const [L] = playLoop((l, r, pos, n) => m.process(l, r, pos, n), loop, loop[0], total), len = loop[1] - loop[0]; let off = 0, step = 0;
    for (let i = 2 * R; i < total; ++i) { off = Math.max(off, Math.abs(L[i] - expect(loop[0] + i % len))); step = Math.max(step, Math.abs(L[i] - L[i - 1])); }
    assert.ok(off < 1e-5, `worst error ${off} live ${useLive}`);
    assert.ok(step < .3 * 2 * Math.PI * f / R + .6 / JOINT + 1e-3, `largest step ${step}`);
    if (useLive) { assert.ok(m.tracks.get('v').fresh && live.latency > 0); live.close(); }
  }
});

test('turning the loop off or moving it realigns the live chain', async () => {
  const tone = Float32Array.from({length: 12 * R}, (_, i) => Math.sin(i * .01) * .2), live = new LiveChain(R);
  await live.open({slots: [{id: 'push', on: false, set: defaults('push')}], modules, channels: 1}); live.setFeed({data: [tone], shift: 0, gain: 1});
  const o = () => [new Float32Array(128), new Float32Array(128)], loop = [0, 4 * R]; let pos = 2 * R, out;
  for (let i = 0; i < 600; ++i, pos += 128) live.process(o(), pos, 128, null, loop);
  pos = live.next; // now within the last stretch before the loop end
  while (pos + 128 <= loop[1]) { live.process(o(), pos, 128, null, loop); pos += 128; }
  for (let i = 0; i < 1200; ++i, pos += 128) { out = o(); live.process(out, pos, 128, null, null); }
  assert.ok(worst(out[0], tone.subarray(pos - 128, pos), 0) < 1e-6); live.close();
});

test('two effects of one kind are separate live and in the render', async () => {
  const x = voice(R, 1, 4), eq = (gain, key) => ({id: 'eq', key, on: true, set: {...defaults('eq'), output: gain}}), slots = [eq(6), eq(-2, 'eq-2')];
  const r = await new TrackRenderer(modules).run({rate: R, audio: [x[0].slice()], slots: slots.map(({id, key, set}) => ({id, ...(key ? {key} : {}), set})), input: 'd', gain: 1, fixed: true}, () => false);
  const rms = v => Math.sqrt(v.reduce((s, q) => s + q * q, 0) / v.length);
  assert.ok(Math.abs(20 * Math.log10(rms(r.audio[0]) / rms(x[0])) - 4) < .05);
  assert.deepEqual(Object.keys(r.meters), ['eq', 'eq-2']);
  const live = new LiveChain(R); await live.open({slots, modules, channels: 1}); live.setFeed({data: x, shift: 0, gain: 1});
  live.set('eq-2', {output: -6}); const {out} = run(live, 0, 1400);
  assert.ok(Math.abs(20 * Math.log10(rms(out[0].subarray(2 * R, 3 * R)) / rms(x[0].subarray(2 * R, 3 * R)))) < .1, 'only the second one changed'); live.close();
});

test('the worklet lets a fresh preview through while a slow effect is still being prepared', async () => {
  let Processor; const saved = {}; for (const k of ['sampleRate', 'currentFrame', 'AudioWorkletProcessor', 'registerProcessor']) saved[k] = globalThis[k];
  Object.assign(globalThis, {sampleRate: R, currentFrame: 0, AudioWorkletProcessor: class { constructor() { this.port = {postMessage: m => this.sent.push(m)}; this.sent = []; } }, registerProcessor: (n, c) => { Processor = c; }});
  try {
    await import(`../src/audio/mixer.worklet.mjs?${Math.random()}`); const p = new Processor(), flat = v => [new Float32Array(20 * R).fill(v)], eq = modules.eq;
    const level = blocks => { let v = 0; for (let i = 0; i < blocks; ++i) { const o = [[new Float32Array(128), new Float32Array(128)]]; p.process([], o); globalThis.currentFrame += 128; v = o[0][0][64]; } return v / Math.SQRT1_2; };
    const open = async (serial, feedKey) => { p.handle({type: 'live-open', serial, id: 'v', channels: 1, catchUp: 4, tap: null, feedKey, modules: {eq}, slots: [{id: 'eq', on: false, set: defaults('eq')}]}); while (!p.sent.some(m => m.type === 'live-ready' && m.serial === serial)) await new Promise(r => setTimeout(r, 5)); };
    p.handle({type: 'audio', id: 'v', key: '1', data: flat(.1)}); p.handle({type: 'params', tracks: [{id: 'v', vol: 0, pan: 0}], limiter: false}); p.handle({type: 'play', start: 0, id: 'play'});
    await open(1, 'a'); p.handle({type: 'live-feed', id: 'v', key: 'a', feed: {data: flat(.2), shift: 0, gain: 1}}); assert.ok(Math.abs(level(1000) - .2) < 1e-4);
    // A reopened chain that still waits for its input: the old one sounds until something newer arrives.
    await open(2, 'b'); assert.ok(Math.abs(level(50) - .2) < 1e-4);
    p.handle({type: 'audio', id: 'v', key: '2', data: flat(.05)}); assert.ok(Math.abs(level(50) - .05) < 1e-4, 'the finished render replaces the old chain'); assert.equal(p.old, null);
    p.handle({type: 'live-feed', id: 'v', key: 'b', feed: {data: flat(.3), shift: 0, gain: 1}}); assert.ok(Math.abs(level(1000) - .3) < 1e-4);
    // Same chain, outdated input.
    p.handle({type: 'live-stale', id: 'v'}); assert.ok(Math.abs(level(50) - .3) < 1e-4);
    p.handle({type: 'patch', id: 'v', patch: {at: p.pos, data: [new Float32Array(R).fill(.4)]}}); assert.ok(Math.abs(level(20) - .4) < 1e-4, 'the preview is heard');
    // A chain that is still warming up is not kept beside its replacement.
    await open(3, 'b'); p.handle({type: 'live-feed', id: 'v', key: 'b', feed: {data: flat(.3), shift: 0, gain: 1}}); level(3); await open(4, 'b'); assert.equal(p.old, null);
    p.handle({type: 'live-close'});
  } finally { Object.assign(globalThis, saved); }
});

test('input changed while the effects are still loading is sent again', async () => {
  const {createLive} = await import('../src/core/live-control.mjs'), {emptyProject, slot} = await import('../src/core/project.mjs');
  const p = emptyProject(), t = p.tracks[1], sent = []; let loaded; const gate = new Promise(r => { loaded = r; });
  p.sources.s = {name: 's', frames: R, channels: 1}; t.clips = [{id: 'c', source: 's', at: 0, offset: 0, length: R, name: ''}]; t.chain = [slot('eq')]; t.input = 0;
  const live = createLive({rate: R, project: () => p, wanted: () => t.id, platform: {audio: {toMixer: m => sent.push(m)}, renderer: {core: async () => { await gate; return modules.eq; }}},
    engine: {inputGain: () => 1, result: () => ({frames: R, tools: [{id: 'eq', ms: 5}]}), sources: new Map([['s', [new Float32Array(R).fill(.5)]]])}});
  live.update(); t.clips[0].gain = 6; live.update(); loaded(); await new Promise(r => setTimeout(r, 10));
  // The worklet reuses the input of the chain it replaces, which is the old one here.
  live.handle({type: 'live-ready', serial: sent.find(m => m.type === 'live-open').serial, needFeed: false});
  const feed = sent.filter(m => m.type === 'live-feed').at(-1); assert.ok(feed, 'the new input is sent'); assert.ok(Math.abs(feed.feed.data[0][R / 2] - .5 * 10 ** (6 / 20)) < 1e-3); assert.ok(live.active(t.id));
});
