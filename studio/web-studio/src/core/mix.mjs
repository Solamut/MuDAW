// SPDX-License-Identifier: AGPL-3.0-only
// 播放和匯出共用這一份混音，
// 所以聽到的就是匯出的（測試逐樣本比對）。
export const CEILING_DB = -0.3, RELEASE_MS = 120;

// 單聲道用等功率（正中間 -3 dB），立體聲用平衡（正中間不變）。
export function gains(vol, pan, channels) {
  const g = 10 ** (vol / 20);
  if (channels === 1) { const a = (pan + 1) * Math.PI / 4; return [g * Math.cos(a), g * Math.sin(a)]; }
  return [g * Math.min(1, 1 - pan), g * Math.min(1, 1 + pan)];
}

export class Mixer {
  constructor(rate) {
    this.rate = rate;
    this.tracks = new Map();
    this.ceiling = 10 ** (CEILING_DB / 20);
    this.release = Math.exp(-1 / (RELEASE_MS / 1000 * rate));
    this.limiter = true;
    this.params = new Map(); // 聲音可能比參數晚到，聲道數也會變，都要重算增益
    this.reset();
  }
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
  remove(id) { this.tracks.delete(id); this.params.delete(id); }
  regain(id) {
    const t = this.tracks.get(id), p = this.params.get(id);
    if (t && p) t.gates = p.gates?.length ? p.gates : null;
    if (t && p) [t.gL, t.gR] = p.audible ? gains(p.vol, p.pan, (t.data ?? t.patch?.data)?.length ?? 1) : [0, 0];
  }
  // list：[{id, vol, pan, mute, solo, gates}]
  // gates：[[起, 迄]]，重剪好以前先蓋掉的範圍。
  setParams(list, limiter = true) {
    const solo = list.some(t => t.solo && !t.mute);
    for (const p of list) {
      this.params.set(p.id, {vol: p.vol, pan: p.pan, audible: !p.mute && (!solo || p.solo), gates: p.gates});
      this.regain(p.id);
    }
    this.limiter = limiter;
  }
  reset() { this.g = 1; this.acted = 0; this.maxReduction = 0; this.overs = 0; this.peakL = 0; this.peakR = 0; }
  // 寫入時間軸 from 起的 n 個樣本。
  process(L, R, from, n) {
    L.fill(0, 0, n); R.fill(0, 0, n);
    for (const t of this.tracks.values()) {
      t.peak = 0;
      const d = t.data, P = t.patch;
      if ((!d && !P) || (t.gL === 0 && t.gR === 0)) continue;
      const a = d?.[0], b = d?.[d.length - 1], len = a?.length ?? 0;
      let start = Math.max(0, -from), end = Math.min(n, len - from);
      if (P) { start = Math.max(0, Math.min(start, P.at - from)); end = Math.min(n, Math.max(end, P.at + P.data[0].length - from)); }
      let peak = 0;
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
        if (t.gates) for (const [s, e] of t.gates) if (k >= s && k < e) { const w = Math.max(0, 1 - (k - s) / 96, 1 - (e - k) / 96); x *= w; y *= w; }
        const l = x * t.gL, r = y * t.gR;
        L[i] += l; R[i] += r;
        const m = l > r ? (l > -r ? l : -r) : (r > -l ? r : -l);
        if (m > peak) peak = m;
      }
      t.peak = peak;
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
