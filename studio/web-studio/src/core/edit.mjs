// SPDX-License-Identifier: AGPL-3.0-only
// 剪輯動作，直接改 Doc.change 給的專案複本。
import {newId, findClip, track, vocalTrack, slot, presetChain, MAX_VOCALS, MAX_END, MAX_FX} from './project.mjs';
import {fresh, keyOf} from './tools.mjs';
import {joined} from './timeline.mjs';
import {MAX_POINTS, MIX, SEND_OFF, freshReverb, room, sends, spec, valueAt} from './automation.mjs';

const MIN = 64; // 最短 64 個樣本，避免剪出點不到的碎片

export function addSource(p, id, meta) { p.sources[id] = {...meta}; }
export function addClip(p, trackId, source, at, name = '') {
  const s = p.sources[source], c = {id: newId('c'), source, at: Math.max(0, Math.round(at)), offset: 0, length: s.frames, name};
  track(p, trackId).clips.push(c);
  return c;
}
// 放上新片段時，剪掉同一軌被蓋住的部分。
export function overwrite(p, trackId, clip) {
  const t = track(p, trackId), a = clip.at, b = clip.at + clip.length, keep = [];
  for (const c of t.clips) {
    if (c === clip) continue;
    const s = c.at, e = c.at + c.length;
    if (e <= a || s >= b) { keep.push(c); continue; }
    if (s < a) keep.push({...c, length: a - s});
    if (e > b) keep.push({...c, id: s < a ? newId('c') : c.id, at: b, offset: c.offset + (b - s), length: e - b});
  }
  t.clips = [...keep.filter(c => c.length >= 1), clip];
}

