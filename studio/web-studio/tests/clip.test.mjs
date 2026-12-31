// SPDX-License-Identifier: AGPL-3.0-only
// 片段增益、靜音、獨奏，以及分軌匯出。都用合成聲音，逐樣本比對。
import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyProject, check, track, vocalTrack, slot, presetChain, heard, GAIN_MAX} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {Doc} from '../src/core/doc.mjs';
import {Engine, trackKey, inputKey} from '../src/core/engine.mjs';
import {assemble, coverage} from '../src/core/timeline.mjs';
import {Mixer} from '../src/core/mix.mjs';
import {exportStems, stemTracks} from '../src/core/stems.mjs';
import {floatHead, floatBody} from '../src/core/wav.mjs';
import {zip, crc32} from '../src/core/zip.mjs';
import {voice} from '../../web/signal.mjs';
import {nodeRenderer, sink} from './helpers.mjs';

const R = 48000, S = 3 * R;
const near = (a, b, e, why) => assert.ok(Math.abs(a - b) <= e, `${why ?? ''} ${a} ≠ ${b}`);
// 不用 deepEqual：不同時會印出十幾萬個樣本，跑到逾時
const same = (a, b, why = '') => { assert.equal(a.length, b.length, why); const i = a.findIndex((v, k) => v !== b[k]); assert.equal(i, -1, `${why} 第 ${i} 個樣本不同：${a[i]} ≠ ${b[i]}`); };
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; ++i) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
// 伴奏（立體聲）＋兩軌人聲（單聲道），主唱有前後兩段。
function song() {
  const p = emptyProject('測試'), v = p.tracks[1], w = vocalTrack(1); p.tracks.push(w);
  const [bl, br] = voice(R, 2, 3), [a] = voice(R, 1, 3);
  const audio = {bk: [bl, br], a: [a], b: [a.map(x => x * .5)]};
  E.addSource(p, 'bk', {frames: S, channels: 2, name: 'bk'}); E.addSource(p, 'a', {frames: S, channels: 1, name: 'a'}); E.addSource(p, 'b', {frames: S, channels: 1, name: 'b'});
  E.addClip(p, 'backing', 'bk', 0); const c1 = E.addClip(p, v.id, 'a', 0).id, c2 = E.addClip(p, v.id, 'b', S + R).id, c3 = E.addClip(p, w.id, 'b', R).id;
  return {p: check(p), v: v.id, w: w.id, c1, c2, c3, audio};
}
function engine(audio) { const log = [], e = new Engine({rate: R, renderer: nodeRenderer(log), sink: sink()}); for (const [id, x] of Object.entries(audio)) e.addSource(id, x); e.log = log; return e; }
const clip = (p, id) => p.tracks.flatMap(t => t.clips).find(c => c.id === id);

