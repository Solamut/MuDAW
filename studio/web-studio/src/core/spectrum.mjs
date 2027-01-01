// SPDX-License-Identifier: AGPL-3.0-only
// 頻譜：Hann 窗 FFT，滿刻度正弦波是 0 dB。上升快、下降慢，眼睛才跟得上。
export class Spectrum {
  constructor(n) {
    this.n = n; this.re = new Float64Array(n); this.im = new Float64Array(n); this.db = new Float32Array(n / 2 + 1).fill(-120);
    this.window = Float64Array.from({length: n}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));
    this.cos = Float64Array.from({length: n / 2}, (_, i) => Math.cos(2 * Math.PI * i / n)); this.sin = Float64Array.from({length: n / 2}, (_, i) => -Math.sin(2 * Math.PI * i / n));
    const bits = Math.log2(n); this.swap = Uint32Array.from({length: n}, (_, i) => { let r = 0; for (let b = 0; b < bits; ++b) r |= (i >> b & 1) << (bits - 1 - b); return r; });
  }
  feed(x, fall = 1.6) {
    const {n, re, im, cos, sin, db} = this;
    for (let i = 0; i < n; ++i) { re[this.swap[i]] = x[i] * this.window[i]; im[i] = 0; }
    for (let size = 2; size <= n; size *= 2) for (let i = 0, half = size / 2, step = n / size; i < n; i += size) for (let j = 0; j < half; ++j) {
      const a = i + j, b = a + half, c = cos[j * step], s = sin[j * step], tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
    for (let k = 0; k < db.length; ++k) { const v = 20 * Math.log10(Math.hypot(re[k], im[k]) * 4 / n + 1e-7); db[k] = Math.max(v, db[k] - fall); }
    return db;
  }
  // 某個頻率附近最大的一格；低頻格子疏，用內插。
  at(f0, f1, rate) {
    const w = this.n / rate, a = f0 * w, b = f1 * w;
    if (b - a < 1) { const m = (a + b) / 2, i = Math.min(this.db.length - 2, Math.floor(m)); return this.db[i] + (m - i) * (this.db[i + 1] - this.db[i]); }
    let v = -140; for (let i = Math.ceil(a); i <= b && i < this.db.length; ++i) if (this.db[i] > v) v = this.db[i];
    return v;
  }
}
