// SPDX-License-Identifier: AGPL-3.0-only
// Draft protection, recording journal, backups, mixer message order, repeated exports and render retries.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyProject, check, track, presetChain, MAX_END} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {DraftStore, MemoryKV, TakeJournal, joinChunks, checksum, planar, KEY} from '../src/core/draft.mjs';
import {packBundle, readBundle} from '../src/core/bundle.mjs';
import {Mixer} from '../src/core/mix.mjs';
import {Engine} from '../src/core/engine.mjs';
import {modules, nodeRenderer, sink} from './helpers.mjs';
import {renderChain} from '../src/core/render.mjs';

const R = 48000, ramp = (n, k = 1) => Float32Array.from({length: n}, (_, i) => k * ((i % 997) + 1) / 1000);
function base() {
  const p = emptyProject('t'), v = p.tracks[1].id, audio = new Map([['bk', [ramp(R * 2), ramp(R * 2, .5)]], ['a', [ramp(R, .7)]]]);
  E.addSource(p, 'bk', {frames: R * 2, channels: 2, name: 'bk'}); E.addSource(p, 'a', {frames: R, channels: 1, name: 'a'});
  E.addClip(p, 'backing', 'bk', 0); E.addClip(p, v, 'a', R);
  return {p, v, audio, get: id => audio.get(id)};
}
const srcs = async kv => (await kv.keys()).filter(k => k.startsWith('src:')).sort();

test('draft: a missing source still opens, the partial file is kept, and saving after deleting the clip keeps it too', async () => {
  for (const [name, hurt] of [['missing', kv => kv.map.delete('src:a')], ['wrong length', kv => kv.map.set('src:a', new ArrayBuffer(12))]]) {
    const {p, v, get} = base(), kv = new MemoryKV();
    await new DraftStore(kv).save(p, get);
    hurt(kv);
    const store = new DraftStore(kv), r = await store.load(), before = await srcs(kv);
    assert.deepEqual(r.missing, ['a'], name);
    assert.deepEqual(r.audio.get('bk')[0], get('bk')[0]);
    await store.save(r.project, id => r.audio.get(id));
    track(r.project, v).clips = [];
    await store.save(r.project, id => r.audio.get(id));
    assert.deepEqual(await srcs(kv), before, `${name}: the partial file is kept and no silence is written in its place`);
  }
});

test('draft: one saved by a newer version is left untouched and saving is disabled; the same applies when it cannot be read', async () => {
  const {p, get} = base(), kv = new MemoryKV();
  await new DraftStore(kv).save(p, get);
  const w = JSON.parse(kv.map.get(KEY)); w.json = w.json.replace('"version":1', '"version":99'); w.sum = checksum(w.json); kv.map.set(KEY, JSON.stringify(w));
  const before = kv.map.get(KEY), store = new DraftStore(kv);
  assert.equal((await store.load()).error, 'newer');
  await assert.rejects(store.save(p, get), e => e.code === 'frozen');
  assert.equal(kv.map.get(KEY), before); assert.equal((await srcs(kv)).length, 2);
  const broken = new MemoryKV(); broken.get = async () => { throw new Error('unreadable'); };
  const s2 = new DraftStore(broken);
  assert.equal((await s2.load()).error, 'read');
  await assert.rejects(s2.save(p, get), e => e.code === 'frozen');
});

test('damaged draft with no space to set it aside: it stays in place, is not overwritten, and recordings survive', async () => {
  const {p, get} = base(), kv = new MemoryKV();
  await new DraftStore(kv).save(p, get);
  kv.map.set(KEY, kv.map.get(KEY).slice(0, 100)); kv.quota = kv.size();
  const before = kv.map.get(KEY), store = new DraftStore(kv), r = await store.load();
  assert.equal(r.error, 'corrupt'); assert.equal(r.kept, false);
  await assert.rejects(store.save(emptyProject(), get), e => e.code === 'frozen');
  assert.equal(kv.map.get(KEY), before); assert.deepEqual(await srcs(kv), ['src:a', 'src:bk']);
  assert.deepEqual((await store.orphans()).map(o => o.name).sort(), ['a', 'bk'], 'the recording library lists it');
});

test('audio needed to undo a re-recording is kept, then removed after closing and reopening', async () => {
  const {p, v, audio, get} = base(), kv = new MemoryKV(), store = new DraftStore(kv);
  await store.save(p, get);
  audio.set('b', [ramp(R, .2)]);
  const q = structuredClone(p); E.addSource(q, 'b', {frames: R, channels: 1}); track(q, v).clips[0].source = 'b';
  await store.save(q, get, new Set(['a', 'b', 'bk']));
  assert.deepEqual(await srcs(kv), ['src:a', 'src:b', 'src:bk']);
  const next = new DraftStore(kv), r = await next.load();
  await next.save(r.project, id => r.audio.get(id));
  assert.deepEqual(await srcs(kv), ['src:b', 'src:bk']);
});

