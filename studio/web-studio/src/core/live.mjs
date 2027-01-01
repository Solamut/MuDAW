// SPDX-License-Identifier: AGPL-3.0-only
// 即時效果鏈：播放時邊聽邊調。只給監聽用，匯出一律用 render.mjs 算好的成品。
// 重的修音工具先算好當輸入（feed），它們後面的工具在這裡即時跑。
// 換位置時先暖機追上，這段時間由混音器播原本的成品，追上後淡入。
// 循環不算換位置：聲音照繞圈的順序一直餵，效果器不重置，尾音會接到下一圈。
import {load, Tool} from '../../../web/host.mjs';
import {meterCount} from './render.mjs';
import {JOINT, blend} from './mix.mjs';
import {Rider, ridesAt, peakOf} from './automation.mjs';

// 這幾款太重或要看很長一段，不即時跑。
const HEAVY = new Set(['hush', 'room', 'magnet']);
// 從第幾款開始可以即時跑：最後一款開著的重工具之後。
export const liveStage = chain => chain.reduce((n, s, i) => s.on && HEAVY.has(s.id) ? i + 1 : n, 0);

const BLOCK = 128, CATCH_UP = 4, FADE = 480;

export class LiveChain {
  constructor(rate) { this.rate = rate; this.tools = []; this.feed = null; this.next = null; this.at = 0; this.behind = 0; this.loop = null; this.mix = 0; this.ready = false; this.tap = null; this.buf = [new Float32Array(BLOCK), new Float32Array(BLOCK)]; }
  // slots：[{id, key, on, set}]，key 分辨同款的第幾個，沒有就是 id；關著的也放進來，開關才不用重建。
  // modules：編好的核心。channels：輸入的聲道數。
  async open({slots, modules, channels, catchUp = CATCH_UP}) {
    const tools = [];
    try {
      for (const s of slots) {
        const t = new Tool(await load(modules[s.id]), s.id);
        tools.push(t);
        t.set(s.auto ? {...s.set, ...ridesAt(s.id, s.auto, 0)} : s.set); t.set({bypass: s.on ? 0 : 1});
        t.prepare(this.rate, BLOCK, channels);
        Object.assign(t, {id: s.id, key: s.key ?? s.id, meters: new Float32Array(meterCount(s.id)), rider: s.auto ? new Rider(t, s.id, s.auto) : null});
      }
    } catch (e) { for (const t of tools) t.close(); throw e; }
    this.close();
    this.tools = tools; this.channels = channels;
    this.latency = tools.reduce((n, t) => (t.before = n, n + t.latency), 0);
    this.warm = Math.round(this.rate * Math.min(3, Math.max(1, ...slots.filter(s => s.id === 'space' && s.on).map(s => peakOf(s, 'decay')))));
    this.next = null; this.mix = 0; this.ready = true; this.catchUp = catchUp;
  }
  // data：輸入；scale：進效果器前要乘多少；gain：出來要除回多少；shift：輸入自己的延遲。
  setFeed(feed) { this.feed = feed; this.next = null; this.mix = 0; }
  // 參數有平滑處理，拖拉時不會有雜音。monitor：只聽、獨聽，不進專案。
  set(key, values) { this.tools.find(t => t.key === key)?.set(values); }
  ride(key, auto) { const t = this.tools.find(t => t.key === key); if (t) t.rider = auto ? new Rider(t, t.id, auto) : null; }
  get usable() { return this.ready && !!this.feed && this.feed.data.length === this.channels; }
  wrap(k) { const l = this.loop; return l && k >= l[1] ? l[0] + (k - l[1]) % (l[1] - l[0]) : k; }
  step(n, taps) {
    const {data, shift, scale = 1} = this.feed, len = data[0].length, l = this.loop, turn = l && this.at + n > l[1] - JOINT;
    for (let c = 0; c < this.channels; ++c) {
      const b = this.buf[c];
      const x = data[c], read = k => { const j = k + shift; return j >= 0 && j < len ? x[j] * scale : 0; };
      if (!turn) for (let i = 0; i < n; ++i) b[i] = read(this.at + i);
      else for (let i = 0; i < n; ++i) { const k = this.wrap(this.at + i), w = blend(k, l); b[i] = w ? read(k) * (1 - w) + read(k - l[1] + l[0]) * w : read(k); }
    }
    // 前面工具的延遲扣掉才是現在唱到哪；剛繞回起點時，還在裡面的是上一圈的尾巴。
    const now = this.at, last = this.at + n; this.at = this.wrap(last); if (this.at !== last) this.turned = true;
    const view = n === BLOCK ? this.buf.slice(0, this.channels) : this.buf.slice(0, this.channels).map(b => b.subarray(0, n));
    for (const t of this.tools) {
      if (t.rider) { let k = now - t.before; if (this.turned && l && k < l[0]) k += l[1] - l[0]; t.rider.go(k); }
      if (taps && t.key === this.tap) taps(view, 0);
      t.run(view);
      if (taps && t.key === this.tap) taps(view, 1);
      if (taps) for (let q = 0; q < t.meters.length; ++q) { const v = t.call('meter', t.handle, q); t.meters[q] = q === 2 || q > 4 ? (Math.abs(v) > Math.abs(t.meters[q]) || this.fresh ? v : t.meters[q]) : this.fresh ? v : Math.max(t.meters[q], v); }
    }
    if (taps) this.fresh = false;
    return view;
  }
  // 疊到混音前的左右聲道上：out 是成品這一格的聲音，追上後換成即時的。
  // 回傳 false 表示這一格仍是成品。
  // loop：[起, 迄]，pos 一定在迄點之前，跳圈由播放執行緒切好。
  process(out, pos, n, taps = null, loop = null) {
    if (!this.usable || n > BLOCK) return false;
    this.loop = loop;
    const gap = this.next === null ? -1 : pos - this.next;
    // 靜音一下再打開：補吃中間那段就好。其他的跳動，或循環改了讓吃進去的對不上，都重新暖機。
    if (gap > 0 && gap < this.rate * 4 && !loop) { this.behind += gap; this.mix = 0; }
    else if (gap || !this.behind && this.at !== this.wrap(pos + this.latency)) {
      for (const t of this.tools) t.call('reset', t.handle);
      this.turned = false; this.at = pos - this.warm; this.behind = this.warm + this.latency; this.mix = 0;
    }
    this.next = pos + n; if (loop && this.next >= loop[1]) this.next = loop[0];
    // 追趕：每格多跑幾塊，不會一次卡住播放。behind：還差幾個樣本才輪到這一格（核心有延遲，要先吃）。
    for (let i = Math.ceil(this.catchUp * n / BLOCK); i > 0 && this.behind > 0; --i) { const m = Math.min(BLOCK, this.behind); this.step(m, null); this.behind -= m; }
    if (this.behind > 0) { this.behind += n; return false; }
    if (this.at !== this.wrap(pos + this.latency)) { this.next = null; return false; }
    const wet = this.step(n, taps), back = 1 / this.feed.gain, a = wet[0], b = wet[wet.length - 1];
    for (let i = 0; i < n; ++i) {
      if (this.mix < 1) this.mix = Math.min(1, this.mix + 1 / FADE);
      out[0][i] += this.mix * (a[i] * back - out[0][i]);
      out[1][i] += this.mix * (b[i] * back - out[1][i]);
    }
    return true;
  }
  close() { for (const t of this.tools) t.close(); this.tools = []; this.ready = false; }
}
