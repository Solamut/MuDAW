// SPDX-License-Identifier: AGPL-3.0-only
// 自動化：t.auto = {vol | pan | send: 點}，效果器是 s.auto = {參數: 點}。
// 點是 [[時間軸樣本, 值], …]，由前到後。點和點之間走直線，第一點以前、最後一點以後維持不變。
// 「直線」是指畫面上的高度（音量像推桿、頻率用對數），看到的線就是聽到的。
import {TOOLS, defaults} from './tools.mjs';

export const MAX_POINTS = 1000;
export const SEND_OFF = -60;
// 混音的三種：範圍、沒有設定時的值。
export const MIX = {
  vol: {id: 'vol', min: -60, max: 12, def: 0, step: .1, unit: 'dB', type: 'fader'},
  pan: {id: 'pan', min: -1, max: 1, def: 0, step: .02, unit: '', type: 'range'},
  send: {id: 'send', min: SEND_OFF, max: 12, def: SEND_OFF, step: .1, unit: 'dB', type: 'fader'}
};
// 會重建核心、改延遲或一格一格跳的參數不開放；降噪、去回音、修音看的是整段，也不開放。
const SKIP = {glue: ['precomp', 'amount', 'mix', 'rms'], ess: ['freq'], space: ['distance', 'predelay', 'size'], push: ['key']};
const RIDES = new Set(['ride', 'eq', 'ess', 'glue', 'space', 'push']);
export const rideable = id => RIDES.has(id) ? TOOLS[id].params.filter(p => (p.type === 'range' || p.type === 'log') && !SKIP[id]?.includes(p.id)) : [];
export const spec = (tool, param) => tool ? rideable(tool).find(p => p.id === param) : MIX[param];

// 值 ↔ 高度（0 到 1）。
export function height(q, v) {
  if (q.type === 'log') return Math.log(v / q.min) / Math.log(q.max / q.min);
  const u = (v - q.min) / (q.max - q.min);
  return q.type === 'fader' ? u * u : u;
}
export function level(q, h) {
  const u = Math.max(0, Math.min(1, h));
  if (q.type === 'log') return q.min * (q.max / q.min) ** u;
  return q.min + (q.max - q.min) * (q.type === 'fader' ? Math.sqrt(u) : u);
}
export function valueAt(points, q, frame) {
  let a = 0, b = points.length - 1;
  if (frame <= points[0][0]) return points[0][1];
  if (frame >= points[b][0]) return points[b][1];
  while (b - a > 1) { const c = (a + b) >> 1; if (points[c][0] <= frame) a = c; else b = c; }
  const [f0, v0] = points[a], [f1, v1] = points[b];
  if (v0 === v1) return v0;
  const h = height(q, v0);
  return level(q, h + (height(q, v1) - h) * (frame - f0) / (f1 - f0));
}
export const ridesAt = (tool, auto, frame) => Object.fromEntries(Object.entries(auto).map(([id, pts]) => [id, valueAt(pts, spec(tool, id), frame)]));
// 這個參數會走到的最大值，算尾巴和暖機長度用。
export const peakOf = (s, id) => s.auto?.[id] ? Math.max(...s.auto[id].map(x => x[1])) : (s.values ?? s.set)[id];

// 沿著時間軸改一款效果器的參數：值有變才送，錄音室的匯出和即時鏈共用。
export class Rider {
  constructor(tool, id, auto) { this.tool = tool; this.list = Object.entries(auto).map(([k, pts]) => ({at: tool.index(k), pts, q: spec(id, k), last: null})); }
  go(frame) { for (const r of this.list) { const v = valueAt(r.pts, r.q, frame); if (v !== r.last) { r.last = v; this.tool.call('set_param', this.tool.handle, r.at, v); } } }
}

// ===== 殘響回送：整首共用一條 =====
const ROOMS = {
  mist: {size: 34, decay: 1.3, brightness: 60, lowcut: 200, predelay: 18, width: 100, highcut: 20000},
  hall: {size: 62, decay: 2.4, brightness: 58, lowcut: 220, predelay: 32, width: 100, highcut: 20000},
  palace: {size: 82, decay: 3.8, brightness: 66, lowcut: 260, predelay: 52, width: 100, highcut: 20000},
  pool: {size: 48, decay: 2.9, brightness: 30, lowcut: 160, predelay: 26, width: 90, highcut: 9000}
};
export const ROOM_ORDER = Object.keys(ROOMS);
export const ROOM_PARAMS = ['size', 'decay', 'predelay', 'brightness', 'lowcut', 'highcut', 'width'];
export const room = name => ({on: true, vol: 0, room: name, values: {...ROOMS[name]}});
export const freshReverb = () => room('hall');
// 核心要的整組參數：只出殘響聲，不混原音。
export const reverbSet = r => ({...defaults('space'), ...r.values, direct: 1, wet: 0, dry: -60});
export const reverbTail = (r, rate) => Math.round(rate * (r.values.decay * 1.5 + r.values.predelay / 1000 + .5));
// 送出量：關掉是 0。
export const sendGain = v => v === undefined || v <= SEND_OFF ? 0 : 10 ** (v / 20);
export const sends = t => t.auto?.send ? t.auto.send.some(x => x[1] > SEND_OFF) : (t.send ?? SEND_OFF) > SEND_OFF;
// 有出聲的軌在送、回送開著，才需要載入殘響。
export function reverbUsed(p, tracks = null) {
  const solo = p.tracks.some(t => t.solo && !t.mute), list = tracks ?? p.tracks.filter(t => !t.mute && (!solo || t.solo));
  return p.reverb?.on && list.some(t => sends(t) && t.clips.length) ? p.reverb : null;
}
// 給混音器的那一份。
export const mixOf = t => ({vol: t.vol, pan: t.pan, ...(t.send === undefined ? {} : {send: t.send}), ...(t.auto && Object.keys(t.auto).length ? {auto: t.auto} : {})});