// 多次錄音（take）：t.takes 收著每次錄到的，成品 t.clips 是從裡面挑出來的複本。
const shift = c => c.at - c.offset, end = c => c.at + c.length, over = (c, a, b) => c.at < b && end(c) > a;
const inTake = (k, c) => k.source === c.source && shift(k) === shift(c);
// 任何動作要蓋掉成品的一段之前都先走這裡：那段聲音還沒收進清單，就先收好。
function shelve(t, a, b) {
  for (const c of t.clips) {
    if (!over(c, a, b)) continue;
    const k = (t.takes ??= []).find(k => inTake(k, c));
    if (!k) { const {id, mute, solo, ...rest} = c; t.takes.push({...rest, id: newId('k')}); continue; }
    // 同一次錄音被剪成好幾段：併回同一個
    const from = Math.min(k.at, c.at), to = Math.max(end(k), end(c));
    k.offset -= k.at - from; k.at = from; k.length = to - from;
    // 記下成品裡調過的增益，換走再換回來才不會不見
    const {gain} = t.clips.filter(x => inTake(k, x)).reduce((m, x) => x.length > m.length ? x : m);
    if (gain) k.gain = gain; else delete k.gain;
  }
}
// 剛錄好或匯入的 clip 放進成品；這軌重複錄過的都留在清單。
export function placeTake(p, trackId, clip, keep = true) {
  const t = track(p, trackId), a = clip.at, b = end(clip);
  if (t.kind === 'vocal' && (keep || t.takes)) {
    const rest = t.clips; t.clips = rest.filter(c => c !== clip);
    shelve(t, a, b);
    t.clips = rest;
    if (t.takes) { const {id, mute, solo, ...copy} = clip; t.takes.push({...copy, id: newId('k')}); }
  }
  overwrite(p, trackId, clip);
}
export const findTake = (p, id) => { for (const t of p.tracks) { const take = t.takes?.find(k => k.id === id); if (take) return {track: t, take}; } return null; };
// 成品的 from–to 改用這次錄音；不給範圍就整段用。
export function useTake(p, takeId, from = 0, to = MAX_END) {
  const f = findTake(p, takeId);
  if (!f) return false;
  const {track: t, take: k} = f, a = Math.max(k.at, Math.round(from)), b = Math.min(end(k), Math.round(to));
  if (b - a < MIN) return false;
  const now = t.clips.filter(c => over(c, a, b));
  if (now.length === 1 && inTake(k, now[0]) && now[0].at <= a && end(now[0]) >= b) return false; // 已經是它
  shelve(t, a, b);
  const gain = (t.clips.find(c => inTake(k, c)) ?? k).gain;
  const clip = {id: newId('c'), source: k.source, at: a, offset: k.offset + a - k.at, length: b - a, name: k.name, ...(gain ? {gain} : {})};
  overwrite(p, t.id, clip);
  // 換過去又換回來要接回一整段
  const same = (x, y) => joined(x, y) && !x.mute === !y.mute && !x.solo === !y.solo, free = x => !t.clips.some(c => c !== x && over(c, x.at, end(x)));
  const left = t.clips.find(c => same(c, clip)), right = t.clips.find(c => same(clip, c));
  if (left && free(left)) { clip.at = left.at; clip.offset = left.offset; clip.length += left.length; t.clips = t.clips.filter(c => c !== left); }
  if (right && free(right)) { clip.length += right.length; t.clips = t.clips.filter(c => c !== right); }
  return clip;
}
// 這次錄音在成品裡用了哪幾段：[{from, to, moved}]。片段移動過就對不上原位置。
export function takeUse(t, k) {
  return t.clips.filter(c => c.source === k.source).map(c => ({from: c.at, to: end(c), moved: shift(c) !== shift(k)}));
}
// 只從清單拿掉，成品用到的留著。
export function removeTake(p, takeId) {
  const f = findTake(p, takeId);
  if (!f) return false;
  f.track.takes = f.track.takes.filter(k => k !== f.take);
}
// 整首成品都沒用到的錄音。
export function spareTakes(p) {
  const used = new Set(p.tracks.flatMap(t => t.clips.map(c => c.source)));
  return p.tracks.flatMap(t => (t.takes ?? []).filter(k => !used.has(k.source)));
}
export function clearSpare(p) {
  const spare = new Set(spareTakes(p));
  if (!spare.size) return false;
  for (const t of p.tracks) if (t.takes) t.takes = t.takes.filter(k => !spare.has(k));
}
// 首尾相接的兩段，拖接點時一起動，中間不會空掉。
export function seamAt(t, clip, side) {
  const x = side === 'start' ? clip.at : end(clip);
  const other = t.clips.find(c => c !== clip && (side === 'start' ? end(c) : c.at) === x);
  return other ? side === 'start' ? {left: other, right: clip} : {left: clip, right: other} : null;
}
export function moveSeam(p, leftId, rightId, frame) {
  const l = findClip(p, leftId)?.clip, r = findClip(p, rightId)?.clip;
  if (!l || !r || end(l) !== r.at) return false;
  const lo = Math.max(l.at + MIN, shift(r)), hi = Math.min(end(r) - MIN, shift(l) + p.sources[l.source].frames);
  const x = Math.max(lo, Math.min(hi, Math.round(frame))), d = x - r.at;
  if (lo > hi || !d) return false;
  l.length += d; r.at += d; r.offset += d; r.length -= d;
}
export function moveClip(p, clipId, at, trackId = null) {
  const f = findClip(p, clipId);
  if (!f) return false;
  f.clip.at = Math.max(0, Math.round(at));
  if (trackId && trackId !== f.track.id) {
    const to = track(p, trackId);
    if (!to) return false;
    f.track.clips = f.track.clips.filter(c => c !== f.clip);
    to.clips.push(f.clip);
  }
}
export function splitClip(p, clipId, frame) {
  const f = findClip(p, clipId);
  if (!f) return false;
  const c = f.clip, k = Math.round(frame) - c.at;
  if (k < MIN || c.length - k < MIN) return false;
  const right = {...c, id: newId('c'), at: c.at + k, offset: c.offset + k, length: c.length - k};
  c.length = k;
  f.track.clips.splice(f.track.clips.indexOf(c) + 1, 0, right);
  return right;
}
// 修剪只改範圍，音檔不動，拉回去就恢復。
export function trimClip(p, clipId, side, frame) {
  const f = findClip(p, clipId);
  if (!f) return false;
  const c = f.clip, total = p.sources[c.source].frames, x = Math.round(frame);
  if (side === 'start') {
    const start = Math.max(c.at - c.offset, Math.min(c.at + c.length - MIN, x));
    const d = start - c.at;
    c.at += d; c.offset += d; c.length -= d;
  } else {
    c.length = Math.max(MIN, Math.min(total - c.offset, x - c.at));
  }
  if (c.at < 0) { c.offset -= c.at; c.length += c.at; c.at = 0; }
}
// 預設值不留欄位；沒改變時回傳 false，不記進復原。
export function setClip(p, clipId, key, value) {
  const c = findClip(p, clipId)?.clip;
  if (!c || (c[key] ?? 0) == value) return false;
  if (value) c[key] = value; else delete c[key];
}
// 獨奏蓋過靜音，所以按靜音要先退出獨奏。
export function toggleClipMute(p, clipId) {
  const c = findClip(p, clipId)?.clip;
  if (!c) return false;
  if (c.solo) { delete c.solo; c.mute = true; } else if (c.mute) delete c.mute; else c.mute = true;
}
// 新錄或匯入時用，不然新片段會聽不到。
export function unsoloClips(p) { let any = false; for (const t of p.tracks) for (const c of t.clips) if (c.solo) { delete c.solo; any = true; } return any; }
export function deleteClip(p, clipId) {
  const f = findClip(p, clipId);
  if (!f) return false;
  f.track.clips = f.track.clips.filter(c => c !== f.clip);
}
export function addVocal(p) {
  const n = p.tracks.filter(t => t.kind === 'vocal').length;
  if (n >= MAX_VOCALS) return false;
  const t = vocalTrack(n);
  p.tracks.push(t);
  return t;
}
export function removeTrack(p, id) {
  const t = track(p, id);
  if (!t || t.kind === 'backing') return false;
  p.tracks = p.tracks.filter(x => x !== t);
}
export function setTrack(p, id, values) { Object.assign(track(p, id), values); }

