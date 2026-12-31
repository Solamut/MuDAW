// SPDX-License-Identifier: AGPL-3.0-only
// Checkpoints and previews. The final result must always equal a full render, sample for sample.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {voice} from '../../web/signal.mjs';
import {defaults} from '../src/core/tools.mjs';
import {modules, nodeRenderer, sink, same} from './helpers.mjs';
import {renderChain, TrackRenderer} from '../src/core/render.mjs';
import {Engine, activeSlots} from '../src/core/engine.mjs';
import {emptyProject, presetChain, track} from '../src/core/project.mjs';
import {addSource, addClip} from '../src/core/edit.mjs';
import {assemble} from '../src/core/timeline.mjs';

const R = 48000;
const chain = () => ['click', 'room', 'magnet', 'ride', 'eq', 'ess', 'glue', 'space', 'push'].map(id => ({id, set: defaults(id)}));
const fresh = async (x, slots) => (await renderChain({modules, rate: R, audio: x.map(v => v.slice()), slots})).audio;
const eq = (a, b, what) => { assert.equal(a.length, b.length, what); for (let c = 0; c < a.length; ++c) assert.equal(same(a[c], b[c]), '', what); };

test('checkpoints: changing a later tool re-renders only from there and equals a full render (same, later and earlier tool)', async () => {
  const x = voice(R, 1, 8), tr = new TrackRenderer(modules), input = 'dry-1';
  let slots = chain(), serial = 0;
  const run = async keepAt => tr.render({serial: ++serial, rate: R, audio: x.map(v => v.slice()), slots, input, keepAt});
  let r = await run(-1);
  eq(r.audio, await fresh(x, slots), 'first render');
  // First full render, storing the state before glue.
  slots = slots.map((s, i) => i === 6 ? {...s, set: {...s.set, amount: 80}} : s);
  r = await run(6);
  assert.equal(r.start, 0); assert.equal(r.kept, 6);
  eq(r.audio, await fresh(x, slots), 'checkpoint render');
  // Change glue again and resume from the checkpoint.
  slots = slots.map((s, i) => i === 6 ? {...s, set: {...s.set, amount: 20, ratio: 5}} : s);
  r = await run(6);
  assert.equal(r.start, 6, 'the first six tools were not re-rendered');
  eq(r.audio, await fresh(x, slots), 'resumed render');
  for (const id of ['click', 'room', 'magnet']) assert.ok(r.meters[id].data.some(v => v > -100), `${id} meters are reused from the checkpoint`);
  // Change the later push: the checkpoint is still valid and moves to before push.
  slots = slots.map((s, i) => i === 8 ? {...s, set: {...s.set, drive: 6}} : s);
  r = await run(8);
  assert.equal(r.start, 6); assert.equal(r.kept, 8);
  eq(r.audio, await fresh(x, slots), 'later tool');
  // Change the earlier ride: full render.
  slots = slots.map((s, i) => i === 3 ? {...s, set: {...s.set, range: 12}} : s);
  r = await run(3);
  assert.equal(r.start, 0);
  eq(r.audio, await fresh(x, slots), 'earlier tool');
  // A moved clip invalidates the checkpoint.
  const y = voice(R, 1, 8).map(v => v.map(s => s * .5));
  r = await tr.render({serial: ++serial, rate: R, audio: y.map(v => v.slice()), slots, input: 'dry-2', keepAt: 3});
  assert.equal(r.start, 0);
  eq(r.audio, await fresh(y, slots), 'new dry audio');
});

// Preview similarity: waveform match (dB, higher is closer) and 20 ms level envelope error (dB).
function likeness(patch, want) {
  let err = 0, sig = 0, env = 0, n = 0;
  const p = patch.data[0], w = want[0].subarray(patch.at, patch.at + p.length), hop = 960;
  for (let i = 0; i < p.length; ++i) { const d = p[i] - w[i]; err += d * d; sig += w[i] * w[i]; }
  for (let i = 0; i + hop <= p.length; i += hop) {
    let a = 0, b = 0;
    for (let j = i; j < i + hop; ++j) { a += p[j] * p[j]; b += w[j] * w[j]; }
    if (b > 1e-6 * hop) { env += Math.abs(10 * Math.log10((a + 1e-12) / (b + 1e-12))); ++n; }
  }
  return {snr: 10 * Math.log10(sig / Math.max(err, 1e-30)), envDb: env / n};
}

