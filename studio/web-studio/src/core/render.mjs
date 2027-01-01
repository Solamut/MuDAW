// SPDX-License-Identifier: AGPL-3.0-only
// 一軌套整條工具鏈，結果和 web/app/engine.mjs 逐樣本相同，另外：
// - 每 512 個樣本記一次各工具的錶頭
// - 做完把音量還原
// - 存檔點：記住某一款「進去之前」的聲音，之後只改它或更後面的，就從這裡接著算，
//   結果和從頭算逐樣本相同。
// - 預覽：只算播放頭附近一小段（加上暖機），先送出去聽；
//   算完一定換成正式結果。
import {load, Tool} from '../../../web/host.mjs';
import {Loudness, CHUNK, BLOCK, inputGain} from '../../../web/app/engine.mjs';
import {tidy} from '../../../web/app/tidy.mjs';
import {Rider, ridesAt, peakOf} from './automation.mjs';

// 各核心的錶頭數量：0 輸入 dB、1 輸出 dB、2 壓了多少 dB、3 LUFS、4 真峰值；
// eq 另有 8 段動態量；magnet 的 5 是唱到的音、6 吸到的音、7 修了幾分、8 把握度。
export const METER_COUNT = {eq: 13, magnet: 9, space: 2, click: 3, room: 3, hush: 3};
export const meterCount = id => METER_COUNT[id] ?? 5;

export class Cancelled extends Error { constructor() { super('cancelled'); this.cancelled = true; } }
const breathe = () => new Promise(r => setTimeout(r));
// 每 40 ms 讓出一次：連續 setTimeout 會被拉長到 4 ms，太常讓會多花好幾秒。
let lastYield = 0;
async function maybeBreathe(stale) {
  const now = performance.now();
  if (now - lastYield < 40) return;
  lastYield = now;
  await breathe();
  if (stale()) throw new Cancelled();
}
const sameSlots = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function measureGain(audio, rate) {
  const m = new Loudness(rate, audio.length);
  for (let i = 0; i < audio[0].length; i += CHUNK) m.add(audio.map(x => x.subarray(i, i + CHUNK)));
  return m.value > -70 && m.peak >= 1e-4 ? inputGain(m.value) : 1;
}
// from：第一塊在時間軸哪裡，自動化的參數一開始就要對。
async function openTools(modules, rate, channels, slots, from = 0) {
  const tools = [];
  try {
    for (const {id, key = id, set, auto} of slots) {
      const t = new Tool(await load(modules[id]), id);
      tools.push(t);
      t.set(auto ? {...set, ...ridesAt(id, auto, from)} : set);
      t.prepare(rate, BLOCK, channels);
      Object.assign(t, {id, key, ms: 0, rider: auto ? new Rider(t, id, auto) : null});
    }
  } catch (e) { for (const t of tools) t.close(); throw e; }
  return tools;
}
// 暖機長度：至少 2 秒，有殘響時最多 6 秒。
export function prerollFor(slots, latency, rate) {
  const rooms = slots.filter(s => s.id === 'space');
  return Math.round(rate * Math.min(6, Math.max(2, latency / rate + .5, rooms.reduce((n, s) => n + peakOf(s, 'decay') * 1.2, rooms.length ? .3 : 0))));
}

