// SPDX-License-Identifier: AGPL-3.0-only
// Editing model, undo and drafts.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyProject, check, migrate, track, projectFrames, presetChain, FORMAT, VERSION} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {Doc} from '../src/core/doc.mjs';
import {DraftStore, MemoryKV, checksum, KEY} from '../src/core/draft.mjs';
import {snap} from '../src/core/timeline.mjs';

const R = 48000;
function base() {
  const p = emptyProject('t'), v = p.tracks[1].id, audio = new Map();
  for (const [id, n, ch] of [['bk', R * 4, 2], ['a', R, 1], ['b', R / 2, 1]]) {
    audio.set(id, Array.from({length: ch}, (_, c) => Float32Array.from({length: n}, (_, i) => Math.sin(i / (7 + c)) * .3)));
    E.addSource(p, id, {frames: n, channels: ch, name: id});
  }
  E.addClip(p, 'backing', 'bk', 0);
  const c = E.addClip(p, v, 'a', R);
  return {p, v, c, audio};
}

test('split, trim, move, delete and move across tracks produce correct values and never touch the audio', () => {
  const {p, v, c} = base();
  const right = E.splitClip(p, c.id, R + 1000);
  const [l, r] = track(p, v).clips;
  assert.deepEqual([l.at, l.offset, l.length], [R, 0, 1000]);
  assert.deepEqual([r.at, r.offset, r.length, r.id], [R + 1000, 1000, R - 1000, right.id]);
  assert.equal(E.splitClip(p, c.id, R + 10), false, 'a cut too close to an edge is ignored');
  E.trimClip(p, r.id, 'start', R + 5000);
  assert.deepEqual([r.at, r.offset, r.length], [R + 5000, 5000, R - 5000]);
  E.trimClip(p, r.id, 'start', 0); // Extending is limited to the start of the source.
  assert.deepEqual([r.at, r.offset, r.length], [R, 0, R]);
  E.trimClip(p, r.id, 'end', R * 10);
  assert.equal(r.length, R, 'cannot extend past the source');
  E.trimClip(p, r.id, 'end', R + 100);
  assert.equal(r.length, 100);
  E.moveClip(p, l.id, -500);
  assert.equal(l.at, 0, 'cannot be placed before 0');
  const v2 = E.addVocal(p).id;
  E.moveClip(p, l.id, 777, v2);
  assert.equal(track(p, v2).clips[0].id, l.id); assert.equal(track(p, v).clips.length, 1);
  E.deleteClip(p, l.id);
  assert.equal(track(p, v2).clips.length, 0);
  check(p);
});

test('recording over older clips trims the covered part and leaves both remainders contiguous', () => {
  const {p, v, c} = base();
  E.addSource(p, 'take', {frames: 1000, channels: 1});
  const take = {id: 'take1', source: 'take', at: R + 2000, offset: 0, length: 1000};
  E.overwrite(p, v, take);
  const cl = track(p, v).clips.sort((a, b) => a.at - b.at);
  assert.deepEqual(cl.map(x => [x.at, x.offset, x.length]), [[R, 0, 2000], [R + 2000, 0, 1000], [R + 3000, 3000, R - 3000]]);
  check(p);
});

test('at most four vocal tracks; the tool chain supports toggle, reorder, remove and presets', () => {
  const p = emptyProject();
  for (let i = 0; i < 5; ++i) E.addVocal(p);
  assert.equal(p.tracks.filter(t => t.kind === 'vocal').length, 4);
  const v = p.tracks[1].id;
  E.applyPreset(p, v, 'rain'); E.removeTool(p, v, 'space');
  assert.deepEqual(track(p, v).chain.map(s => s.id), ['click', 'ride', 'eq', 'ess', 'glue', 'push']);
  assert.equal(track(p, v).open, 'eq');
  E.moveTool(p, v, 0, 5);
  assert.deepEqual(track(p, v).chain.map(s => s.id), ['ride', 'eq', 'ess', 'glue', 'push', 'click']);
  assert.equal(track(p, v).preset, null, 'an edited chain is no longer a preset');
  E.toggleTool(p, v, 'eq'); assert.equal(track(p, v).chain[1].on, false);
  E.setParam(p, v, 'glue', 'amount', 80); assert.equal(track(p, v).chain[3].values.amount, 80);
  E.resetTool(p, v, 'glue'); assert.equal(track(p, v).chain[3].values.amount, 45);
  E.addTool(p, v, 'space', 0); assert.equal(track(p, v).chain[0].id, 'space');
  E.removeTool(p, v, 'space'); assert.equal(track(p, v).chain.length, 6);
  check(p);
});