test('preview: a section near the playhead arrives well before the full render, which equals a render from scratch; a second change to the same tool previews almost exactly', async () => {
  const x = voice(R, 1, 40), tr = new TrackRenderer(modules);
  let slots = chain(), serial = 0;
  await tr.render({serial: ++serial, rate: R, audio: x.map(v => v.slice()), slots, input: 'd', keepAt: -1});
  for (const [round, amount] of [[1, 85], [2, 25]]) {
    slots = slots.map((s, i) => i === 6 ? {...s, set: {...s.set, amount}} : s);
    let patch = null, patchAt = 0;
    const t0 = performance.now();
    const r = await tr.render({serial: ++serial, rate: R, audio: x.map(v => v.slice()), slots, input: 'd', keepAt: 6, preview: {t0: 20 * R, t1: 26 * R},
      onPreview: p => { patch = p; patchAt = performance.now() - t0; }});
    const total = performance.now() - t0, want = await fresh(x, slots);
    eq(r.audio, want, `final result ${round}`);
    assert.ok(patch && patch.at === 20 * R && patch.data[0].length === 6 * R);
    assert.ok(patchAt < total / 3, `preview ${patchAt.toFixed(0)} ms, full ${total.toFixed(0)} ms`);
    const k = likeness(patch, want);
    console.log(`  change ${round}: preview ${patchAt.toFixed(0)} ms / full ${total.toFixed(0)} ms, waveform match ${k.snr.toFixed(1)} dB, mean envelope error ${k.envDb.toFixed(2)} dB`);
    // Pitch Magnet's resynthesis phase depends on the whole song, so waveforms differ while level and pitch match.
    if (round === 1) assert.ok(k.envDb < 1, `envelope error ${k.envDb} dB`);
    // Starting before glue, the last three tools converge quickly to nearly the final result.
    else assert.ok(k.snr > 60, `waveform match is only ${k.snr} dB`);
  }
});

function song() {
  const p = emptyProject('t'), v = p.tracks[1], audio = {bk: voice(R, 2, 20).map(x => x.map(s => s * .4)), v1: voice(R, 1, 18)};
  for (const [id, a] of Object.entries(audio)) addSource(p, id, {frames: a[0].length, channels: a.length});
  addClip(p, 'backing', 'bk', 0); addClip(p, v.id, 'v1', 12000);
  v.chain = presetChain('muffled');
  return {p, v, audio};
}

test('engine: editing a track delivers a labelled preview first, then the final result; export uses only final results', async () => {
  const {p, v, audio} = song(), states = [];
  const e = new Engine({rate: R, renderer: nodeRenderer(), sink: sink(), onState: (id, st) => states.push({id, ...st})});
  for (const [id, a] of Object.entries(audio)) e.addSource(id, a);
  await e.sync(p);
  e.setFocus({track: v.id, from: 4 * R, to: 10 * R});
  const q = structuredClone(p); track(q, v.id).chain.find(s => s.id === 'glue').values.amount = 90;
  const n0 = e.sink.received.length;
  await e.sync(q);
  const got = e.sink.received.slice(n0).filter(r => r.id === v.id);
  assert.ok(got[0].patch && !got[0].data, 'the preview arrives first');
  assert.ok(got[1].data && !got[1].patch, 'the final result follows');
  assert.ok(states.some(s => s.id === v.id && s.busy && s.preview), 'the state is labelled as a preview');
  assert.equal(e.sink.tracks.get(v.id).patch, null, 'the final result replaces the preview');
  const t = track(q, v.id), want = await renderChain({modules, rate: R, audio: assemble(t.clips, audio, q.sources, got[1].data[0].length, 1, R), slots: activeSlots(t)});
  eq(got[1].data, want.audio, 'the final result matches sample for sample');
  const q2 = structuredClone(q); track(q2, v.id).chain.find(s => s.id === 'glue').values.amount = 30;
  await e.sync(q2);
  const log = e.renderer.log.filter(l => l.track === v.id).at(-1);
  assert.ok(log.start > 0, `rendering starts at tool ${log.start} `);
  const t2 = track(q2, v.id), want2 = await renderChain({modules, rate: R, audio: assemble(t2.clips, audio, q2.sources, want.audio[0].length, 1, R), slots: activeSlots(t2)});
  eq(e.result(v.id).audio, want2.audio, 'the second result also matches sample for sample');
  const ex = await e.exportMix(q2);
  assert.ok(ex.frames > 0);
});

test('engine: renders at most `parallel` tracks at once and prioritises the one being edited', async () => {
  const {p, audio} = song();
  const r = nodeRenderer();
  const e = new Engine({rate: R, renderer: r, sink: sink(), parallel: 1});
  for (const [id, a] of Object.entries(audio)) e.addSource(id, a);
  const q = structuredClone(p);
  for (let k = 0; k < 3; ++k) { const t = {...structuredClone(q.tracks[1]), id: 'x' + k}; q.tracks.push(t); }
  q.tracks[0].chain = presetChain('muffled');
  e.setFocus({track: 'x2', from: 0, to: R});
  await e.sync(q);
  assert.equal(r.maxRunning, 1);
  const order = r.log.map(l => l.track);
  assert.ok(order.indexOf('x2') <= 1, `x2 was at position ${order.indexOf('x2')} `);
});

test('a WAV written in chunks equals one written whole; an unprocessed full-length backing uses the source without copying', async () => {
  const {wav24, wav24Writer} = await import('../src/core/wav.mjs');
  const {p, v, audio} = song();
  const e = new Engine({rate: R, renderer: nodeRenderer(), sink: sink()});
  for (const [id, a] of Object.entries(audio)) e.addSource(id, a);
  await e.sync(p);
  assert.equal(e.result('backing').audio[0], audio.bk[0], 'the backing was not copied');
  const whole = await e.exportMix(p), w = wav24Writer(whole.frames, 2, R);
  const r = await e.exportMix(p, {chunk: 10000, onChunk: (l, rr, at) => w.write([l, rr], at)});
  assert.equal(r.L, null);
  const a = wav24([whole.L, whole.R], R).bytes;
  assert.equal(Buffer.compare(Buffer.from(a), Buffer.from(w.bytes)), 0);
  void v;
});
