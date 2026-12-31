// SPDX-License-Identifier: AGPL-3.0-only
// Takes and comping: every recording is kept, and the result is assembled from them without losing audio.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyProject, check, stamp, migrate, track, usedSources, vocalTrack} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {Doc} from '../src/core/doc.mjs';
import {DraftStore, MemoryKV} from '../src/core/draft.mjs';
import {packBundle, readBundle} from '../src/core/bundle.mjs';
import {assemble, joined} from '../src/core/timeline.mjs';

const R = 48000, LEN = R * 2;
const tone = seed => Float32Array.from({length: LEN}, (_, i) => Math.sin(i * (seed + 1) * .013) * .5 + ((i * (seed + 3)) % 101) / 1000);
const same = (a, b, why = '') => { assert.equal(a.length, b.length, why); const i = a.findIndex((v, k) => v !== b[k]); assert.equal(i, -1, `${why} differs at sample ${i}`); };
// Records `count` takes over the same second-long start position.
function session(count = 3) {
  const audio = new Map(), doc = new Doc(emptyProject('takes')), v = doc.project.tracks[1].id;
  const record = (id, at = R, seed = audio.size) => {
    audio.set(id, [tone(seed)]);
    doc.change('rec', p => { E.addSource(p, id, {frames: LEN, channels: 1, name: id}); E.placeTake(p, v, {id: `c${id}`, source: id, at, offset: 0, length: LEN, name: id}); });
  };
  for (let i = 1; i <= count; ++i) record(`s${i}`);
  const T = () => track(doc.project, v), take = name => T().takes.find(k => k.name === name).id;
  const render = () => assemble(T().clips, Object.fromEntries(audio), doc.project.sources, R * 4, 1, R)[0];
  return {doc, v, audio, record, T, take, render, get: id => audio.get(id)};
}

test('a single recording needs no take list and keeps format version 1', () => {
  const {doc, T} = session(1);
  assert.equal(T().takes, undefined);
  assert.equal(doc.project.version, 1);
});

test('recording again keeps every take and plays the newest; the format becomes version 2 so older builds refuse it', () => {
  const {doc, T} = session(3);
  assert.deepEqual(T().takes.map(k => k.name), ['s1', 's2', 's3']);
  assert.deepEqual(T().clips.map(c => c.source), ['s3']);
  assert.equal(doc.project.version, 2);
  assert.deepEqual([...usedSources(doc.project)].sort(), ['s1', 's2', 's3']);
});

test('takes are validated: vocal tracks only, version 2 only, unique identifiers and valid ranges', () => {
  const {doc} = session(2), bad = [p => { p.version = 1; }, p => { p.tracks[0].takes = p.tracks[1].takes; }, p => { p.tracks[1].takes[0].id = p.tracks[1].clips[0].id; },
    p => { p.tracks[1].takes[0].length = LEN + 1; }, p => { p.tracks[1].takes[0].source = 'gone'; }, p => { p.tracks[1].takes[0].id = '"><b>'; }];
  for (const f of bad) { const p = structuredClone(doc.project); f(p); assert.throws(() => check(p), /專案檔損壞/, f.toString()); }
  assert.ok(migrate(JSON.stringify(doc.project)));
});

test('swiping part of a take replaces only that range, clamps to the take and leaves the takes untouched', () => {
  const {doc, T, take} = session(2), before = structuredClone(T().takes);
  assert.ok(doc.change('take', p => !!E.useTake(p, take('s1'), R * 1.5, R * 2)));
  assert.deepEqual(T().clips.map(c => [c.source, c.at, c.offset, c.length]).sort((a, b) => a[1] - b[1]), [['s2', R, 0, R / 2], ['s1', R * 1.5, R / 2, R / 2], ['s2', R * 2, R, R]]);
  assert.deepEqual(T().takes, before);
  doc.change('take', p => !!E.useTake(p, take('s1'), 0, R * 1.2));
  assert.equal(Math.min(...T().clips.map(c => c.at)), R);
  assert.equal(doc.change('take', p => !!E.useTake(p, take('s1'), 0, R)), false, 'a range outside the take changes nothing');
});

test('switching to another take and back restores the original clip and output exactly', () => {
  const {doc, T, take, render} = session(2), before = render();
  for (const [name, a, b] of [['s1', 1.4, 1.7], ['s1', 2, 2.5], ['s2', 1.4, 1.7], ['s2', 1.9, 2.6]]) doc.change('take', p => !!E.useTake(p, take(name), R * a, R * b));
  assert.equal(T().clips.length, 1);
  same(render(), before);
});

test('each swipe is one undo step', () => {
  const {doc, T, take} = session(2), before = JSON.stringify(T());
  doc.change('take', p => !!E.useTake(p, take('s1')));
  doc.undo();
  assert.equal(JSON.stringify(T()), before);
});