test('undo and redo: every step is reversible, drags coalesce, and invalid edits are rejected as a whole', () => {
  const {p, v, c} = base();
  const doc = new Doc(p), snaps = [JSON.stringify(doc.project)];
  doc.change('split', q => E.splitClip(q, c.id, R + 4000)); snaps.push(JSON.stringify(doc.project));
  for (let x = 0; x < 30; ++x) doc.change('move', q => E.moveClip(q, c.id, R + x * 100), 'drag:' + c.id);
  snaps.push(JSON.stringify(doc.project));
  doc.change('preset', q => E.applyPreset(q, v, 'cloud')); snaps.push(JSON.stringify(doc.project));
  assert.equal(doc.undoList.length, 3, 'thirty drag updates count as one step');
  assert.throws(() => doc.change('broken', q => { track(q, v).vol = NaN; }));
  assert.equal(JSON.stringify(doc.project), snaps[3], 'a rejected edit leaves the project unchanged');
  for (let k = 2; k >= 0; --k) { doc.undo(); assert.equal(JSON.stringify(doc.project), snaps[k]); }
  assert.equal(doc.undo(), false);
  for (let k = 1; k <= 3; ++k) { doc.redo(); assert.equal(JSON.stringify(doc.project), snaps[k]); }
  doc.undo(); doc.change('new edit', q => E.setTrack(q, v, {vol: -3}));
  assert.equal(doc.canRedo, false, 'a new edit clears the redo history');
});

test('project validation rejects bad numbers, dangling sources and future versions', () => {
  const {p, v} = base();
  check(p);
  const bad = [
    q => { q.format = 'x'; }, q => { q.version = VERSION + 1; }, q => { q.rate = 44100; }, q => { q.bpm = 0; },
    q => { track(q, v).clips[0].source = 'nope'; }, q => { track(q, v).clips[0].length = R * 9; }, q => { track(q, v).clips[0].at = -1; },
    q => { track(q, v).pan = 2; }, q => { track(q, v).chain = [{id: 'eq', on: true, values: {}}]; }, q => { track(q, v).chain = [{id: 'nope', on: true, values: {}}]; },
    q => { q.tracks.push(structuredClone(q.tracks[0])); }, q => { q.sources.a.channels = 3; }
  ];
  for (const f of bad) { const q = structuredClone(p); f(q); assert.throws(() => check(q), /專案檔損壞/, f.toString()); }
  assert.throws(() => migrate('{"format":"other"}'));
  assert.equal(projectFrames(p), R * 4);
  assert.equal(snap(R * .26, 120, R, true), R * .5); assert.equal(snap(R * .24, 120, R, true), 0); assert.equal(snap(1234.4, 120, R, false), 1234);
});

test('draft: saving and reading with a new DraftStore (a page reload) preserves the project and every sample; unused audio is removed', async () => {
  const {p, v, audio} = base(), kv = new MemoryKV();
  E.applyPreset(p, v, 'pitchy');
  await new DraftStore(kv).save(p, id => audio.get(id));
  const got = await new DraftStore(kv).load();
  const want = structuredClone(p); delete want.sources.b; // No clip uses b.
  assert.equal(JSON.stringify(got.project), JSON.stringify(want));
  for (const id of ['bk', 'a']) { const a = audio.get(id); for (let c = 0; c < a.length; ++c) assert.deepEqual(got.audio.get(id)[c], a[c]); }
  assert.equal((await kv.keys()).filter(k => k.startsWith('src:')).length, 2);
  // A store that has not loaded a draft must not delete data it does not own.
  const stranger = structuredClone(p); track(stranger, v).clips = [];
  await new DraftStore(kv).save(stranger, id => audio.get(id));
  assert.ok((await kv.keys()).includes('src:a'), 'recordings of unknown origin are kept');
  await new DraftStore(kv).save(p, id => audio.get(id));
  const q = structuredClone(p); track(q, v).clips = [];
  const again = new DraftStore(kv); await again.load(); await again.save(q, id => audio.get(id));
  assert.deepEqual((await kv.keys()).filter(k => k.startsWith('src:')), ['src:bk']);
  assert.equal(Object.keys((await new DraftStore(kv).load()).project.sources).join(), 'bk');
  assert.deepEqual(await new DraftStore(new MemoryKV()).load(), {empty: true});
});

test('draft: a full disk or interrupted write reports a clear error and the previous draft stays readable', async () => {
  const {p, v, audio} = base();
  const kv = new MemoryKV(), store = new DraftStore(kv);
  await store.save(p, id => audio.get(id));
  const good = JSON.stringify((await new DraftStore(kv).load()).project);
  // Not enough space.
  kv.quota = kv.size() + 1000;
  const q = structuredClone(p), big = [new Float32Array(R * 10)];
  E.addSource(q, 'big', {frames: R * 10, channels: 1}); E.addClip(q, v, 'big', 0);
  const all = id => id === 'big' ? big : audio.get(id);
  await assert.rejects(store.save(q, all), e => e.code === 'quota');
  assert.equal(JSON.stringify((await new DraftStore(kv).load()).project), good);
  // The project swap fails; the previous one remains.
  kv.quota = Infinity; kv.failNext = 2;
  await assert.rejects(store.save(q, all), e => e.code === 'write');
  assert.equal(JSON.stringify((await new DraftStore(kv).load()).project), good);
  await store.save(q, all);
  assert.equal((await new DraftStore(kv).load()).project.sources.big.frames, R * 10);
});

