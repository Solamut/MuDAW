// SPDX-License-Identifier: AGPL-3.0-only
// Automation and the shared reverb. Run from studio/: node --test web-studio/tests/automation.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {voice} from '../../web/signal.mjs';
import {modules, nodeRenderer, sink} from './helpers.mjs';
import {Mixer, openReverb} from '../src/core/mix.mjs';
import {Engine} from '../src/core/engine.mjs';
import {exportStems, REVERB} from '../src/core/stems.mjs';
import {MIX, freshReverb, height, level, mixOf, reverbUsed, valueAt} from '../src/core/automation.mjs';
import {check, emptyProject, stamp, track} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';

const RATE = 48000, max = (a, b) => a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0);
const song = () => {
  const p = emptyProject('t'), [back, lead] = p.tracks;
  for (const [id, t, ch] of [['b', back, 2], ['v', lead, 1]]) { E.addSource(p, id, {name: id, channels: ch, frames: 2 * RATE}); E.addClip(p, t.id, id, 0); }
  return p;
};
const sources = {b: voice(RATE, 2, 2), v: voice(RATE, 1, 2)};
async function engineFor(p) {
  const e = new Engine({rate: RATE, renderer: nodeRenderer(), sink: sink(), core: async id => modules[id]});
  for (const [id, a] of Object.entries(sources)) e.addSource(id, a);
  await e.sync(p);
  return e;
}

test('values between points follow the drawn height, and hold outside the curve', () => {
  const pts = [[1000, -20], [3000, 0]], q = MIX.vol;
  assert.equal(valueAt(pts, q, 0), -20); assert.equal(valueAt(pts, q, 9999), 0);
  const mid = valueAt(pts, q, 2000);
  assert.ok(Math.abs(height(q, mid) - (height(q, -20) + height(q, 0)) / 2) < 1e-9);
  for (const v of [-60, -12, 0, 12]) assert.ok(Math.abs(level(q, height(q, v)) - v) < 1e-9);
});

test('editing a curve: sorted, clamped, removable, and capped in size', () => {
  const p = song(), id = p.tracks[1].id, t = () => track(p, id);
  E.setAuto(p, id, 'vol', [[500, 99], [100, -3]]);
  assert.deepEqual(t().auto.vol, [[100, -3], [500, 12]]);
  assert.equal(E.setAuto(p, id, 'vol', Array.from({length: 1001}, (_, i) => [i, 0])), false);
  E.setAuto(p, id, 'vol', [], -6);
  assert.equal(t().auto, undefined); assert.equal(t().vol, -6);
  E.addTool(p, id, 'eq');
  assert.equal(E.autoOf(t(), 'eq/nonsense'), null);
  E.setAuto(p, id, 'eq/output', [[0, 0], [RATE, -12]]);
  E.copyTool(p, id, 'eq'); t().chain[1].auto.output[0][1] = 5;
  assert.equal(t().chain[0].auto.output[0][1], 0, 'a copied effect owns its curve');
  E.resetTool(p, id, 'eq'); assert.equal(t().chain[0].auto, undefined);
});

test('input gain compensation and timing nudges carry the curve along', () => {
  const p = song(), id = p.tracks[1].id;
  E.setAuto(p, id, 'vol', [[0, -60], [4800, -20], [9600, -10]]);
  E.shiftVol(p, id, 6);
  assert.deepEqual(track(p, id).auto.vol.map(x => x[1]), [-60, -14, -4]);
  E.nudgeTrack(p, id, 480); assert.deepEqual(track(p, id).auto.vol.map(x => x[0]), [480, 5280, 10080]);
  E.nudgeTrack(p, id, -960); const v = track(p, id).auto.vol;
  assert.deepEqual(v.map(x => x[0]), [0, 4320, 9120]); assert.ok(v[0][1] > -60 && v[0][1] < -14, 'the cut curve starts at the value it had there');
});

test('projects that use neither feature keep their old format; new ones are v5 and validated', () => {
  const p = song(); stamp(p); assert.ok(p.version < 5); check(p);
  const id = p.tracks[1].id;
  E.setSend(p, id, -12); stamp(p); assert.equal(p.version, 5); check(p);
  E.setSend(p, id, -60); stamp(p); assert.ok(p.version < 5 && !p.reverb, 'turning an untouched send off returns to the old format');
  E.setAuto(p, id, 'pan', [[0, -1], [10, 1]]); stamp(p); check(p);
  for (const bad of [[[5, 0], [5, 0]], [[0, 2]], [[-1, 0]], [[0, NaN]], []]) { const q = structuredClone(p); q.tracks[1].auto.pan = bad; assert.throws(() => check(q)); }
  const q = structuredClone(p); q.tracks[1].auto = {mute: [[0, 0]]}; assert.throws(() => check(q));
});