// 工具鏈。除了 addTool，toolId 都是 keyOf 的值，分得出同款的第幾個。
const tool = (p, id, toolId) => track(p, id).chain.find(s => keyOf(s) === toolId);
// 同款的第一個不寫 key，第二個起是 glue-2、glue-3…
function freeKey(chain, id) {
  const used = new Set(chain.map(keyOf));
  if (!used.has(id)) return {};
  let n = 2; while (used.has(`${id}-${n}`)) ++n;
  return {key: `${id}-${n}`};
}
// input：這軌錄音量到的輸入增益（dB），每次套用都重量。使用者自己定的（inputSet）不動；
// 舊專案的自動增益也不動，聲音才不會變。
export function applyPreset(p, id, name, input = null) {
  const t = track(p, id);
  if (input !== null && !t.inputSet && (!t.chain.length || t.input !== undefined)) { t.input = input; t.inputAuto = true; } // inputAuto：量來的，換成新的錄音要重量
  t.chain = presetChain(name); t.preset = name; t.bypassAll = false;
  t.open = t.chain.some(s => s.id === 'eq') ? 'eq' : t.chain[0]?.id ?? null;
}
export function toggleTool(p, id, toolId) { const s = tool(p, id, toolId); s.on = !s.on; track(p, id).preset = null; }
export function setParam(p, id, toolId, key, value) { tool(p, id, toolId).values[key] = value; track(p, id).preset = null; }
export function resetTool(p, id, toolId) { const s = tool(p, id, toolId); s.values = fresh(s.id); delete s.auto; track(p, id).preset = null; }
export function addTool(p, id, toolId, at = null) {
  const t = track(p, id);
  if (t.chain.length >= MAX_FX) return false;
  if (!t.chain.length && t.input === undefined) t.input = 0; // 自己加效果器：門檻直接對應檔案的 dBFS
  const s = {...slot(toolId), ...freeKey(t.chain, toolId)};
  t.chain.splice(at ?? t.chain.length, 0, s);
  t.open = keyOf(s); t.preset = null;
}
// 複製一個放在它後面，設定和開關都一樣。
export function copyTool(p, id, toolId) {
  const t = track(p, id), i = t.chain.findIndex(s => keyOf(s) === toolId);
  if (i < 0 || t.chain.length >= MAX_FX) return false;
  const {id: kind, on, values, auto} = t.chain[i], s = {id: kind, on, values: {...values}, ...(auto ? {auto: structuredClone(auto)} : {}), ...freeKey(t.chain, kind)};
  t.chain.splice(i + 1, 0, s); t.open = keyOf(s); t.preset = null;
}
export function removeTool(p, id, toolId) {
  const t = track(p, id), i = t.chain.findIndex(s => keyOf(s) === toolId);
  if (i < 0) return false;
  t.chain.splice(i, 1);
  if (!t.chain.length && !t.inputSet) { delete t.input; delete t.inputAuto; }
  if (t.open === toolId) { const s = t.chain[Math.min(i, t.chain.length - 1)]; t.open = s ? keyOf(s) : null; }
  t.preset = null;
}
export function moveTool(p, id, from, to) {
  const t = track(p, id);
  if (from === to || from < 0 || to < 0 || from >= t.chain.length || to >= t.chain.length) return false;
  const [s] = t.chain.splice(from, 1);
  t.chain.splice(to, 0, s);
  t.preset = null;
}
// 整軌挪一點點，補手機錄音慢半拍用。先動音檔裡的起點，不夠了才移片段。
// 收著的錄音要一起挪，之後換進來才對得上。
export function nudgeTrack(p, id, frames) {
  const d = Math.round(frames);
  for (const c of track(p, id).clips) {
    const total = p.sources[c.source].frames, offset = Math.min(total - MIN, c.offset - d);
    if (offset < 0) { c.at -= offset; c.offset = 0; } else c.offset = offset;
    c.length = Math.min(c.length, total - c.offset);
  }
  for (const k of track(p, id).takes ?? []) {
    k.at += d;
    if (k.at < 0) { k.offset -= k.at; k.length += k.at; k.at = 0; }
    k.length = Math.min(k.length, MAX_END - k.at);
  }
  if (track(p, id).takes) track(p, id).takes = track(p, id).takes.filter(k => k.length >= MIN);
  // 曲線是對著歌聲畫的，整軌移動時一起走
  for (const key of automated(track(p, id))) {
    const a = autoOf(track(p, id), key), pts = a.points.map(([f, v]) => [f + d, v]), cut = pts.filter(x => x[0] >= 0);
    setAuto(p, id, key, pts[0][0] < 0 && cut[0]?.[0] !== 0 ? [[0, valueAt(a.points, a.q, -d)], ...cut] : cut);
  }
}