test('draft: damaged content (truncated or bad checksum) is not opened and is kept aside', async () => {
  const {p, audio} = base();
  const cases = {
    truncated: kv => kv.map.set(KEY, kv.map.get(KEY).slice(0, 200)),
    badChecksum: kv => { const w = JSON.parse(kv.map.get(KEY)); w.json = w.json.replace('"bpm":120', '"bpm":121'); kv.map.set(KEY, JSON.stringify(w)); },
    notJson: kv => kv.map.set(KEY, '\u0000\u0001garbage')
  };
  for (const [name, breakIt] of Object.entries(cases)) {
    const kv = new MemoryKV();
    await new DraftStore(kv).save(p, id => audio.get(id));
    const before = kv.map.get(KEY);
    breakIt(kv);
    const r = await new DraftStore(kv).load();
    assert.equal(r.error, 'corrupt', name);
    const broken = (await kv.keys()).filter(k => k.startsWith('broken:'));
    assert.equal(broken.length, 1, `${name} the damaged file must be kept`);
    assert.deepEqual(await new DraftStore(kv).load(), {empty: true}, `${name} a new draft can be started afterwards`);
    assert.ok(before);
  }
});

test('draft: overlapping saves during continuous edits never delete audio the other one needs', async () => {
  const {p, v, audio} = base(), kv = new MemoryKV(), store = new DraftStore(kv);
  // Slow down writes to force an overlap.
  const put = kv.put.bind(kv); kv.put = async (k, x) => { await new Promise(r => setTimeout(r, k === 'project' ? 20 : 1)); return put(k, x); };
  const a = structuredClone(p); E.addSource(a, 'x', {frames: 100, channels: 1}); E.addClip(a, v, 'x', 0);
  const b = structuredClone(p);
  const all = id => id === 'x' ? [new Float32Array(100)] : audio.get(id);
  await store.save(b, all); // Save once beforehand.
  await Promise.all([store.save(b, all), store.save(a, all)]);
  const r = await new DraftStore(kv).load();
  assert.ok(r.project, JSON.stringify(r));
  assert.ok(r.project.sources.x && r.audio.get('x'), 'the last save was a, so x must exist');
});

test('a track can hold several effects of one kind', async () => {
  const E = await import('../src/core/edit.mjs'), {keyOf} = await import('../src/core/tools.mjs'), {stamp, isNewer, MAX_FX} = await import('../src/core/project.mjs');
  const p = emptyProject(), t = p.tracks[1], keys = () => t.chain.map(keyOf).join();
  E.addTool(p, t.id, 'glue'); E.addTool(p, t.id, 'eq'); assert.equal(stamp(p).version, 3, 'no duplicates: still readable by the previous version');
  assert.ok(t.chain.every(s => !('key' in s)));
  E.addTool(p, t.id, 'glue'); assert.equal(keys(), 'glue,eq,glue-2'); assert.equal(t.open, 'glue-2'); assert.equal(stamp(p).version, 4);
  E.setParam(p, t.id, 'glue-2', 'ratio', 8); E.toggleTool(p, t.id, 'glue-2');
  assert.equal(t.chain[0].values.ratio, 3); assert.ok(t.chain[0].on);
  E.copyTool(p, t.id, 'glue-2'); assert.equal(keys(), 'glue,eq,glue-2,glue-3'); assert.equal(t.chain[3].values.ratio, 8); assert.equal(t.chain[3].on, false); assert.notEqual(t.chain[3].values, t.chain[2].values);
  E.resetTool(p, t.id, 'glue-3'); assert.equal(t.chain[3].values.ratio, 3); assert.equal(t.chain[2].values.ratio, 8);
  const back = migrate(JSON.stringify(p)); assert.deepEqual(back.tracks[1].chain, t.chain); assert.ok(!isNewer(p));
  E.removeTool(p, t.id, 'glue'); assert.equal(keys(), 'eq,glue-2,glue-3'); E.addTool(p, t.id, 'glue'); assert.equal(keys(), 'eq,glue-2,glue-3,glue');
  const bad = f => { const q = JSON.parse(JSON.stringify(stamp(p))); f(q, q.tracks[1].chain); assert.throws(() => check(q)); };
  bad((q, c) => { c[1].key = 'glue'; }); bad((q, c) => { c[1].key = 'glue-1'; }); bad((q, c) => { c[1].key = 'glue-3'; }); bad((q, c) => { c[1].key = 'eq-2'; }); bad((q, c) => { c[1].key = 'glue-2"><b>'; }); bad((q, c) => { c[0].id = 'constructor'; }); bad(q => { q.version = 3; });
  while (t.chain.length < MAX_FX) assert.notEqual(E.addTool(p, t.id, 'click'), false);
  assert.equal(E.addTool(p, t.id, 'click'), false); assert.equal(E.copyTool(p, t.id, 'glue'), false); check(stamp(p));
  t.chain.push({...t.chain[0], key: 'glue-99'}); assert.ok(isNewer(p), 'more effects than this version allows means a newer file, not a damaged one');
});