test('audio moved in from another track is kept as a take before it is covered, whether by a recording or a swipe', () => {
  for (const cover of ['record', 'swipe']) {
    const s = session(2);
    s.audio.set('x', [tone(9)]);
    s.doc.change('move', p => { const t = vocalTrack(1); p.tracks.push(t); E.addSource(p, 'x', {frames: LEN, channels: 1, name: 'x'}); const c = E.addClip(p, t.id, 'x', R, 'x'); track(p, s.v).clips = []; E.moveClip(p, c.id, R, s.v); });
    if (cover === 'record') s.record('s3'); else s.doc.change('take', p => !!E.useTake(p, s.take('s1'), R * 1.5, R * 1.6));
    const kept = s.T().takes.find(k => k.source === 'x');
    assert.deepEqual([kept?.at, kept?.length], [R, LEN], `${cover}: the whole clip is kept, not just the covered part`);
  }
});

test('a take split into pieces is shelved once, covering all pieces', () => {
  const {doc, record, T} = session(1);
  doc.change('split', p => { E.splitClip(p, 'cs1', R * 1.5); });
  record('s2');
  assert.deepEqual(T().takes.map(k => [k.source, k.offset, k.length]), [['s1', 0, LEN], ['s2', 0, LEN]]);
});

test('a timing adjustment moves the takes with the track, so later swipes stay aligned', () => {
  for (const ms of [60, -60]) {
    const {doc, v, T, take} = session(2);
    doc.change('nudge', p => { E.nudgeTrack(p, v, ms * 48); });
    doc.change('take', p => !!E.useTake(p, take('s1'), R * 1.5, R * 2));
    assert.deepEqual([...new Set(T().clips.map(c => c.at - c.offset))], [R + ms * 48]);
  }
});

test('usage follows the source and flags clips that were moved', () => {
  const {doc, T, take} = session(2);
  doc.change('move', p => { E.moveClip(p, 'cs2', R + 500); });
  const [a, b] = T().takes;
  assert.deepEqual(E.takeUse(T(), a), []);
  assert.deepEqual(E.takeUse(T(), b), [{from: R + 500, to: R + 500 + LEN, moved: true}]);
  assert.ok(take('s1'));
});

test('dragging the join between two takes moves both sides, never leaves a gap and stops at the available audio', () => {
  const {doc, T, take} = session(2);
  doc.change('take', p => !!E.useTake(p, take('s1'), R * 2, R * 3));
  const at = () => [...T().clips].sort((a, b) => a.at - b.at), [l, r] = at(), seam = E.seamAt(T(), r, 'start');
  assert.deepEqual([seam.left.id, seam.right.id], [l.id, r.id]);
  for (const [to, want] of [[R * 1.5, R * 1.5], [0, R + 64], [R * 9, R * 3 - 64]]) {
    doc.change('seam', p => E.moveSeam(p, l.id, r.id, to));
    const [a, b] = at();
    assert.equal(b.at, want); assert.equal(a.at + a.length, b.at); assert.equal(b.at - b.offset, R);
  }
});

test('joins: an unmoved split is inaudible, and different takes get an equal-power crossfade without a dip', () => {
  const s = session(2), whole = s.render();
  s.doc.change('split', p => { E.splitClip(p, 'cs2', R * 2); });
  assert.ok(joined(...s.T().clips));
  same(s.render(), whole, 'split');
  const meta = {a: {frames: R}, b: {frames: R}}, noise = k => Float32Array.from({length: R}, (_, i) => Math.sin((i * i * k) % 6283) * .5), src = {a: [noise(7)], b: [noise(11)]};
  const [y] = assemble([{source: 'a', at: 0, offset: 0, length: R / 2}, {source: 'b', at: R / 2, offset: R / 2, length: R / 2}], src, meta, R, 1, R);
  const level = (a, b) => Math.sqrt(y.slice(a, b).reduce((n, v) => n + v * v, 0) / (b - a)), db = 20 * Math.log10(level(R / 2 - 120, R / 2 + 120) / level(1000, 20000));
  assert.ok(Math.abs(db) < 1.5, `level at the join changes by ${db.toFixed(2)} dB`);
  same(y.slice(0, R / 2 - 240), src.a[0].slice(0, R / 2 - 240), 'before the join'); same(y.slice(R / 2 + 240), src.b[0].slice(R / 2 + 240), 'after the join');
});

test('a gain change at an unmoved split ramps smoothly instead of bumping up', () => {
  const meta = {a: {frames: R}}, src = {a: [new Float32Array(R).fill(.5)]};
  const [y] = assemble([{source: 'a', at: 0, offset: 0, length: R / 2}, {source: 'a', at: R / 2, offset: R / 2, length: R / 2, gain: .5}], src, meta, R, 1, R);
  const top = .5 * 10 ** (.5 / 20);
  assert.ok(y.every(v => v >= .5 - 1e-6 && v <= top + 1e-6), `peak ${Math.max(...y)}`);
});