test('journal: an interrupted take can be recovered, and missing first or middle chunks do not shift later audio', async () => {
  const x = ramp(R * 5), t0 = 777, make = async () => {
    const kv = new MemoryKV(), j = new TakeJournal(kv, 'take-1', {track: 'v', at: 1});
    for (let i = 0; i < x.length; i += 2048) j.add({first: t0 + i, data: x.slice(i, i + 2048)});
    await j.finish(); return {kv, j};
  };
  const {kv, j} = await make(), [e] = await TakeJournal.list(kv), all = await TakeJournal.read(kv, e);
  assert.equal(all.gaps, 0); assert.equal(all.first, t0); assert.deepEqual(all.data, x);
  assert.equal(e.meta.track, 'v');
  await j.remove(); assert.deepEqual(await kv.keys(), []);
  const b = await make(), [eb] = await TakeJournal.list(b.kv), mid = eb.blocks[2];
  b.kv.map.delete(mid.key);
  const got = await TakeJournal.read(b.kv, (await TakeJournal.list(b.kv))[0]), from = mid.first - t0, to = eb.blocks[3].first - t0;
  assert.equal(got.gaps, 1); assert.equal(got.data.length, x.length);
  assert.deepEqual(got.data.slice(to), x.slice(to)); assert.ok(got.data.slice(from, to).every(v => v === 0));
  const c = await make(), [ec] = await TakeJournal.list(c.kv);
  c.kv.map.delete(ec.blocks[0].key); c.kv.map.delete('rec:take-1:meta');
  const rest = await TakeJournal.read(c.kv, (await TakeJournal.list(c.kv))[0]), skip = ec.blocks[1].first - t0;
  assert.equal(rest.first, ec.blocks[1].first); assert.deepEqual(rest.data, x.slice(skip));
});

test('journal: a full disk is reported once and the recording in memory is unaffected', async () => {
  const kv = new MemoryKV(R * 4 * 2), fails = [], j = new TakeJournal(kv, 't', {}, {onFail: e => fails.push(e.code)}), chunks = [];
  for (let i = 0; i < 5; ++i) { const c = {first: i * R, data: ramp(R)}; chunks.push(c); j.add(c); }
  await j.finish();
  assert.deepEqual(fails, ['quota']); assert.equal(j.failed, true);
  assert.equal(joinChunks(chunks).data.length, R * 5);
});

test('backup: lossless round trip; missing audio produces no file; truncated, altered and foreign files are rejected', async () => {
  const {p, get} = base(), blob = new Blob(packBundle(p, get)), r = await readBundle(blob);
  check(r.project);
  const ids = r.project.tracks.map(t => t.clips[0].source);
  assert.deepEqual(r.audio.get(ids[0]), get('bk')); assert.deepEqual(r.audio.get(ids[1]), get('a'));
  assert.ok(!ids.includes('a'), 'new identifiers are assigned to avoid collisions with the current project');
  assert.throws(() => packBundle(p, id => id === 'a' ? undefined : get(id)), e => e.code === 'incomplete');
  const raw = new Uint8Array(await blob.arrayBuffer()), bent = raw.slice(); bent[raw.length - 3] ^= 1;
  await assert.rejects(readBundle(new Blob([bent])), e => e.code === 'damaged');
  await assert.rejects(readBundle(new Blob([raw.slice(0, -10)])), e => e.code === 'damaged');
  await assert.rejects(readBundle(new Blob([raw, new Uint8Array(4)])), e => e.code === 'damaged');
  await assert.rejects(readBundle(new Blob(['hello world, not a backup'])), e => e.code === 'format');
});

test('a project file cannot inject code or overflow the timeline', () => {
  const {p, v} = base();
  for (const f of [q => { q.tracks[1].id = '"><img src=x onerror=alert(1)>'; }, q => { q.tracks[1].color = 'red;background:url(//x)'; }, q => { track(q, v).clips[0].id = '<b>'; },
    ...['mute', 'solo', 'arm', 'bypassAll'].map(k => q => { q.tracks[1][k] = '"><a href=//x>重新登入</a>'; }), q => { q.limiter = '<b>'; }, q => { q.click = '<b>'; }, q => { q.tracks[1].chain = presetChain('calm'); q.tracks[1].chain[0].on = '<b>'; }]) {
    const q = structuredClone(p); f(q); assert.throws(() => check(q), f.toString());
  }
  const q = structuredClone(p); track(q, v).clips[0].at = MAX_END; assert.throws(() => check(q), e => e.code === 'long');
});

test('mixer: levels are correct when parameters arrive before audio and when the channel count changes', () => {
  const out = m => { const L = new Float32Array(4), Rr = new Float32Array(4); m.process(L, Rr, 0, 4); return [L[0], Rr[0]]; };
  const list = [{id: 'x', vol: 0, pan: 0, mute: false, solo: false}], mono = [new Float32Array(4).fill(.5)], stereo = [mono[0], mono[0]];
  const a = new Mixer(R); a.setParams(list); a.setAudio('x', mono);
  const b = new Mixer(R); b.setAudio('x', mono); b.setParams(list);
  assert.deepEqual(out(a), out(b)); assert.ok(out(a)[0] > .35);
  a.setAudio('x', stereo); b.setAudio('x', stereo); b.setParams(list);
  assert.deepEqual(out(a), out(b)); assert.equal(out(a)[0], .5);
});

