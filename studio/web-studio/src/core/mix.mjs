// SPDX-License-Identifier: AGPL-3.0-only
// 播放和匯出共用這一份混音，
// 所以聽到的就是匯出的（測試逐樣本比對）。
import {load, Tool} from '../../../web/host.mjs';
import {MIX, valueAt, sendGain, reverbSet} from './automation.mjs';

export const CEILING_DB = -0.3, RELEASE_MS = 120;

// 循環接點：迄點前 5 ms 逐漸換成起點前的聲音，接回起點時剛好連續，不會啪一聲。
export const JOINT = 240;
export const blend = (k, loop) => k >= loop[1] - JOINT && k < loop[1] ? (k - loop[1] + JOINT + .5) / JOINT : 0;

// 單聲道用等功率（正中間 -3 dB），立體聲用平衡（正中間不變）。
export function gains(vol, pan, channels) {
  const g = 10 ** (vol / 20);
  if (channels === 1) { const a = (pan + 1) * Math.PI / 4; return [g * Math.cos(a), g * Math.sin(a)]; }
  return [g * Math.min(1, 1 - pan), g * Math.min(1, 1 + pan)];
}

// 蓋掉的範圍，頭尾各 96 個樣本淡出淡入。
function gateAt(gates, k) {
  let w = 1;
  for (const [s, e] of gates) if (k >= s && k < e) w *= Math.max(0, 1 - (k - s) / 96, 1 - (e - k) / 96);
  return w;
}

// 自動化每 64 個樣本算一次，中間走直線。格子對齊時間軸，所以和一次處理幾個樣本無關。
const GRID = 64;
const noLoop = {loop: null, back: 0};
function ride(t, from, n, {loop, back}) {
  const {p, channels, R} = t.ride, at = k => {
    const v = id => p.auto[id] ? valueAt(p.auto[id], MIX[id], k) : p[id], vol = v('vol'), g = vol <= -60 && p.auto.vol ? [0, 0] : gains(vol + (p.trim ?? 0), v('pan'), channels);
    return [...g, sendGain(v('send'))];
  };
  if (!R || R[0].length < n) t.ride.R = [0, 1, 2].map(() => new Float32Array(n));
  const out = t.ride.R, walk = (shift, put) => {
    let g = null, a, b;
    for (let i = 0; i < n; ++i) {
      const k = from + i - shift, c = Math.floor(k / GRID);
      if (c !== g) { a = c === g + 1 && g !== null ? b : at(c * GRID); b = at((c + 1) * GRID); g = c; }
      put(i, (k - c * GRID) / GRID, a, b);
    }
  };
  walk(0, (i, w, a, b) => { for (let q = 0; q < 3; ++q) out[q][i] = a[q] + (b[q] - a[q]) * w; });
  if (loop) walk(back, (i, w, a, b) => { const m = blend(from + i, loop); if (m) for (let q = 0; q < 3; ++q) out[q][i] += m * (a[q] + (b[q] - a[q]) * w - out[q][i]); });
  return out;
}

// 殘響回送用的核心。播放和每次匯出各開一份，都從安靜開始。
export async function openReverb(module, rate, reverb) {
  const t = new Tool(await load(module), 'space');
  try { t.set(reverbSet(reverb)); t.prepare(rate, 128, 2); } catch (e) { t.close(); throw e; }
  return t;
}