test('專案檔：三個欄位可省略，只收合理的值，剪開和覆蓋會跟著走', () => {
  const {p, v, c1} = song();
  for (const bad of [q => { q.gain = 25; }, q => { q.gain = '3'; }, q => { q.gain = null; }, q => { q.gain = NaN; }, q => { q.mute = 1; }, q => { q.solo = null; }]) { const q = structuredClone(p); bad(clip(q, c1)); assert.throws(() => check(q)); }
  assert.equal(E.setClip(p, c1, 'gain', 0), false, '沒改就不算'); E.setClip(p, c1, 'gain', 6); E.setClip(p, c1, 'solo', true);
  const right = E.splitClip(p, c1, R); assert.equal(right.gain, 6); assert.equal(right.solo, true); check(p);
  E.setClip(p, c1, 'gain', 0); assert.ok(!('gain' in clip(p, c1)));
  E.toggleClipMute(p, c1); assert.deepEqual([clip(p, c1).solo, clip(p, c1).mute], [undefined, true], '按靜音會退出獨奏');
  assert.equal(E.unsoloClips(p), true); assert.equal(E.unsoloClips(p), false); assert.equal(track(p, v).clips.some(c => c.solo), false);
});
test('獨奏是整個專案、蓋過靜音；重疊時拿開的片段露出下面那段', () => {
  const {p, v, w, c1, c2, c3} = song(), on = () => p.tracks.flatMap(t => heard(t, p).clips.map(c => c.id));
  E.setClip(p, c2, 'mute', true); assert.ok(!on().includes(c2) && on().includes(c1));
  E.setClip(p, c2, 'solo', true); assert.deepEqual(on(), [c2]);
  E.setClip(p, c3, 'solo', true); assert.deepEqual(on(), [c2, c3]);
  E.deleteClip(p, c2); E.deleteClip(p, c3); assert.ok(on().includes(c1), '獨奏的都刪了就恢復');
  const one = new Float32Array(100).fill(.25), two = new Float32Array(100).fill(.75), meta = {a: {frames: 100}, b: {frames: 100}}, src = {a: [one], b: [two]};
  const t = {clips: [{source: 'a', at: 0, offset: 0, length: 100}, {source: 'b', at: 50, offset: 0, length: 50, mute: true}]};
  assert.equal(assemble(heard(t, {tracks: [t]}).clips, src, {...meta}, 100, 1, R)[0][60], .25);
});
test('片段增益在效果器之前：推進壓縮器的量真的變大，不會被響度校正抵消', async () => {
  const {p, v, c2, audio} = song(); E.deleteClip(p, c2); track(p, v).chain = [slot('glue', true, {amount: 60})];
  const e = engine(audio), gr = () => { const m = e.result(v).meters.glue; let s = 0; for (let i = 2; i < m.data.length; i += m.count) s += Math.abs(m.data[i]); return s / (m.data.length / m.count); };
  await e.sync(p); const quiet = gr(), was = rms(e.result(v).audio[0]);
  const q = structuredClone(p); track(q, v).clips[0].gain = 12; await e.sync(q); const hot = gr(), now = rms(e.result(v).audio[0]);
  assert.ok(hot > quiet + 2, `壓縮量 ${quiet.toFixed(2)} → ${hot.toFixed(2)} dB`); assert.ok(now > was * 1.2 && now < was * 3.9, `輸出變大，但不到整整 12 dB：${(now / was).toFixed(2)} 倍`);
  // 重新打開專案（沒有上次量到的校正）也要得到一樣的聲音
  const f = engine(audio); await f.sync(q); same(f.result(v).audio[0], e.result(v).audio[0]);
  const x = e.result(v).audio[0].slice(); await e.sync(p); assert.ok(e.result(v).audio[0].some((y, i) => y !== x[i])); const g = engine(audio); await g.sync(p); same(e.result(v).audio[0], g.result(v).audio[0]);
});
test('沒開效果器：增益就是倍數，上限 +24 dB 不會被 ±8 夾掉', async () => {
  const {p, v, c1, c2, audio} = song(); E.deleteClip(p, c2); E.setClip(p, c1, 'gain', GAIN_MAX); audio.a = [audio.a[0].map(x => x * .9 / .3)];
  const e = engine(audio); await e.sync(p); const y = e.result(v).audio[0], g = 10 ** (GAIN_MAX / 20); let m = 0;
  for (let i = 0; i < S; ++i) { near(y[i], audio.a[0][i] * g, 1e-5); m = Math.max(m, Math.abs(y[i])); } assert.ok(m > 8, `峰值 ${m}`);
  track(p, v).chain = [slot('push')]; await e.sync(p); assert.ok(e.result(v).audio[0].every(Number.isFinite));
});
test('靜音一段不會改到其他段的處理；快取鍵會變；整軌不出聲時不用算效果器', async () => {
  const {p, v, w, c1, c2, c3, audio} = song(); track(p, v).chain = presetChain('calm'); const e = engine(audio); await e.sync(p);
  const all = e.result(v).audio[0].slice(), q = structuredClone(p); E.setClip(q, c2, 'mute', true);
  assert.notEqual(trackKey(track(p, v), p), trackKey(track(q, v), q)); assert.notEqual(inputKey(track(p, v), p), inputKey(track(q, v), q));
  assert.deepEqual(e.gates(track(q, v), q), [[-Infinity, Infinity]], '有效果器：尾音會跑到片段外，整軌先安靜');
  await e.sync(q); assert.deepEqual(e.gates(track(q, v), q), []);
  const y = e.result(v).audio[0]; for (let i = 0; i < 2 * R; ++i) assert.equal(y[i], all[i], `第一段第 ${i} 個樣本變了`);
  const n = e.log.length, s = structuredClone(p); E.setClip(s, c3, 'solo', true); assert.deepEqual(e.gates(track(s, v), s), [[-Infinity, Infinity]]);
  await e.sync(s); assert.equal(e.result(v).audio[0].length, 0); assert.equal(e.result('backing').audio[0].length, 0);
  assert.equal(e.log.slice(n).filter(l => l.track === v && l.outcome === 'error').length, 0);
});
test('混音器：蓋掉的範圍沒有聲音，範圍外不變', () => {
  const m = new Mixer(R), x = new Float32Array(4800).fill(.5); m.setAudio('a', [x, x]);
  m.setParams([{id: 'a', vol: 0, pan: 0, mute: false, solo: false, gates: [[1000, 3000]]}], false);
  const L = new Float32Array(4800), r = new Float32Array(4800); m.process(L, r, 0, 4800);
  assert.equal(L[999], .5); assert.equal(L[1500], 0); assert.equal(L[3000], .5); assert.ok(L[1040] > 0 && L[1040] < .5);
  m.setParams([{id: 'a', vol: 0, pan: 0, mute: false, solo: false}], false); m.process(L, r, 0, 4800); assert.equal(L[1500], .5);
});
test('一次手勢一步復原：同一段調兩次，復原一次只退一次', () => {
  const {p, c1} = song(), d = new Doc(p), g = (v, k) => d.change('gain', q => E.setClip(q, c1, 'gain', v), `gain:${c1}:${k}`);
  g(1, 1); g(3, 1); g(3.5, 2); g(4, 2); d.undo(); assert.equal(clip(d.project, c1).gain, 3); d.undo(); assert.equal(clip(d.project, c1).gain, undefined);
});
test('靜音後、重剪好以前：殘響的尾音也聽不到；預覽裡的片段也算', async () => {
  const {p, v, c1, c2, audio} = song(); E.deleteClip(p, c2); E.addClip(p, v, 'b', 5 * R); track(p, v).chain = [slot('space')];
  const m = new Mixer(R), e = engine(audio); await e.sync(p); m.setAudio(v, e.result(v).audio);
  const q = structuredClone(p); E.setClip(q, c1, 'mute', true);
  const peak = gates => { m.setParams([{id: v, vol: 0, pan: 0, mute: false, solo: false, gates}], false); const L = new Float32Array(4096), r = new Float32Array(4096); m.process(L, r, S + 200, 4096); return Math.max(...L.map(Math.abs)); };
  assert.ok(peak([]) > .001, '這裡本來有尾音'); assert.equal(peak(e.gates(track(q, v), q)), 0);
  // 目前這版沒有、但預覽已經播出來的片段
  const n = structuredClone(p), id = E.addClip(n, v, 'a', 9 * R).id; e.patched.set(v, {key: trackKey(track(n, v), n), from: 9 * R, to: 10 * R}); E.setClip(n, id, 'mute', true); assert.equal(e.gates(track(n, v), n).length, 1);
});
test('刪掉獨奏中的片段：舊的尾音馬上聽不到；移動、修剪、剪開不會讓整軌安靜；新預覽先出聲', async () => {
  const {p, v, c1, c2, audio} = song(); track(p, v).chain = [slot('space')]; E.setClip(p, c1, 'solo', true); const e = engine(audio); await e.sync(p);
  const g = f => { const q = structuredClone(p); f(q); return [e.gates(track(q, v), q), q]; }, all = [[-Infinity, Infinity]];
  const [del, q] = g(q => E.deleteClip(q, c1)); assert.deepEqual(del, all);
  assert.deepEqual(g(q => { track(q, v).clips.find(c => c.id === c1).at = R; })[0], []); assert.deepEqual(g(q => E.trimClip(q, c1, 'end', R))[0], []); assert.deepEqual(g(q => E.splitClip(q, c1, R))[0], []);
  assert.deepEqual(g(q => { const half = E.splitClip(q, c1, R); E.deleteClip(q, half.id); })[0], []);
  e.patched.set(v, {key: trackKey(track(q, v), q), from: R, to: 2 * R}); assert.deepEqual(e.gates(track(q, v), q), [[-Infinity, R + 336], [2 * R - 336, Infinity]]);
  // 新預覽全是 0：放行的範圍裡不能混進舊聲音
  const m = new Mixer(R), one = new Float32Array(3 * R).fill(.5), zero = new Float32Array(R), L = new Float32Array(3 * R), r = new Float32Array(3 * R);
  m.setAudio(v, [one, one]); m.setPatch(v, {at: R, data: [zero, zero]}); m.setParams([{id: v, vol: 0, pan: 0, mute: false, solo: false, gates: e.gates(track(q, v), q)}], false); m.process(L, r, 0, 3 * R); assert.ok(L.every(x => x === 0));
});
test('同一段聲音擺了兩次：刪掉一個就要蓋掉，另一個移動或修剪不算', async () => {
  const {p, v, c1, c2, audio} = song(); E.deleteClip(p, c2); const again = E.addClip(p, v, 'a', 4 * R).id; track(p, v).chain = [slot('space')]; const e = engine(audio); await e.sync(p);
  const g = f => { const q = structuredClone(p); f(q); return e.gates(track(q, v), q).length; };
  assert.equal(g(q => E.deleteClip(q, c1)), 1); assert.equal(g(q => E.setClip(q, c1, 'mute', true)), 1); assert.equal(g(q => { E.deleteClip(q, c1); E.trimClip(q, again, 'end', 5 * R); }), 1);
  assert.equal(g(q => { clip(q, c1).at = R / 2; E.trimClip(q, again, 'end', 5 * R); }), 0); assert.equal(g(q => E.setClip(q, c1, 'gain', 3)), 0);
});
test('剪開後還沒重剪就靜音一半：那一半馬上安靜', async () => {
  const {p, v, c1, c2, audio} = song(); E.deleteClip(p, c2); const e = engine(audio); await e.sync(p);
  for (const [half, want] of [[0, [[0, R]]], [1, [[R, S]]]]) { const q = structuredClone(p), right = E.splitClip(q, c1, R); assert.deepEqual(e.gates(track(q, v), q), []); E.setClip(q, half ? right.id : c1, 'mute', true); assert.deepEqual(e.gates(track(q, v), q), want); track(q, v).chain = [slot('space')]; assert.deepEqual(e.gates(track(q, v), q), want, '看的是正在播的那版有沒有效果器'); }
  track(p, v).chain = [slot('space')]; await e.sync(p); const q = structuredClone(p); E.splitClip(q, c1, R); E.setClip(q, c1, 'mute', true); assert.deepEqual(e.gates(track(q, v), q), [[-Infinity, Infinity]]);
});
test('只匯出一軌：和整包裡的那個檔一模一樣長', async () => {
  const {p, w, audio} = song(); track(p, w).chain = [slot('space')];
  for (const tap of ['pre-fx', 'pre-fader', 'post-fader']) { const all = await stems(engine(audio), p, tap), one = await stems(engine(audio), p, tap, 'backing'); assert.equal(one.out.length, 1); assert.equal(one.frames, all.frames); one.out[0].data.forEach((x, c) => same(x, all.out[0].data[c], tap)); }
});
test('混音器：匯出只拿要用的軌，取消就放掉；舊的取消不會動到新的匯出', async () => {
  globalThis.sampleRate = R; let Kind; globalThis.AudioWorkletProcessor = class { port = {postMessage() {}}; }; globalThis.registerProcessor = (n, k) => { Kind = k; };
  await import('../src/audio/mixer.worklet.mjs'); const m = new Kind(), x = new Float32Array(9000), go = serial => m.handle({type: 'export', serial, from: 0, n: 128, last: false, limiter: false, keys: {a: 'k'}, tracks: [{id: 'a', vol: 0, pan: 0}]});
  for (const id of ['a', 'b']) m.handle({type: 'audio', id, key: 'k', keep: 1, data: [x]});
  go(1); assert.deepEqual([...m.ex.tracks.keys()], ['a']); m.handle({type: 'export-end', serial: 1}); assert.equal(m.ex, null);
  go(2); m.handle({type: 'export-end', serial: 1}); assert.ok(m.ex); m.handle({type: 'export', serial: 3, from: 0, n: 128, keys: {a: 'old'}, tracks: [{id: 'a'}]}); assert.equal(m.exSerial, 2, '版本不符就不開始');
});
test('分軌：不匯出的軌壞掉也不影響；等待時專案被改過，還是拿到按下匯出時那一版', async () => {
  const {p, v, w, c1, audio} = song(); track(p, w).mute = true; track(p, w).chain = [slot('space')];
  const node = nodeRenderer([]), bad = new Engine({rate: R, sink: sink(), renderer: {...node, render: o => o.track === w ? Promise.reject(Object.assign(new Error('x'), {code: 'fx'})) : node.render(o)}});
  for (const [id, x] of Object.entries(audio)) bad.addSource(id, x);
  const got = await stems(bad, p, 'pre-fader'); assert.deepEqual(got.out.map(s => s.track.id), ['backing', v]);
  // 像瀏覽器那樣由混音器保管成品；開始讀之前，專案剛好換成 +6 dB
  const now = new Map(), held = {owns: true, has: (id, key) => now.get(id)?.key === key, setAudio: (id, data, {key}) => now.set(id, {key, data}), show() {}, remove: id => now.delete(id), async exportMix({tracks, frames, keys, onChunk}) {
    if (once) { once = false; const q = structuredClone(p); E.setClip(q, c1, 'gain', 6); await e.sync(q); }
    if (Object.entries(keys).some(([id, k]) => now.get(id)?.key !== k)) { ++moved; return {moved: true}; }
    const d = now.get(tracks[0].id).data, x = new Float32Array(frames); x.set(d[0]); onChunk(x, x, 0); return {};
  }};
  let once = true, moved = 0; const e = new Engine({rate: R, renderer: nodeRenderer([]), sink: held}); for (const [id, x] of Object.entries(audio)) e.addSource(id, x);
  track(p, 'backing').mute = true; const r = await stems(e, p, 'pre-fader'); assert.equal(moved, 1); near(r.out[0].data[0][R], audio.a[0][R], 1e-7);
});
test('重疊時算得出每段時間聽到誰；取消手勢會退回且不留紀錄', () => {
  const a = {at: 0, length: 100}, b = {at: 40, length: 20}, c = {at: 90, length: 30};
  assert.deepEqual(coverage([a, b, c]).map(s => [[a, b, c].indexOf(s.clip), s.from, s.to]).sort((x, y) => x[1] - y[1]), [[0, 0, 40], [1, 40, 60], [0, 60, 90], [2, 90, 120]]);
  const {p, c1} = song(), d = new Doc(p); d.change('gain', q => E.setClip(q, c1, 'gain', 3), 'k'); d.change('gain', q => E.setClip(q, c1, 'gain', 5), 'k'); assert.equal(d.revert('other'), false); assert.equal(d.revert('k'), true); assert.equal(clip(d.project, c1).gain, undefined); assert.equal(d.canUndo, false);
});
async function stems(e, p, tap, only = null) {
  const out = []; const r = await exportStems(e, p, {tap, only, chunk: 10007, onStem: s => out.push({...s, data: Array.from({length: s.channels}, () => new Float32Array(s.frames))}), onChunk: (ch, at) => ch.forEach((x, c) => out.at(-1).data[c].set(x, at))});
  return {...r, out};
}
test('分軌：長度一致、聲道對，Post-Fader 加起來就是限幅前的混音', async () => {
  const {p, v, w, c1, audio} = song(); Object.assign(track(p, v), {chain: presetChain('calm'), vol: 9, pan: -.4}); Object.assign(track(p, w), {vol: -3, pan: .7, chain: [slot('space')]}); E.setClip(p, c1, 'gain', 6);
  const e = engine(audio), post = await stems(e, p, 'post-fader');
  assert.deepEqual(post.out.map(s => [s.channels, s.frames === post.frames]), [[2, true], [2, true], [2, true]]);
  const mix = await e.exportMix({...p, limiter: false}); assert.equal(mix.frames, post.frames); let peak = 0;
  for (const [c, want] of [[0, mix.L], [1, mix.R]]) for (let i = 0; i < mix.frames; ++i) { let s = 0; for (const x of post.out) s += x.data[c][i]; near(s, want[i], 1e-6); peak = Math.max(peak, Math.abs(s)); }
  const pre = await stems(e, p, 'pre-fader'); assert.deepEqual(pre.out.map(s => s.channels), [2, 1, 2]);
  for (const s of pre.out) { const r = e.result(s.track.id).audio; r.forEach((x, c) => { for (let i = 0; i < x.length; ++i) assert.equal(s.data[c][i], x[i]); }); }
  const f = engine(audio), dry = await stems(f, p, 'pre-fx'); assert.equal(f.log.length, 0); assert.deepEqual(dry.out.map(s => s.channels), [2, 1, 1]); assert.equal(dry.frames, 2 * S + R);
  const want = assemble(track(p, v).clips, {a: audio.a, b: audio.b}, p.sources, dry.frames, 1, R)[0]; same(dry.out[1].data[0], want); near(want[R], audio.a[0][R] * 10 ** .3, 1e-6);
});
test('分軌：靜音、被獨奏排除、片段都不出聲的軌不匯出；取消就停', async () => {
  const {p, v, w, c3, audio} = song(), why = q => stemTracks(q).map(x => x.skip); assert.deepEqual(why(p), [null, null, null]);
  track(p, 'backing').mute = true; E.setClip(p, c3, 'mute', true); assert.deepEqual(why(p), ['mute', null, 'clips']); track(p, w).solo = true; assert.deepEqual(why(p), ['mute', 'solo', 'clips']);
  assert.deepEqual(await exportStems(engine(audio), p, {tap: 'pre-fx', onStem() {}, onChunk() {}}), {frames: 0, count: 0});
  track(p, w).solo = false; let n = 0; assert.equal(await exportStems(engine(audio), p, {tap: 'pre-fader', onStem() {}, onChunk() { ++n; }, stale: () => n > 1}), null);
});
test('32-bit 浮點 WAV 和 ZIP：檔頭正確，超過 0 dBFS 不會被削掉', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926); const b = new TextEncoder().encode('123456789'); assert.equal(crc32(b.subarray(4), crc32(b.subarray(0, 4))), 0xcbf43926);
  const h = floatHead(3, 2, R), v = new DataView(h.buffer), d = floatBody([Float32Array.of(1.6, -2, 0), Float32Array.of(.5, .25, 3)]);
  assert.equal(v.getUint16(20, true), 3); assert.equal(v.getUint32(54, true), 24); assert.equal(v.getUint32(4, true), h.length + d.length - 8); near(new Float32Array(d.buffer)[0], 1.6, 1e-6);
  const z = zip([{name: '01_伴奏.wav', parts: [h, d], size: h.length + d.length, crc: crc32(d, crc32(h))}]); assert.equal(z.parts.reduce((n, x) => n + x.length, 0), z.size);
});