test('gain set in the result survives switching to another take and back', () => {
  const {doc, T, take} = session(2);
  doc.change('gain', p => E.setClip(p, 'cs2', 'gain', 6));
  for (const name of ['s1', 's2']) doc.change('take', p => !!E.useTake(p, take(name)));
  assert.deepEqual(T().clips.map(c => [c.source, c.gain]), [['s2', 6]]);
});

test('draft: three takes survive a save and reload sample for sample', async () => {
  const {doc, get, T} = session(3), kv = new MemoryKV();
  await new DraftStore(kv).save(doc.project, get);
  const r = await new DraftStore(kv).load();
  assert.deepEqual(r.project, doc.project);
  for (const k of T().takes) same(r.audio.get(k.source)[0], get(k.source)[0], k.name);
});

test('draft: an unreadable unused take is marked missing without blocking the song', async () => {
  const {doc, get} = session(2), kv = new MemoryKV(), store = new DraftStore(kv);
  await store.save(doc.project, get);
  const read = kv.get.bind(kv);
  kv.get = k => k === 'src:s1' ? Promise.reject(new Error('unreadable')) : read(k);
  const again = new DraftStore(kv), r = await again.load();
  assert.deepEqual(r.missing, ['s1']);
  await again.save(r.project, id => r.audio.get(id));
  assert.ok(kv.map.has('src:s1'), 'the stored audio is not deleted');
});

test('backup: every take survives a round trip under new identifiers', async () => {
  const {doc, get, T} = session(3), {project, audio, missing} = await readBundle(new Blob(packBundle(doc.project, get)));
  assert.deepEqual(missing, []);
  check(project);
  project.tracks[1].takes.forEach((k, i) => same(audio.get(k.source)[0], get(T().takes[i].source)[0], k.name));
});

test('deleting unused takes is permanent, removes them from history and keeps steps that do not need them', () => {
  const {doc, T, take} = session(3);
  doc.change('gain', p => E.setClip(p, 'cs3', 'gain', 3));
  const ids = new Set(E.spareTakes(doc.project).map(k => k.source));
  assert.deepEqual([...ids], ['s1', 's2']);
  doc.quiet(E.clearSpare); doc.forget(ids);
  assert.deepEqual([...doc.referenced()], ['s3']);
  assert.deepEqual(T().takes.map(k => k.name), ['s3']);
  assert.ok(doc.undo()); assert.equal(T().clips[0].gain, undefined);
  assert.ok(!doc.undo(), 'steps that need deleted audio are gone');
  assert.ok(take('s3'));
});

test('removing a take from the list keeps the parts in use and can be undone', () => {
  const {doc, T, take} = session(2);
  doc.change('drop', p => E.removeTake(p, take('s2')));
  assert.deepEqual([T().takes.map(k => k.name), T().clips.map(c => c.source)], [['s1'], ['s2']]);
  doc.undo();
  assert.equal(T().takes.length, 2);
});

test('storage full: deleting unused takes frees space for the unsaved one, and any interruption keeps a readable draft', async () => {
  const size = LEN * 4, quota = size * 2.5;
  const start = async () => { const s = session(2), kv = new MemoryKV(quota), store = new DraftStore(kv); await store.save(s.doc.project, s.get, s.doc.referenced()); s.record('s3'); return {...s, kv, store}; };
  const clean = s => { const ids = new Set(E.spareTakes(s.doc.project).map(k => k.source)); s.doc.quiet(E.clearSpare); s.doc.forget(ids); };
  const s = await start();
  await assert.rejects(s.store.save(s.doc.project, s.get, s.doc.referenced()), {code: 'quota'});
  clean(s);
  await s.store.save(s.doc.project, s.get, s.doc.referenced());
  same((await new DraftStore(s.kv).load()).audio.get('s3')[0], s.get('s3')[0]);
  for (let k = 1; k < 8; ++k) {
    const t = await start();
    clean(t); t.kv.failNext = k;
    await t.store.save(t.doc.project, t.get, t.doc.referenced()).catch(() => {});
    const r = await new DraftStore(t.kv).load();
    assert.ok(r.project, `interrupted at write ${k}: the draft opens`);
    for (const id of usedSources(r.project)) if (!r.missing.includes(id)) same(r.audio.get(id)[0], t.get(id)[0], `interrupted at write ${k}: ${id}`);
    t.kv.failNext = 0;
    await t.store.save(t.doc.project, t.get, t.doc.referenced());
    same((await new DraftStore(t.kv).load()).audio.get('s3')[0], t.get('s3')[0], `retry after write ${k}`);
  }
});

test('stamp drops empty take lists and returns to version 1', () => {
  const p = emptyProject('x'); p.tracks[1].takes = []; p.version = 2;
  assert.equal(stamp(p).version, 1); assert.ok(!('takes' in p.tracks[1]));
});
