// SPDX-License-Identifier: AGPL-3.0-only
// 專案檔格式 v1 到 v5（見 FORMAT.md）。純資料與檢查，不碰瀏覽器。
import {TOOLS, ORDER, keyOf, defaults, fresh, modern, PRESETS} from './tools.mjs';
import {MIX, MAX_POINTS, ROOM_ORDER, ROOM_PARAMS, spec} from './automation.mjs';

export const FORMAT = 'scissorsound-studio-project', VERSION = 5, RATE = 48000, MAX_VOCALS = 4, MAX_FX = 16; // MAX_FX：每軌效果器上限，一個就是一份核心
export const COLORS = [['#CFE9F2', '#1F6F86'], ['#D3EDE4', '#22766A'], ['#DDE1F4', '#4A5A9C'], ['#F4E6C8', '#8A6426']];
export const BACKING_COLOR = ['#E3E8EE', '#516879'];

let counter = 0;
export const newId = prefix => `${prefix}${Date.now().toString(36)}${(++counter).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

export function emptyProject(name = '') {
  return {
    format: FORMAT, version: 1, name, rate: RATE, bpm: 120, beatsPerBar: 4, countIn: 1, metronome: true, snap: true,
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
export const slot = (id, on = true, set = null) => ({id, on, values: set ? modern(id, {...defaults(id), ...set}) : fresh(id)});
// 只放情境用到的工具，順序照預設排法，數值沿用 tools.mjs。
export const presetChain = name => ORDER.filter(id => PRESETS[name].on.includes(id)).map(id => slot(id, true, PRESETS[name].set[id] ?? {}));

const fail = why => { throw new Error(`專案檔損壞：${why}`); };
const num = (v, what, lo = -Infinity, hi = Infinity) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) fail(what); };
const int = (v, what, lo = 0, hi = MAX_FRAMES) => { if (!Number.isInteger(v) || v < lo || v > hi) fail(what); };
// 專案檔可能是別人給的：編號和顏色會進到畫面，只收固定格式；長度設上限，免得算到當掉。
// 每軌 15 分鐘立體聲就要 346 MB。
export const GAIN_MIN = -60, GAIN_MAX = 24; // 片段增益（dB）
export const MAX_END = 15 * 60 * RATE, MAX_FRAMES = 20 * 60 * RATE;
const code = (v, what) => { if (typeof v !== 'string' || !/^[\w-]{1,64}$/.test(v)) fail(what); };
const color = (v, what) => { if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) fail(what); };
const words = (v, what) => { if (v !== undefined && (typeof v !== 'string' || v.length > 300)) fail(what); };

const flag = (v, what) => { if (typeof v !== 'boolean') fail(what); };

// 自動化：只收認得的參數，點要由前到後、值在範圍內。
function curves(auto, tool, what) {
  if (!auto || typeof auto !== 'object' || Array.isArray(auto)) fail(what);
  for (const [id, pts] of Object.entries(auto)) {
    const q = (tool || Object.hasOwn(MIX, id)) && spec(tool, id);
    if (!q || !Array.isArray(pts) || !pts.length || pts.length > MAX_POINTS) fail(`${what} ${id}`);
    let last = -1;
    for (const x of pts) { if (!Array.isArray(x) || x.length !== 2) fail(`${what} ${id}`); int(x[0], `${what} ${id}`, last + 1); num(x[1], `${what} ${id}`, q.min, q.max); last = x[0]; }
  }
}

// 讀進來的專案一律先檢查，不對就當作損壞。
export function check(p) {
  if (!p || typeof p !== 'object') fail('不是物件');
  if (p.format !== FORMAT) fail('格式名稱不對');
  if (![1, 2, 3, 4, VERSION].includes(p.version)) fail(`版本 ${p.version} 不支援`);
  if (p.rate !== RATE) fail('取樣率');
  words(p.name, '專案名稱');
  num(p.bpm, 'bpm', 30, 300); int(p.beatsPerBar, 'beatsPerBar', 1, 32); int(p.countIn, 'countIn', 0, 8); num(p.latencyMs, 'latencyMs', -1000, 1000);
  for (const k of ['metronome', 'snap', 'limiter']) flag(p[k], k);
  if (p.click !== undefined && p.click !== 'tick' && p.click !== 'chime') fail('節拍聲');
  if (p.reverb !== undefined) {
    const r = p.reverb;
    if (!r || typeof r !== 'object' || p.version < 5) fail('殘響回送');
    flag(r.on, '殘響回送'); num(r.vol, '殘響回送音量', -60, 12);
    if (r.room !== null && !ROOM_ORDER.includes(r.room)) fail('殘響空間');
    for (const id of ROOM_PARAMS) { const q = TOOLS.space.params.find(x => x.id === id); num(r.values?.[id], `殘響 ${id}`, q.min, q.max); }
  }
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
    if (t.input !== undefined) { num(t.input, '輸入增益', -40, 60); for (const k of ['inputSet', 'inputAuto']) if (t[k] !== undefined) flag(t[k], k); if (p.version < 3) fail('輸入增益'); }
    if (t.send !== undefined) num(t.send, '送出量', MIX.send.min, MIX.send.max);
    if (t.auto !== undefined) curves(t.auto, null, '自動化');
    if (p.version < 5 && (t.send !== undefined || t.auto !== undefined || t.chain?.some?.(s => s?.auto !== undefined))) fail('自動化');
    if (t.nudge !== undefined) num(t.nudge, '對拍', -10000, 10000);
    if (t.recorded !== undefined) flag(t.recorded, '錄音軌');
    if (!Array.isArray(t.chain) || !Array.isArray(t.clips)) fail('音軌內容');
    const tools = new Set(), kinds = new Set();
    if (t.chain.length > MAX_FX) fail('效果器太多');
    for (const s of t.chain) {
      const key = s && keyOf(s);
      if (!s || !Object.hasOwn(TOOLS, s.id) || tools.has(key) || s.key !== undefined && (typeof s.key !== 'string' || !new RegExp(`^${s.id}-(?:[2-9]|[1-9]\\d{1,3})$`).test(s.key))) fail(`工具 ${s?.id}`);
      if (kinds.has(s.id) && p.version < 4) fail(`工具 ${s.id} 重複`);
      tools.add(key); kinds.add(s.id); flag(s.on, `${s.id} 開關`);
      for (const q of TOOLS[s.id].params) num(s.values?.[q.id], `${s.id}.${q.id}`, q.min, q.max);
      if (s.auto !== undefined) curves(s.auto, s.id, `${s.id} 自動化`);
    }
    if (t.takes !== undefined && (t.kind !== 'vocal' || !Array.isArray(t.takes) || p.version < 2)) fail('錄音清單');
    for (const c of [...t.clips, ...t.takes ?? []]) {
      code(c.id, '片段編號'); words(c.name, '片段名稱');
      if (clipIds.has(c.id)) fail('片段編號重複');
      if (clipIds.size > 5000) fail('片段太多');
      clipIds.add(c.id);
      const s = p.sources[c.source];
      if (!s) fail(`片段指到不存在的音檔 ${c.source}`);
      int(c.at, '片段位置'); int(c.offset, '片段起點'); int(c.length, '片段長度', 1);
      if (c.gain !== undefined) num(c.gain, '片段增益', GAIN_MIN, GAIN_MAX);
      for (const k of ['mute', 'solo']) if (c[k] !== undefined) flag(c[k], `片段 ${k}`);
      if (c.offset + c.length > s.frames) fail('片段超出音檔');
      if (c.at + c.length > MAX_END) throw Object.assign(new Error('超過 15 分鐘'), {code: 'long'});
    }
  }
  return p;
}

// 比這一版新的格式不是壞掉，只是不該碰。
export function isNewer(json) {
  const p = typeof json === 'string' ? JSON.parse(json) : json;
  return p?.format === FORMAT && (p.version > VERSION || (Array.isArray(p.tracks) && (p.tracks.filter(t => t?.kind === 'vocal').length > MAX_VOCALS || p.tracks.some(t => t?.chain?.length > MAX_FX))));
}
// 有保留的錄音才寫成 v2：舊版不認得它們，存檔時會把音檔當成沒人用而刪掉，所以要讓舊版拒絕打開。
export function stamp(p) {
  for (const t of p.tracks) if (t.takes && !t.takes.length) delete t.takes;
  for (const t of p.tracks) {
    for (const x of [t, ...t.chain]) if (x.auto) { for (const k of Object.keys(x.auto)) if (!x.auto[k]?.length) delete x.auto[k]; if (!Object.keys(x.auto).length) delete x.auto; }
    if (t.send !== undefined && t.send <= MIX.send.min) delete t.send;
  }
  // 效果器多了舊版核心不認得的參數，所以有效果器就是 v3。
  // 同款放兩個以上，v3 會當成檔案壞掉，所以是 v4。
  // 自動化和殘響回送是 v5：舊版會默默丟掉。
  p.version = p.reverb || p.tracks.some(t => t.send !== undefined || t.auto || t.chain.some(s => s.auto)) ? 5 : p.tracks.some(t => new Set(t.chain.map(s => s.id)).size < t.chain.length) ? 4 : p.tracks.some(t => t.chain.length || t.input !== undefined) ? 3 : p.tracks.some(t => t.takes) ? 2 : 1;
  return p;
}
// 先補齊預設值再檢查。
export function migrate(json) {
  const p = typeof json === 'string' ? JSON.parse(json) : json;
  if (p?.format === FORMAT && [1, 2, 3, 4, VERSION].includes(p.version)) {
    // 舊版沒有的參數補上預設值，再換算成照實的數字。
    if (p.version < 3 && Array.isArray(p.tracks)) for (const t of p.tracks) if (Array.isArray(t?.chain)) for (const s of t.chain) if (TOOLS[s?.id] && s.values && typeof s.values === 'object') s.values = modern(s.id, {...defaults(s.id), ...s.values});
    return check(p);
  }
  fail(`不認得的格式 ${p?.format} v${p?.version}`);
}

// 片段獨奏：範圍是整個專案，蓋過片段靜音；軌道的靜音與獨奏另外算。
export const soloing = p => p.tracks.some(t => t.clips.some(c => c.solo));
export const clipHeard = (c, solo) => solo ? !!c.solo : !c.mute;
// 只留出聲的片段；被拿開的底下那段會露出來。
export function heard(t, p) { const solo = soloing(p); return {...t, clips: t.clips.filter(c => clipHeard(c, solo))}; }
// 保留的錄音也算有在用，不然存檔時會被當成垃圾刪掉。
export const usedSources = p => new Set(p.tracks.flatMap(t => [...t.clips, ...t.takes ?? []].map(c => c.source)));
export const clipEnd = c => c.at + c.length;
export const projectFrames = p => Math.max(0, ...p.tracks.flatMap(t => t.clips.map(clipEnd)));
export const track = (p, id) => p.tracks.find(t => t.id === id);
export function findClip(p, clipId) {
  for (const t of p.tracks) { const c = t.clips.find(x => x.id === clipId); if (c) return {track: t, clip: c}; }
  return null;
}