test('repeated export: the previous run does not leak into the new one', async () => {
  let P; globalThis.sampleRate = R; globalThis.currentFrame = 0;
  globalThis.AudioWorkletProcessor = class { constructor() { this.port = {posted: [], postMessage(m) { this.posted.push(m); }}; } };
  globalThis.registerProcessor = (n, c) => { P = c; };
  await import(`../src/audio/mixer.worklet.mjs?${Math.random()}`);
  const p = new P(), send = m => p.port.onmessage({data: m});
  send({type: 'audio', id: 'x', data: [new Float32Array(400).fill(.5)]});
  const on = [{id: 'x', vol: 0, pan: 0, mute: false, solo: false}], off = [{...on[0], mute: true}];
  const part = (serial, from, last, tracks) => send({type: 'export', serial, from, n: 200, last, tracks, limiter: true});
  part(1, 0, false, on); part(2, 0, false, off); part(1, 200, true, on); part(2, 200, true, off);
  const got = p.port.posted.filter(m => m.serial === 2 && m.L), old = p.port.posted.filter(m => m.serial === 1 && m.L);
  assert.equal(got.length, 2); assert.ok(got.every(m => m.L.every(v => v === 0)));
  assert.equal(old.length, 1, 'the previous run delivered only its first chunk');
});

test('engine: deleting a track during its first render leaves nothing in the mixer', async () => {
  const {p, v, get} = base(), mixer = sink(), engine = new Engine({renderer: nodeRenderer(), sink: mixer, rate: R});
  for (const id of ['bk', 'a']) engine.addSource(id, get(id));
  track(p, v).chain = presetChain('muffled');
  const first = engine.sync(p).catch(() => {});
  const q = structuredClone(p); q.tracks = q.tracks.filter(t => t.id !== v);
  await engine.sync(q); await first;
  assert.ok(!mixer.tracks.has(v)); assert.ok(!engine.result(v));
});

test('noise reduction: a quiet sustained note is not treated as noise, and 0 dB is the original', async () => {
  const n = R * 12, x = new Float32Array(n); let q = 7;
  for (let i = 0; i < n; ++i) { q ^= q << 13; q ^= q >>> 17; q ^= q << 5; const t = i / R; let s = 0; if (t > 2) for (let h = 1; h <= 12; ++h) s += Math.sin(2 * Math.PI * 220 * h * t) / h; x[i] = .011 * s + .002 * ((q >>> 0) / 4294967296 - .5); }
  const run = set => renderChain({modules, rate: R, audio: [x.slice()], slots: [{id: 'hush', set}]});
  const level = (y, a, b) => { let s = 0; for (let i = a * R; i < b * R; ++i) s += y[i] * y[i]; return 10 * Math.log10(s / ((b - a) * R)); };
  const y = (await run({amount: 14, protect: 70, level: -40, bypass: 0})).audio[0];
  assert.ok(Math.abs(level(y, 9, 11) - level(y, 3, 5)) < 1, 'second 9 is as loud as second 3');
  assert.ok(level(x, 1, 2) - level(y, 1, 2) > 6, 'the noise before the singing is reduced');
  const z = (await run({amount: 0, protect: 70, level: -40, bypass: 0})).audio[0];
  let worst = 0; for (let i = 0; i < R * 11; ++i) worst = Math.max(worst, Math.abs(z[i] - x[i]));
  assert.ok(worst < 1e-6, `difference ${worst}`);
});

test('site data cleared while open: after reconnecting everything is saved again, not just the project', async () => {
  const {p, get} = base(), kv = new MemoryKV(), store = new DraftStore(kv);
  await store.save(p, get);
  kv.map.clear(); kv.onReopen();
  await store.save(p, get);
  assert.deepEqual(await srcs(kv), ['src:a', 'src:bk']);
  // The connection drops mid-write: this save fails and the next one completes it.
  kv.map.clear(); const put = kv.put.bind(kv); let n = 0;
  kv.put = async (k, v) => { if (++n === 1) kv.onReopen(); return put(k, v); };
  p.sources.a.name = 'x';
  await assert.rejects(store.save(p, get), e => e.code === 'write'); assert.ok(!store.safe.size);
  await store.save(p, get);
  assert.deepEqual(await srcs(kv), ['src:a', 'src:bk']); assert.deepEqual([...store.safe].sort(), ['a', 'bk']);
});

test('export: cancelling while waiting for a render does not bring old settings back', async () => {
  const {p, v, get} = base(), mixer = sink(), engine = new Engine({renderer: nodeRenderer(), sink: mixer, rate: R});
  for (const id of ['bk', 'a']) engine.addSource(id, get(id));
  track(p, v).chain = presetChain('muffled');
  let cancelled = false;
  const ex = engine.exportMix(p, {stale: () => cancelled});
  const q = structuredClone(p); track(q, v).chain = presetChain('calm');
  cancelled = true; await engine.sync(q);
  assert.equal(await ex, null);
  const n = mixer.received.length; await new Promise(r => setTimeout(r, 50));
  assert.equal(mixer.received.length, n);
});
