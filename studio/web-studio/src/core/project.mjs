// SPDX-License-Identifier: AGPL-3.0-only
// 專案檔格式 v1（說明見 FORMAT.md）。這裡只有純資料與檢查，不碰瀏覽器，桌機版可以原封不動沿用。
import {TOOLS, ORDER, defaults, PRESETS} from './tools.mjs';

export const FORMAT = 'scissorsound-studio-project', VERSION = 1, RATE = 48000, MAX_VOCALS = 4;
export const COLORS = [['#CFE9F2', '#1F6F86'], ['#D3EDE4', '#22766A'], ['#DDE1F4', '#4A5A9C'], ['#F4E6C8', '#8A6426']];
export const BACKING_COLOR = ['#E3E8EE', '#516879'];

let counter = 0;
export const newId = prefix => `${prefix}${Date.now().toString(36)}${(++counter).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

export function emptyProject(name = '') {
  return {
    format: FORMAT, version: VERSION, name, rate: RATE, bpm: 120, beatsPerBar: 4, countIn: 1, metronome: true, snap: true,
    latencyMs: 0, limiter: true,
    tracks: [backingTrack(), vocalTrack(0)],
    sources: {}
  };
}
export function backingTrack() {
  return {id: 'backing', kind: 'backing', name: '', color: BACKING_COLOR[0], wave: BACKING_COLOR[1], vol: 0, pan: 0, mute: false, solo: false, arm: false, bypassAll: false, preset: null, open: null, chain: [], clips: []};
}
export function vocalTrack(n) {
  const [color, wave] = COLORS[n % COLORS.length];
  return {id: newId('v'), kind: 'vocal', name: '', color, wave, vol: 0, pan: 0, mute: false, solo: false, arm: n === 0, bypassAll: false, preset: null, open: null, chain: [], clips: []};
}
export const slot = (id, on = true, set = {}) => ({id, on, values: {...defaults(id), ...set}});
// 一鍵情境換成這軌的鏈：只放情境用到的工具，順序照預設排法，數值沿用 tools.mjs（和 /try/ 完全一樣）。
export const presetChain = name => ORDER.filter(id => PRESETS[name].on.includes(id)).map(id => slot(id, true, PRESETS[name].set[id]));

const fail = why => { throw new Error(`專案檔損壞：${why}`); };
const num = (v, what, lo = -Infinity, hi = Infinity) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) fail(what); };
const int = (v, what, lo = 0, hi = MAX_FRAMES) => { if (!Number.isInteger(v) || v < lo || v > hi) fail(what); };
// 專案檔可能是別人給的：編號和顏色會進到畫面，只收固定格式；長度設上限，免得時間軸算到當掉。
// 每軌都是從 0 開始的一整條，15 分鐘立體聲就要 346 MB。
export const MAX_END = 15 * 60 * RATE, MAX_FRAMES = 20 * 60 * RATE;
const code = (v, what) => { if (typeof v !== 'string' || !/^[\w-]{1,64}$/.test(v)) fail(what); };
const color = (v, what) => { if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) fail(what); };
const words = (v, what) => { if (v !== undefined && (typeof v !== 'string' || v.length > 300)) fail(what); };

const flag = (v, what) => { if (typeof v !== 'boolean') fail(what); };

// 讀進來的專案一律先過這關：格式不對、數字壞掉、片段指到不存在的音檔，都當作損壞，不硬開。
export function check(p) {
  if (!p || typeof p !== 'object') fail('不是物件');
  if (p.format !== FORMAT) fail('格式名稱不對');
  if (p.version !== VERSION) fail(`版本 ${p.version} 不支援`);
  if (p.rate !== RATE) fail('取樣率');
  words(p.name, '專案名稱');
  num(p.bpm, 'bpm', 30, 300); int(p.beatsPerBar, 'beatsPerBar', 1, 32); int(p.countIn, 'countIn', 0, 8); num(p.latencyMs, 'latencyMs', -1000, 1000);
  for (const k of ['metronome', 'snap', 'limiter']) flag(p[k], k);
  if (p.click !== undefined && p.click !== 'tick' && p.click !== 'chime') fail('節拍聲');
  if (!p.sources || typeof p.sources !== 'object') fail('sources');
  for (const [id, s] of Object.entries(p.sources)) {
    code(id, '音檔編號'); words(s.name, '音檔名稱');
    int(s.frames, '音檔長度', 1);
    if (s.channels !== 1 && s.channels !== 2) fail(`音檔 ${id} 聲道`);
  }
  if (!Array.isArray(p.tracks) || !p.tracks.length) fail('tracks');
  const ids = new Set();
  if (p.tracks.filter(t => t.kind === 'backing').length !== 1) fail('伴奏軌要剛好一條');
  if (p.tracks.filter(t => t.kind === 'vocal').length > MAX_VOCALS) fail('人聲軌太多');
  const clipIds = new Set();
  for (const t of p.tracks) {
    code(t.id, '音軌編號'); color(t.color, '音軌顏色'); color(t.wave, '音軌顏色'); words(t.name, '音軌名稱');
    if (ids.has(t.id)) fail('音軌編號重複');
    ids.add(t.id);
    if (t.kind !== 'backing' && t.kind !== 'vocal') fail('音軌種類');
    num(t.vol, '音量', -60, 12); num(t.pan, '聲像', -1, 1);
    for (const k of ['mute', 'solo', 'arm', 'bypassAll']) flag(t[k], k);
    if (t.nudge !== undefined) num(t.nudge, '對拍', -10000, 10000);
    if (t.recorded !== undefined) flag(t.recorded, '錄音軌');
    if (!Array.isArray(t.chain) || !Array.isArray(t.clips)) fail('音軌內容');
    const tools = new Set();
    for (const s of t.chain) {
      if (!TOOLS[s.id] || tools.has(s.id)) fail(`工具 ${s.id}`);
      tools.add(s.id); flag(s.on, `${s.id} 開關`);
      for (const q of TOOLS[s.id].params) num(s.values?.[q.id], `${s.id}.${q.id}`, q.min, q.max);
    }
    for (const c of t.clips) {
      code(c.id, '片段編號'); words(c.name, '片段名稱');
      if (clipIds.has(c.id)) fail('片段編號重複');
      if (clipIds.size > 5000) fail('片段太多');
      clipIds.add(c.id);
      const s = p.sources[c.source];
      if (!s) fail(`片段指到不存在的音檔 ${c.source}`);
      int(c.at, '片段位置'); int(c.offset, '片段起點'); int(c.length, '片段長度', 1);
      if (c.offset + c.length > s.frames) fail('片段超出音檔');
      if (c.at + c.length > MAX_END) throw Object.assign(new Error('超過 15 分鐘'), {code: 'long'});
    }
  }
  return p;
}

// 是我們的格式、但比這一版新（版本號較大，或音軌比這版允許的多）：不是壞掉，只是這版不該碰。
export function isNewer(json) {
  const p = typeof json === 'string' ? JSON.parse(json) : json;
  return p?.format === FORMAT && (p.version > VERSION || (Array.isArray(p.tracks) && p.tracks.filter(t => t?.kind === 'vocal').length > MAX_VOCALS));
}
// 舊版或手改過的檔案，先補齊預設值再檢查。目前只有 v1，留著這個入口給之後的版本。
export function migrate(json) {
  const p = typeof json === 'string' ? JSON.parse(json) : json;
  if (p?.format === FORMAT && p.version === VERSION) return check(p);
  fail(`不認得的格式 ${p?.format} v${p?.version}`);
}

export const usedSources = p => new Set(p.tracks.flatMap(t => t.clips.map(c => c.source)));
export const clipEnd = c => c.at + c.length;
export const projectFrames = p => Math.max(0, ...p.tracks.flatMap(t => t.clips.map(clipEnd)));
export const track = (p, id) => p.tracks.find(t => t.id === id);
export function findClip(p, clipId) {
  for (const t of p.tracks) { const c = t.clips.find(x => x.id === clipId); if (c) return {track: t, clip: c}; }
  return null;
}