// 一軌的渲染器。同一時間只跑一輪，新的會讓舊的停下。
export class TrackRenderer {
  constructor(modules) { this.modules = modules; this.cp = null; this.latest = 0; this.lock = Promise.resolve(); }
  cancel(serial) { if (this.latest === serial) this.latest = -1; }
  forget() { this.cp = null; }
  get keeps() { return !!this.cp; }
  // job：{serial, rate, audio, slots, input（乾聲的身分）, keepAt（存哪一款之前，-1 不存）,
  //       gain（量過的響度校正）或 ref（用來量的乾聲，沒套片段增益）, limit（乾聲上限）,
  //       fixed（gain 是使用者定的輸入增益，出來不除回）, preview（{t0, t1}）, onPreview(patch), progress(v)}
  async render(job) {
    this.latest = job.serial;
    const prev = this.lock;
    let release;
    this.lock = new Promise(r => { release = r; });
    try {
      await prev;
      const stale = () => this.latest !== job.serial || !!job.stale?.();
      if (stale()) throw new Cancelled();
      return await this.run(job, stale);
    } finally { release(); }
  }
  async run({rate, audio, slots, input, gain: known, ref = null, limit = 8, fixed = false, keepAt = -1, preview = null, onPreview = () => {}, progress = () => {}}, stale) {
    for (const x of audio) tidy(x, 1, limit);
    const frames = audio[0].length, channels = audio.length, began = performance.now();
    if (!slots.length || !frames) return {audio, latency: 0, gain: 1, meters: {}, tools: [], ms: 0, start: 0};
    // 九款逐段輪流處理，比一款一款跑整段快約 30%。
    const tools = await openTools(this.modules, rate, channels, slots);
    try {
      const latency = tools.reduce((n, t) => n + t.latency, 0), total = frames + latency, blocks = Math.ceil(total / BLOCK);
      const before = []; // 每款工具前面累積的延遲
      tools.reduce((n, t, i) => (before[i] = n, n + t.latency), 0);
      // 存檔點能用的條件：乾聲、前面的工具、總延遲都一樣。
      const cp = this.cp;
      const usable = cp && cp.input === input && cp.channels === channels && cp.latency === latency && cp.stage <= slots.length && sameSlots(cp.slots, slots.slice(0, cp.stage));
      const start = usable ? cp.stage : 0;
      if (ref) for (const x of ref) tidy(x);
      const gain = usable ? cp.gain : known ?? measureGain(ref ?? audio, rate);
      ref = null;
      if (!usable) this.cp = null;

      // 1. 預覽，用另一組全新的工具算。
      if (preview) {
        const pre = prerollFor(slots.slice(start), latency - before[start], rate);
        const t0 = Math.max(0, Math.min(frames, preview.t0)), t1 = Math.max(t0, Math.min(total - latency, preview.t1));
        const s0 = Math.floor(Math.max(0, t0 + latency - pre) / BLOCK) * BLOCK, s1 = Math.min(total, t1 + latency);
        if (s1 > s0 && t1 > t0) {
          const slice = Array.from({length: channels}, (_, c) => {
            if (usable) return cp.data[c].slice(s0, s1);
            const y = new Float32Array(s1 - s0);
            y.set(audio[c].subarray(s0, Math.min(frames, s1)));
            tidy(y, gain, limit);
            return y;
          });
          const fresh = await openTools(this.modules, rate, channels, slots.slice(start), s0 - before[start]);
          try { for (const [i, t] of fresh.entries()) for (let j = 0; j < slice[0].length; j += BLOCK) { t.rider?.go(s0 + j - before[start + i]); t.run(slice.map(y => y.subarray(j, Math.min(y.length, j + BLOCK)))); } }
          finally { for (const t of fresh) t.close(); }
          if (stale()) throw new Cancelled();
          const from = t0 + latency - s0, back = fixed ? 1 : 1 / gain;
          const data = slice.map(y => { const z = y.slice(from, from + (t1 - t0)); for (let i = 0; i < z.length; ++i) z[i] *= back; return z; });
          onPreview({at: t0, data, start});
          await breathe();
          if (stale()) throw new Cancelled();
        }
      }

      // 2. 整段：從存檔點接著算，或從乾聲開始。
      let work;
      if (usable && keepAt === start) work = cp.data.map(x => x.slice());
      else if (usable) { work = cp.data; this.cp = null; }
      else { work = audio.map(x => { const y = new Float32Array(total); y.set(x); tidy(y, gain, limit); return y; }); }
      audio.length = 0; // 釋放記憶體
      let keep = null;
      const wantKeep = keepAt > start && keepAt < slots.length;
      const meters = {};
      for (let i = 0; i < tools.length; ++i) {
        const t = tools[i];
        if (i < start) { meters[t.key] = cp.meters[t.key]; continue; }
        const count = meterCount(t.id);
        meters[t.key] = {offset: before[i], count, hop: BLOCK, data: new Float32Array(blocks * count)};
      }
      for (let i = 0; i < total; i += CHUNK) {
        const end = Math.min(total, i + CHUNK);
        // 切成 512 一塊，每塊讀一次錶頭。
        for (let k = start; k < tools.length; ++k) {
          if (wantKeep && k === keepAt) { keep ??= Array.from({length: channels}, () => new Float32Array(total)); for (let c = 0; c < channels; ++c) keep[c].set(work[c].subarray(i, end), i); }
          const t = tools[k], st = performance.now(), m = meters[t.key];
          for (let j = i; j < end; j += BLOCK) {
            t.rider?.go(j - before[k]);
            t.run(work.map(y => y.subarray(j, Math.min(end, j + BLOCK))));
            const b = j / BLOCK;
            for (let q = 0; q < m.count; ++q) m.data[b * m.count + q] = t.call('meter', t.handle, q);
          }
          t.ms += performance.now() - st;
        }
        progress(end / total);
        await maybeBreathe(stale);
      }
      if (stale()) throw new Cancelled();
      if (keep) this.cp = {input, channels, latency, gain, stage: keepAt, slots: slots.slice(0, keepAt), data: keep,
        meters: Object.fromEntries(tools.slice(0, keepAt).map(t => [t.key, meters[t.key]]))};
      // 剪掉工具延遲。自動增益要除回去；固定的輸入增益不除，錶頭和上限才是真的 dBFS。
      const back = fixed ? 1 : 1 / gain, out = work.map(y => { const z = y.subarray(latency); for (let i = 0; i < z.length; ++i) z[i] *= back; return z; });
      // 前後對照要對齊音量，才不會大聲的那邊永遠比較好聽。
      const loud = new Loudness(rate, channels);
      for (let i = 0; i < out[0].length; i += CHUNK) loud.add(out.map(x => x.subarray(i, i + CHUNK)));
      return {audio: out, loud: loud.value, latency, gain, meters, start, kept: this.cp?.stage ?? -1,
        tools: tools.map(t => ({id: t.id, key: t.key, ms: t.ms, latency: t.latency})), ms: performance.now() - began};
    } finally {
      for (const t of tools) t.close();
    }
  }
}

// 簡單用途：不存檔、不預覽。
export async function renderChain({modules, rate, audio, slots, stale = () => false, progress = () => {}}) {
  const r = new TrackRenderer(modules);
  return r.run({rate, audio, slots, input: null, progress}, stale);
}