export class Mixer {
  constructor(rate) {
    this.rate = rate;
    this.tracks = new Map();
    this.ceiling = 10 ** (CEILING_DB / 20);
    this.release = Math.exp(-1 / (RELEASE_MS / 1000 * rate));
    this.limiter = true;
    this.params = new Map(); // 聲音可能比參數晚到，聲道數也會變，都要重算增益
    this.bus = null; this.busGain = 0; this.busOnly = false; this.send = null;
    this.reset();
  }
  // 殘響回送：tool 是一份準備好的 space 核心，只出殘響聲。busOnly：只要回送（分軌匯出用）。
  setBus(tool) { this.bus = tool; }
  // data：從時間軸 0 開始、已套好工具鏈的整軌聲音。
  setAudio(id, data) {
    const t = this.tracks.get(id) ?? {gL: 0, gR: 0, peak: 0};
    t.data = data;
    t.patch = null;
    this.tracks.set(id, t);
    this.regain(id);
  }
  // 預覽：從 at 起蓋上一小段新聲音，頭尾 5 ms 交叉淡化。匯出不會有這個。
  setPatch(id, patch) {
    const t = this.tracks.get(id) ?? {gL: 0, gR: 0, peak: 0, data: null};
    t.patch = patch && patch.data[0].length ? {...patch, fade: Math.min(240, patch.data[0].length >> 1)} : null;
    this.tracks.set(id, t);
    this.regain(id);
  }
  // raw：前後對照用的原音，已經對齊音量。只換監聽，不影響匯出。
  rawGain(id, gain) { const r = this.tracks.get(id)?.raw; if (r) r.gain = gain; }
  setRaw(id, raw) { const t = this.tracks.get(id); if (t) { t.raw = raw; t.rawMix ??= 0; } this.scratch ??= [new Float32Array(128), new Float32Array(128)]; }
  // live：即時效果鏈（live.mjs），追上播放頭後取代成品。匯出不會有這個。
  // old：要換掉的那條，新的追上前由它出聲。
  setLive(id, live, taps = null, old = null) {
    for (const [k, t] of this.tracks) if (t.live && k !== id) t.live = t.old = null;
    const t = this.tracks.get(id);
    if (t) { t.live = live; t.taps = taps; t.old = old; }
    this.scratch ??= [new Float32Array(128), new Float32Array(128)];
  }
  // loop：[起, 迄]，只影響監聽。跳回起點由呼叫的人做。
  setLoop(loop) { this.loop = loop; this.scratch ??= [new Float32Array(128), new Float32Array(128)]; }
  remove(id) { this.tracks.delete(id); this.params.delete(id); }
  regain(id) {
    const t = this.tracks.get(id), p = this.params.get(id);
    if (t && p) t.gates = p.gates?.length ? p.gates : null;
    if (!t || !p) return;
    const channels = (t.data ?? t.patch?.data)?.length ?? 1;
    [t.gL, t.gR] = p.audible ? gains(p.vol + (p.trim ?? 0), p.pan, channels) : [0, 0];
    t.gS = sendGain(p.send);
    t.ride = p.audible && p.auto ? {p, channels, R: t.ride?.R ?? null} : null;
  }
  // list：[{id, vol, pan, send, auto, trim, mute, solo, gates}]；trim：曲線之外再加幾 dB（對照原音時對齊音量）；bus：{vol} 或 null（回送關著）
  // gates：[[起, 迄]]，重剪好以前先蓋掉的範圍。
  setParams(list, limiter = true, bus = null) {
    this.busGain = bus ? 10 ** (bus.vol / 20) : 0;
    const solo = list.some(t => t.solo && !t.mute);
    for (const p of list) {
      this.params.set(p.id, {vol: p.vol, pan: p.pan, send: p.send, auto: p.auto, trim: p.trim, audible: !p.mute && (!solo || p.solo), gates: p.gates});
      this.regain(p.id);
    }
    this.limiter = limiter;
  }
  reset() { this.bus?.call('reset', this.bus.handle); this.g = 1; this.acted = 0; this.maxReduction = 0; this.overs = 0; this.peakL = 0; this.peakR = 0; }
  // 寫入時間軸 from 起的 n 個樣本。
  process(L, R, from, n) {
    L.fill(0, 0, n); R.fill(0, 0, n);
    const turn = this.loop && from + n > this.loop[1] - JOINT && from < this.loop[1] ? this.loop : null, back = turn && turn[1] - turn[0];
    let S = null; // 送往殘響的聲音，在音量和左右之後取
    if (this.bus) {
      if (!this.send || this.send[0].length < n) this.send = [new Float32Array(n), new Float32Array(n)];
      S = this.send; S[0].fill(0, 0, n); S[1].fill(0, 0, n);
    }
    for (const t of this.tracks.values()) {
      t.peak = 0;
      const d = t.data, P = t.patch;
      if ((!d && !P) || (!t.ride && t.gL === 0 && t.gR === 0)) continue;
      const A = t.ride && ride(t, from, n, turn ? {loop: turn, back} : noLoop), s = S && (A || t.gS) ? S : null;
      const a = d?.[0], b = d?.[d.length - 1], len = a?.length ?? 0;
      let start = Math.max(0, -from), end = Math.min(n, len - from);
      if (P) { start = Math.max(0, Math.min(start, P.at - from)); end = Math.min(n, Math.max(end, P.at + P.data[0].length - from)); }
      let peak = 0;
      const T = (turn || t.live || t.raw || t.rawMix) && n <= 128 ? this.scratch : null; // 先收進暫存，再交給即時鏈
      if (T) { T[0].fill(0); T[1].fill(0); }
      for (let i = start; i < end; ++i) {
        const k = from + i;
        let x = k < len ? a[k] : 0, y = k < len ? b[k] : 0;
        if (P) {
          const q = k - P.at, m = P.data[0].length;
          if (q >= 0 && q < m) {
            const w = Math.min(1, (q + .5) / P.fade, (m - q - .5) / P.fade);
            x += w * (P.data[0][q] - x); y += w * (P.data[P.data.length - 1][q] - y);
          }
        }
        if (T) { T[0][i] = x; T[1][i] = y; continue; }
        if (t.gates) { const w = gateAt(t.gates, k); x *= w; y *= w; }
        const l = x * (A ? A[0][i] : t.gL), r = y * (A ? A[1][i] : t.gR);
        L[i] += l; R[i] += r;
        if (s) { const g = A ? A[2][i] : t.gS; s[0][i] += l * g; s[1][i] += r * g; }
        const m = l > r ? (l > -r ? l : -r) : (r > -l ? r : -l);
        if (m > peak) peak = m;
      }
      if (T) {
        if (turn) for (let i = 0; i < n; ++i) {
          const w = blend(from + i, turn), k = from + i - back;
          if (!w) continue;
          const open = t.gates ? gateAt(t.gates, k) : 1;
          let x = k >= 0 && k < len ? a[k] : 0, y = k >= 0 && k < len ? b[k] : 0;
          if (P) { const q = k - P.at, m = P.data[0].length; if (q >= 0 && q < m) { const v = Math.min(1, (q + .5) / P.fade, (m - q - .5) / P.fade); x += v * (P.data[0][q] - x); y += v * (P.data[P.data.length - 1][q] - y); } }
          T[0][i] += w * (x * open - T[0][i]); T[1][i] += w * (y * open - T[1][i]);
        }
        t.old?.process(T, from, n, null, this.loop);
        t.fresh = !!t.live?.process(T, from, n, t.taps, this.loop);
        if (t.raw || t.rawMix) {
          const r = t.raw ?? t.rawLast, ra = r.data[0], rb = r.data[r.data.length - 1];
          t.rawLast = r;
          const at = (x, k) => (k >= 0 && k < ra.length ? x[k] * r.gain : 0), pick = (x, k) => { const w = turn ? blend(k, turn) : 0; return w ? at(x, k) * (1 - w) + at(x, k - back) * w : at(x, k); };
          for (let i = 0; i < n; ++i) { t.rawMix = Math.max(0, Math.min(1, t.rawMix + (t.raw ? 1 : -1) / 480)); T[0][i] += t.rawMix * (pick(ra, from + i) - T[0][i]); T[1][i] += t.rawMix * (pick(rb, from + i) - T[1][i]); }
          if (!t.raw && !t.rawMix) t.rawLast = null;
        }
        // 即時鏈和原音都可能還是舊片段，所以靜音放在它們後面。
        if (t.gates) for (let i = 0; i < n; ++i) { const w = gateAt(t.gates, from + i); T[0][i] *= w; T[1][i] *= w; }
        for (let i = 0; i < n; ++i) { const l = T[0][i] * (A ? A[0][i] : t.gL), r = T[1][i] * (A ? A[1][i] : t.gR); L[i] += l; R[i] += r; if (s) { const g = A ? A[2][i] : t.gS; s[0][i] += l * g; s[1][i] += r * g; } peak = Math.max(peak, Math.abs(l), Math.abs(r)); }
      }
      t.peak = peak;
    }
    if (S) {
      if (this.busOnly) { L.fill(0, 0, n); R.fill(0, 0, n); }
      this.bus.run([S[0].subarray(0, n), S[1].subarray(0, n)]);
      const g = this.busGain;
      let peak = 0;
      if (g) for (let i = 0; i < n; ++i) { const l = S[0][i] * g, r = S[1][i] * g; L[i] += l; R[i] += r; peak = Math.max(peak, Math.abs(l), Math.abs(r)); }
      this.busPeak = peak;
    }
    // 安全限幅：超過 -0.3 dBFS 才瞬間壓、慢慢放開，並記下次數。
    let g = this.g, pl = 0, pr = 0;
    const c = this.ceiling, rel = this.release;
    for (let i = 0; i < n; ++i) {
      const l = L[i], r = R[i], al = l < 0 ? -l : l, ar = r < 0 ? -r : r, m = al > ar ? al : ar;
      if (this.limiter) {
        g = 1 - (1 - g) * rel;
        if (m * g > c) g = c / m;
        if (g < 1) { ++this.acted; if (1 - g > this.maxReduction) this.maxReduction = 1 - g; }
        L[i] = l * g; R[i] = r * g;
      } else if (m > 1) ++this.overs;
      const ol = L[i] < 0 ? -L[i] : L[i], or = R[i] < 0 ? -R[i] : R[i];
      if (ol > pl) pl = ol; if (or > pr) pr = or;
    }
    this.g = g;
    this.peakL = pl; this.peakR = pr;
  }
}

// 節拍器只在監聽時加，不進匯出。
// tick：敲擊聲；chime：風鈴。
const CHIME = [[1, 1], [2.76, .45], [5.4, .2]];
export function metronome(L, R, from, n, bpm, rate, perBar, level = .25, kind = 'tick') {
  const beat = rate * 60 / bpm, chime = kind === 'chime', len = Math.round(rate * (chime ? Math.min(.45, 54 / bpm) : .03));
  const first = Math.floor((from - len) / beat) + 1;
  for (let k = first; k * beat < from + n; ++k) {
    const at = Math.round(k * beat), strong = ((k % perBar) + perBar) % perBar === 0, f = chime ? (strong ? 1760 : 1319) : strong ? 1500 : 1000;
    for (let j = Math.max(0, from - at); j < len && at + j < from + n; ++j) {
      const t = j / rate, fall = (1 - j / len) ** 2;
      const v = chime ? level * .6 * fall * CHIME.reduce((s, [r, a]) => s + a * Math.exp(-t * 7 * r) * Math.sin(2 * Math.PI * f * r * t), 0) : level * Math.sin(2 * Math.PI * f * t) * fall;
      L[at + j - from] += v; R[at + j - from] += v;
    }
  }
}
