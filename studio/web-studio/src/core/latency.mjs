// SPDX-License-Identifier: AGPL-3.0-only
// 錄音延遲：從喇叭放出到麥克風收回的時間。放四聲短雜訊，用互相關找位移。
// 也負責把錄音擺回時間軸。

// 固定種子，測試可以重現。
export function probe(rate) {
  const len = Math.round(rate * .04), gap = Math.round(rate * .5), out = new Float32Array(gap * 4 + rate);
  let s = 12345;
  const noise = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 2147483648 - 1; };
  // 四聲各不相同，才不會在相隔半秒處冒出假的峰。
  for (let k = 0; k < 4; ++k) out.set(Float32Array.from({length: len}, (_, i) => .5 * noise() * Math.sin(Math.PI * i / len)), gap * (k + .5) | 0);
  return out;
}

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; ++i) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; ++j) {
        const p = i + j, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

// 回傳延遲樣本數與把握度（最高峰比第二高峰）。
export function detect(played, heard, rate, maxMs = 800) {
  let n = 1;
  while (n < played.length + heard.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(played); br.set(heard);
  let dc = 0;
  for (const v of heard) dc += v;
  dc /= heard.length;
  for (let i = 0; i < heard.length; ++i) br[i] -= dc;
  fft(ar, ai, false); fft(br, bi, false);
  for (let i = 0; i < n; ++i) { const r = br[i] * ar[i] + bi[i] * ai[i], m = bi[i] * ar[i] - br[i] * ai[i]; br[i] = r; bi[i] = m; }
  fft(br, bi, true);
  const max = Math.min(heard.length - 1, Math.round(rate * maxMs / 1000));
  let best = 0, at = 0;
  for (let k = 0; k <= max; ++k) if (Math.abs(br[k]) > best) { best = Math.abs(br[k]); at = k; }
  const guard = Math.round(rate * .002);
  let second = 0;
  for (let k = 0; k <= max; ++k) if (Math.abs(k - at) > guard && Math.abs(br[k]) > second) second = Math.abs(br[k]);
  return {frames: at, ms: at / rate * 1000, confidence: second ? best / second : Infinity};
}

// 嚴格版：每一聲都要單獨聽得到、位置一致，才算量到。沒聲音、斷掉、破音、有第二條路徑都不給數字，
// 免得用壞掉的量測蓋掉原本正確的值。
// chunks：錄音器送回的 [{first, data}]；ctx0：測試音開始的時刻；echo：第二個峰最多可以有多大。
export function assess(played, chunks, ctx0, rate, {maxMs = 800, echo = .34} = {}) {
  const no = why => ({ok: false, why});
  if (!chunks.length || !Number.isFinite(ctx0)) return no('quiet');
  for (let i = 1; i < chunks.length; ++i) if (chunks[i].first !== chunks[i - 1].first + chunks[i - 1].data.length) return no('gap');
  const heard = new Float32Array(chunks.reduce((n, c) => n + c.data.length, 0));
  let o = 0, peak = 0;
  for (const c of chunks) { heard.set(c.data, o); o += c.data.length; }
  for (const v of heard) { if (!Number.isFinite(v)) return no('gap'); peak = Math.max(peak, Math.abs(v)); }
  if (peak >= .999) return no('clip');
  const skip = ctx0 - chunks[0].first, len = Math.round(rate * .04), gap = Math.round(rate * .5), max = Math.round(rate * maxMs / 1000), guard = Math.round(rate * .003);
  let n = 1;
  while (n < max + 2 * len) n <<= 1;
  const sum = new Float64Array(max + 1), at = [];
  for (let k = 0; k < 4; ++k) {
    const from = gap * (k + .5) | 0, a = skip + from, b = a + max + len;
    if (a < 0 || b > heard.length) return no('gap');
    const burst = played.subarray(from, from + len), part = Float64Array.from(heard.subarray(a, b)), mean = part.reduce((x, y) => x + y, 0) / part.length;
    const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n), power = new Float64Array(part.length + 1);
    ar.set(burst);
    for (let i = 0; i < part.length; ++i) { br[i] = part[i] - mean; power[i + 1] = power[i] + br[i] * br[i]; }
    fft(ar, ai, false); fft(br, bi, false);
    for (let i = 0; i < n; ++i) { const r = br[i] * ar[i] + bi[i] * ai[i], m = bi[i] * ar[i] - br[i] * ai[i]; br[i] = r; bi[i] = m; }
    fft(br, bi, true);
    let best = 0, lag = 0;
    for (let i = 0; i <= max; ++i) { const v = br[i] / n; if (Math.abs(v) > best) { best = Math.abs(v); lag = i; } }
    const energy = power[lag + len] - power[lag], own = burst.reduce((x, y) => x + y * y, 0);
    if (!(energy / len > 1e-10) || best / Math.sqrt(energy * own) < .25) return no('quiet'); // 低於 -100 dBFS，或那裡的聲音不像測試音
    for (let i = 0; i <= max; ++i) sum[i] += br[i] / n / best;
    at.push(lag);
  }
  at.sort((a, b) => a - b);
  const frames = (at[1] + at[2]) / 2, spread = (at[3] - at[0]) / rate * 1000;
  if (spread > 1) return no('unsteady');
  let top = 0, second = 0, near = 0;
  const ring = Math.round(rate * .001); // 1 ms 以內是喇叭和耳機自己的餘振
  for (let i = 0; i <= max; ++i) { const v = Math.abs(sum[i]); const d = Math.abs(i - frames); if (d <= ring) top = Math.max(top, v); else if (d <= guard) near = Math.max(near, v); else second = Math.max(second, v); }
  if (second > echo * top || near > .6 * top) return no('echo');
  return {ok: true, frames, ms: frames / rate * 1000, error: spread + 1000 / rate, confidence: second ? top / second : Infinity};
}

// 同一支麥克風接了兩條，now 比 next 晚幾個樣本；分不出來就回 0。
export function lagOf(now, next, max = 7200, len = 2048) {
  const at = now.length - max - len, b = next.subarray(at, at + len);
  let own = 0;
  for (const v of b) own += v * v;
  if (at < 0 || own / len < 1e-12) return 0;
  const score = k => { let d = 0, e = 0; for (let i = 0; i < len; ++i) { const v = now[at + k + i]; d += v * b[i]; e += v * v; } return e ? d / Math.sqrt(e * own) : 0; };
  let best = 0, lag = 0;
  for (let k = 0; k <= max; ++k) { const s = score(k); if (s > best + 1e-4) { best = s; lag = k; } } // 一樣像的取最近的
  return best > .95 ? lag : 0;
}

// 播放從時間軸 start 開始，對應聲卡時鐘 ctx0；第一個錄到的樣本在 first。
// 往前挪 latency 個樣本，只留 from（按下錄音的位置）之後的部分。
export function placeTake({start, ctx0, first, latency, from, frames}) {
  const at = start + (first - ctx0) - latency;
  const skip = Math.max(0, from - at);
  if (skip >= frames) return null;
  return {at: at + skip, offset: skip, length: frames - skip};
}