test('trim is added on top of a volume curve', () => {
  const run = trim => { const m = new Mixer(RATE), L = new Float32Array(256), R = new Float32Array(256); m.setAudio('a', [new Float32Array(256).fill(.5)]); m.setParams([{id: 'a', vol: 0, pan: -1, auto: {vol: [[0, -20]]}, trim, mute: false, solo: false}], false); m.process(L, R, 0, 256); return L[100]; };
  assert.ok(Math.abs(run(0) - .05) < 1e-6); assert.ok(Math.abs(run(6) - .05 * 10 ** .3) < 1e-6);
});

test('mixing with automation and sends does not depend on block size', async () => {
  const p = song(), id = p.tracks[1].id;
  E.setAuto(p, id, 'vol', [[0, -30], [RATE, 3]]); E.setAuto(p, id, 'pan', [[100, -1], [RATE, 1]]); E.setAuto(p, id, 'send', [[0, -60], [RATE, 0]]);
  const run = async size => {
    const m = new Mixer(RATE), n = 65536, L = new Float32Array(n), R = new Float32Array(n);
    m.setAudio(id, sources.v); m.setBus(await openReverb(modules.space, RATE, p.reverb)); m.setParams([{id, ...mixOf(track(p, id)), mute: false, solo: false}], false, p.reverb);
    for (let i = 0; i < n; i += size) { const k = Math.min(size, n - i); m.process(L.subarray(i, i + k), R.subarray(i, i + k), i, k); }
    return [L, R];
  };
  const a = await run(128), b = await run(65536), c = await run(777);
  assert.equal(max(a[0], b[0]), 0); assert.equal(max(a[1], c[1]), 0);
});

test('post-fader stems plus the reverb return add up to the mix before limiting', async () => {
  const p = song(), id = p.tracks[1].id; p.limiter = false;
  E.addTool(p, id, 'eq'); E.setAuto(p, id, 'eq/output', [[0, 0], [RATE, -12]]);
  E.setAuto(p, id, 'vol', [[0, -12], [RATE, 0]]); E.setSend(p, id, -6); E.setSend(p, p.tracks[0].id, -18);
  const e = await engineFor(p), mix = await e.exportMix(p), sum = [0, 1].map(() => new Float32Array(mix.frames)), names = [];
  const r = await exportStems(e, p, {tap: 'post-fader', onStem: x => names.push(x.track?.id ?? REVERB), onChunk: (ch, at) => ch.forEach((x, c) => x.forEach((v, i) => { sum[c][at + i] += v; }))});
  assert.equal(r.frames, mix.frames); assert.deepEqual(names, [...p.tracks.filter(t => t.clips.length).map(t => t.id), REVERB]);
  assert.ok(max(sum[0], mix.L) < 1e-6 && max(sum[1], mix.R) < 1e-6);
  assert.ok(mix.L.slice(2 * RATE + 4800).some(x => Math.abs(x) > 1e-4), 'the tail outlasts the song');
});

test('a muted or soloed-out track does not keep the reverb running', () => {
  const p = song(), id = p.tracks[1].id; E.setSend(p, id, 0);
  assert.ok(reverbUsed(p));
  track(p, id).mute = true; assert.equal(reverbUsed(p), null);
  track(p, id).mute = false; p.tracks[0].solo = true; assert.equal(reverbUsed(p), null);
  p.tracks[0].solo = false; p.reverb.on = false; assert.equal(reverbUsed(p), null);
});

test('choosing a space keeps level and power; changing a value makes it custom', () => {
  const p = song(); p.reverb = {...freshReverb(), on: false, vol: -4};
  E.setRoom(p, 'pool'); assert.deepEqual([p.reverb.room, p.reverb.on, p.reverb.vol], ['pool', false, -4]);
  E.setReverb(p, {decay: 5}); assert.deepEqual([p.reverb.room, p.reverb.values.decay], [null, 5]);
});
