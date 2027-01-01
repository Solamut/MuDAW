// SPDX-License-Identifier: AGPL-3.0-only
// 即時效果鏈：播放時邊聽邊調。只給監聽用，匯出一律用 render.mjs 算好的成品。
// 重的修音工具先算好當輸入（feed），它們後面的工具在這裡即時跑。
// 換位置時先暖機追上，這段時間由混音器播原本的成品，追上後淡入。
import {load, Tool} from '../../../web/host.mjs';
import {meterCount} from './render.mjs';

// 這幾款太重或要看很長一段，不即時跑。
const HEAVY = new Set(['hush', 'room', 'magnet']);
// 從第幾款開始可以即時跑：最後一款開著的重工具之後。
export const liveStage = chain => chain.reduce((n, s, i) => s.on && HEAVY.has(s.id) ? i + 1 : n, 0);

const BLOCK = 128, CATCH_UP = 4, FADE = 480;

export class LiveChain {
  constructor(rate) { this.rate = rate; this.tools = []; this.feed = null; this.pos = null; this.mix = 0; this.ready = false; this.tap = null; this.buf = [new Float32Array(BLOCK), new Float32Array(BLOCK)]; }
  // slots：[{id, on, set}]，關著的也放進來，開關才不用重建。
  // modules：編好的核心。channels：輸入的聲道數。
  async open({slots, modules, channels, catchUp = CATCH_UP}) {
    const tools = [];
    try {
      for (const s of slots) {
        const t = new Tool(await load(modules[s.id]), s.id);
        tools.push(t);
        t.set(s.set); t.set({bypass: s.on ? 0 : 1});
        t.prepare(this.rate, BLOCK, channels);
        Object.assign(t, {id: s.id, meters: new Float32Array(meterCount(s.id))});
      }
    } catch (e) { for (const t of tools) t.close(); throw e; }
    this.close();
    this.tools = tools; this.channels = channels;
    this.latency = tools.reduce((n, t) => n + t.latency, 0);
    const space = slots.find(s => s.id === 'space' && s.on);
    this.warm = Math.round(this.rate * Math.min(3, Math.max(1, space ? space.set.decay : 0)));
    this.pos = null; this.mix = 0; this.ready = true; this.catchUp = catchUp;
  }
  // data：輸入；scale：進效果器前要乘多少；gain：出來要除回多少；shift：輸入自己的延遲。
  setFeed(feed) { this.feed = feed; this.pos = null; this.mix = 0; }
  // 參數有平滑處理，拖拉時不會有雜音。monitor：只聽、獨聽，不進專案。
  set(id, values) { this.tools.find(t => t.id === id)?.set(values); }
  // 提前量會改變延遲，要重新準備。
  static needsReopen(id, values) { return (id === 'glue' && 'precomp' in values) || (id === 'ess' && 'freq' in values); }
  get usable() { return this.ready && !!this.feed && this.feed.data.length === this.channels; }
  step(k, n, taps) {
    const {data, shift, scale = 1} = this.feed, len = data[0].length;
    for (let c = 0; c < this.channels; ++c) {
      const b = this.buf[c];
      for (let i = 0; i < n; ++i) { const j = k + shift + i; b[i] = j >= 0 && j < len ? data[c][j] * scale : 0; }
    }
    const view = n === BLOCK ? this.buf.slice(0, this.channels) : this.buf.slice(0, this.channels).map(b => b.subarray(0, n));
    for (const t of this.tools) {
      if (taps && t.id === this.tap) taps(view, 0);
      t.run(view);
      if (taps && t.id === this.tap) taps(view, 1);
      if (taps) for (let q = 0; q < t.meters.length; ++q) { const v = t.call('meter', t.handle, q); t.meters[q] = q === 2 || q > 4 ? (Math.abs(v) > Math.abs(t.meters[q]) || this.fresh ? v : t.meters[q]) : this.fresh ? v : Math.max(t.meters[q], v); }
    }
    if (taps) this.fresh = false;
    return view;
  }
  // 疊到混音前的左右聲道上：out 是成品這一格的聲音，追上後換成即時的。
  // 回傳 false 表示這一格仍是成品。
  process(out, pos, n, taps = null) {
    if (!this.usable || n > BLOCK) return false;
    const want = pos + this.latency; // 這一格要輸出 pos，核心得先吃到 pos + 延遲
    if (this.pos === null || this.pos > want || want - this.pos > this.rate * 4) {
      for (const t of this.tools) t.call('reset', t.handle);
      this.pos = want - this.warm - this.latency; this.mix = 0;
    }
    // 追趕：每格多跑幾塊，不會一次卡住播放。
    for (let i = 0; i < this.catchUp && this.pos < want; ++i) { const m = Math.min(BLOCK, want - this.pos); this.step(this.pos, m, null); this.pos += m; }
    if (this.pos !== want) return false;
    const wet = this.step(this.pos, n, taps), back = 1 / this.feed.gain, a = wet[0], b = wet[wet.length - 1];
    this.pos += n;
    for (let i = 0; i < n; ++i) {
      if (this.mix < 1) this.mix = Math.min(1, this.mix + 1 / FADE);
      out[0][i] += this.mix * (a[i] * back - out[0][i]);
      out[1][i] += this.mix * (b[i] * back - out[1][i]);
    }
    return true;
  }
  close() { for (const t of this.tools) t.close(); this.tools = []; this.ready = false; }
}