// ===== 自動化與殘響送出 =====
// key：'vol'、'pan'、'send'，或 '效果器/參數'（效果器是 keyOf 的值）。
export function autoOf(t, key) {
  const [slotKey, param] = key.includes('/') ? key.split('/') : [null, key], s = slotKey && t.chain.find(x => keyOf(x) === slotKey);
  if (slotKey && !s) return null;
  const q = spec(s?.id, param), on = s ?? t;
  return q ? {q, slot: s ?? null, param, points: on.auto?.[param] ?? [], base: s ? s.values[param] : t[param] ?? q.def, on} : null;
}
export const automated = t => [...Object.keys(t.auto ?? {}), ...t.chain.flatMap(s => Object.keys(s.auto ?? {}).map(k => `${keyOf(s)}/${k}`))];
// 推桿加減 d dB；有音量曲線就整條一起移。
export function shiftVol(p, id, d) {
  const t = track(p, id), to = v => Math.max(-60, Math.min(12, Math.round((v + d) * 10) / 10));
  t.vol = to(t.vol); if (t.auto?.vol) t.auto.vol = t.auto.vol.map(([f, v]) => [f, v <= -60 ? v : to(v)]);
}
// 空的就是拿掉自動化，留下 base（沒給就維持原本的固定值）。
export function setAuto(p, id, key, points, base) {
  const a = autoOf(track(p, id), key);
  if (!a) return false;
  const fit = v => Math.max(a.q.min, Math.min(a.q.max, v)), seen = new Map();
  for (const [f, v] of points) seen.set(Math.max(0, Math.min(MAX_END, Math.round(f))), fit(v));
  const list = [...seen].sort((x, y) => x[0] - y[0]);
  if (list.length > MAX_POINTS) return false;
  if (list.length) (a.on.auto ??= {})[a.param] = list; else if (a.on.auto) { delete a.on.auto[a.param]; if (!Object.keys(a.on.auto).length) delete a.on.auto; }
  if (base !== undefined) { if (a.slot) a.slot.values[a.param] = fit(base); else a.on[a.param] = fit(base); }
  if (key === 'send' && list.length) p.reverb ??= freshReverb();
}
export function setSend(p, id, v) {
  const t = track(p, id);
  if (v <= SEND_OFF) { delete t.send; if (!anySend(p) && JSON.stringify(p.reverb) === JSON.stringify(freshReverb())) delete p.reverb; } else { t.send = Math.min(MIX.send.max, v); p.reverb ??= freshReverb(); }
}
// 換空間：音量和開關照舊。
export function setRoom(p, name) { const old = p.reverb ?? freshReverb(); p.reverb = {...room(name), on: old.on, vol: old.vol}; }
export function setReverb(p, values) { const r = p.reverb ??= freshReverb(); for (const [k, v] of Object.entries(values)) if (k === 'on' || k === 'vol') r[k] = v; else { r.values[k] = v; r.room = null; } }
export const anySend = p => p.tracks.some(sends);
