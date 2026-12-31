// SPDX-License-Identifier: AGPL-3.0-only
// 把一軌的片段照時間軸擺好，重疊時後面的蓋過前面的。
// 剪過的邊加 2 ms 淡入淡出，避免喀一聲。兩段首尾相接時：同一段聲音直接接上，不同的做 10 ms 交叉淡化。
export const FADE_MS = 2, CROSS_MS = 10;
export const fadeFrames = rate => Math.round(rate * FADE_MS / 1000);

// sources：{編號: Float32Array[]}，channels：輸出聲道數。
// 每段時間實際聽到哪個片段：[{clip, from, to}]，不重疊。
export function coverage(clips) {
  let out = [];
  for (const clip of clips) {
    const from = clip.at, to = clip.at + clip.length;
    out = out.flatMap(s => s.to <= from || s.from >= to ? [s] : [...(s.from < from ? [{...s, to: from}] : []), ...(s.to > to ? [{...s, from: to}] : [])]);
    out.push({clip, from, to});
  }
  return out;
}
// 兩段原本就連著：同一個音檔、對齊沒變、音量一樣。
export const joined = (a, b) => a.source === b.source && a.at - a.offset === b.at - b.offset && a.at + a.length === b.at && (a.gain ?? 0) === (b.gain ?? 0);
// 聽得到的接縫：[{a, b, half}]。half 是交叉淡化的一半，0 表示原本就連著。兩邊的音檔要夠長才做得成。
function seams(clips, meta, rate) {
  const all = coverage(clips).sort((x, y) => x.from - y.from), out = [], half = Math.round(rate * CROSS_MS / 2000);
  for (let i = 1; i < all.length; ++i) {
    const a = all[i - 1].clip, b = all[i].clip, end = a.at + a.length;
    if (all[i - 1].to !== end || end !== b.at || all[i].from !== b.at) continue;
    if (joined(a, b)) { out.push({a, b, half: 0}); continue; }
    if (a.length < half * 2 || b.length < half * 2 || b.offset < half || a.offset + a.length + half > meta[a.source].frames) continue;
    // 交叉的範圍裡不能有別的片段
    if (all[i - 1].to - all[i - 1].from < half || all[i].to - all[i].from < half) continue;
    out.push({a, b, half});
  }
  return out;
}
export function assemble(clips, sources, meta, frames, channels, rate) {
  const out = Array.from({length: channels}, () => new Float32Array(frames));
  const fade = fadeFrames(rate), joins = seams(clips, meta, rate), noHead = new Set(joins.map(s => s.b)), noTail = new Set(joins.map(s => s.a));
  for (const c of clips) {
    const src = sources[c.source];
    if (!src) throw new Error(`缺音檔 ${c.source}`);
    const total = meta[c.source].frames;
    const from = Math.max(0, c.at), to = Math.min(frames, c.at + c.length);
    if (to <= from) continue;
    const headCut = c.offset > 0 && !noHead.has(c), tailCut = c.offset + c.length < total && !noTail.has(c);
    const fi = headCut ? Math.min(fade, c.length >> 1) : 0, fo = tailCut ? Math.min(fade, c.length >> 1) : 0;
    for (let ch = 0; ch < channels; ++ch) {
      const x = src[Math.min(ch, src.length - 1)], y = out[ch];
      y.set(x.subarray(c.offset + from - c.at, c.offset + to - c.at), from);
      // 先收進 ±8 再乘，界線才和沒調增益時相同。
      if (c.gain) { const g = 10 ** (c.gain / 20); for (let i = from; i < to; ++i) y[i] = Math.max(-8, Math.min(8, y[i])) * g; }
      for (let k = 0; k < fi; ++k) { const i = c.at + k; if (i >= from && i < to) y[i] *= (k + .5) / fi; }
      for (let k = 0; k < fo; ++k) { const i = c.at + c.length - 1 - k; if (i >= from && i < to) y[i] *= (k + .5) / fo; }
    }
  }
  for (const {a, b, half} of joins) {
    if (!half) continue;
    const loud = c => { const g = c.gain ? 10 ** (c.gain / 20) : 0; return v => g ? Math.max(-8, Math.min(8, v)) * g : v; }, ga = loud(a), gb = loud(b);
    const same = a.source === b.source && a.at - a.offset === b.at - b.offset; // 同一段聲音只是音量不同：用等功率會疊得更大聲
    for (let ch = 0; ch < channels; ++ch) {
      const x = sources[a.source], z = sources[b.source], xa = x[Math.min(ch, x.length - 1)], xb = z[Math.min(ch, z.length - 1)], y = out[ch];
      for (let k = -half; k < half; ++k) {
        const i = b.at + k, w = (k + half + .5) / (2 * half), wa = same ? 1 - w : Math.cos(w * Math.PI / 2), wb = same ? w : Math.sin(w * Math.PI / 2);
        if (i >= 0 && i < frames) y[i] = ga(xa[a.offset + a.length + k]) * wa + gb(xb[b.offset + k]) * wb;
      }
    }
  }
  return out;
}

export const beatFrames = (bpm, rate) => rate * 60 / bpm;
export function snap(frame, bpm, rate, on) {
  if (!on) return Math.max(0, Math.round(frame));
  const b = beatFrames(bpm, rate);
  return Math.max(0, Math.round(Math.round(frame / b) * b));
}

// 波形快取：每 256 個樣本存一組最小值與最大值。
export const PEAK_HOP = 256;
export function peaks(channels) {
  const n = channels[0].length, m = Math.ceil(n / PEAK_HOP), lo = new Float32Array(m), hi = new Float32Array(m);
  for (let k = 0; k < m; ++k) {
    let a = Infinity, b = -Infinity;
    const end = Math.min(n, (k + 1) * PEAK_HOP);
    for (const x of channels) for (let i = k * PEAK_HOP; i < end; ++i) { const v = x[i]; if (v < a) a = v; if (v > b) b = v; }
    lo[k] = a; hi[k] = b;
  }
  return {lo, hi};
}
