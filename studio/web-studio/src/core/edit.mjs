// SPDX-License-Identifier: AGPL-3.0-only
// 剪輯動作，直接改 Doc.change 給的專案複本。
import {newId, findClip, track, vocalTrack, slot, presetChain, MAX_VOCALS} from './project.mjs';
import {defaults} from './tools.mjs';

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

// 工具鏈
const tool = (p, id, toolId) => track(p, id).chain.find(s => s.id === toolId);
export function applyPreset(p, id, name) {
  const t = track(p, id);
  t.chain = presetChain(name); t.preset = name; t.bypassAll = false;
  t.open = t.chain.some(s => s.id === 'eq') ? 'eq' : t.chain[0]?.id ?? null;
}
export function toggleTool(p, id, toolId) { const s = tool(p, id, toolId); s.on = !s.on; track(p, id).preset = null; }
export function setParam(p, id, toolId, key, value) { tool(p, id, toolId).values[key] = value; track(p, id).preset = null; }
export function resetTool(p, id, toolId) { tool(p, id, toolId).values = defaults(toolId); track(p, id).preset = null; }
export function addTool(p, id, toolId, at = null) {
  const t = track(p, id);
  if (t.chain.some(s => s.id === toolId)) return false;
  t.chain.splice(at ?? t.chain.length, 0, slot(toolId));
  t.open = toolId; t.preset = null;
}
export function removeTool(p, id, toolId) {
  const t = track(p, id), i = t.chain.findIndex(s => s.id === toolId);
  if (i < 0) return false;
  t.chain.splice(i, 1);
  if (t.open === toolId) t.open = t.chain[Math.min(i, t.chain.length - 1)]?.id ?? null;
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
export function nudgeTrack(p, id, frames) {
  const d = Math.round(frames);
  for (const c of track(p, id).clips) {
    const total = p.sources[c.source].frames, offset = Math.min(total - MIN, c.offset - d);
    if (offset < 0) { c.at -= offset; c.offset = 0; } else c.offset = offset;
    c.length = Math.min(c.length, total - c.offset);
  }
}
