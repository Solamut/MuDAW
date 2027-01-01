// SPDX-License-Identifier: AGPL-3.0-only
// 錄音時聽自己的聲音：麥克風 → EQ、壓縮、限幅 → 和伴奏相加 → 保護 → 耳機。
// 全部在同一格裡算完，不多加任何延遲。只給耳朵聽，不進錄音、專案和匯出。
import {load, Tool} from '../../../web/host.mjs';
import {keyOf, fresh} from './tools.mjs';

// 從麥克風到耳機的總延遲。Shure 對入耳監聽的建議是 5 ms 以下，超過 10 ms 開始明顯；
// 唱歌的人同時聽得到骨傳導，比聽喇叭更敏感（Lester & Boley, AES 2007, paper 7198）。
export const GOOD_MS = 5, FAIR_MS = 10;
// error：量測誤差，算在對自己不利的那一邊。
export const verdict = (ms, error = 0) => !(ms + error <= FAIR_MS) ? 'bad' : ms + error <= GOOD_MS ? 'good' : 'fair';

const NOW = new Set(['eq', 'glue', 'push']); // 其他的要看後面的聲音，或只在混音時需要
const amp = db => 10 ** (db / 20);

// 這軌開著的 EQ、壓縮、限幅，照原本的順序。
// 壓縮的「提前」會延遲聲音，監聽時當成 0。限幅換成不看後面的版本，原本的固定要 5.5 ms，關著也一樣。
export function monitorPlan(t, gain = 1) {
  const on = t.bypassAll ? [] : t.chain.filter(s => s.on);
  return {
    gain, back: t.input === undefined ? 1 / gain : 1,
    slots: on.filter(s => NOW.has(s.id)).map(s => ({id: s.id, key: keyOf(s), set: {...s.values, ...(s.id === 'glue' ? {precomp: 0} : {})}})),
    skipped: [...new Set(on.filter(s => !NOW.has(s.id)).map(s => s.id))]
  };
}
// 量測用：三款都要開著才算數，沒有的補上。
export function fullPlan(plan) {
  const has = new Set(plan.slots.map(s => s.id));
  return {...plan, slots: [...plan.slots, ...[...NOW].filter(id => !has.has(id)).map(id => ({id, key: `${id}~test`, set: {...fresh(id), ...(id === 'glue' ? {precomp: 0} : {})}}))]};
}
export const coresFor = plan => [...new Set(plan.slots.map(s => s.id).filter(id => id !== 'push'))];

// 不看後面的限幅：超過就在同一個樣本壓下來，再慢慢放開。左右一起動。
// 保證的是取樣峰值，不是真峰值。
export class Clamp {
  constructor(rate, {drive = 0, ceiling = -.3, release = 120} = {}) { this.drive = amp(drive); this.top = amp(ceiling); this.keep = Math.exp(-1000 / (rate * release)); this.g = 1; }
  run(view) {
    const {drive, top, keep} = this, a = view[0], b = view[1] ?? a;
    let g = this.g;
    for (let i = 0; i < a.length; ++i) {
      const l = a[i] * drive, r = b[i] * drive, m = Math.max(Math.abs(l), Math.abs(r));
      g = 1 - (1 - g) * keep;
      if (m * g > top) g = top / m;
      a[i] = l * g; if (b !== a) b[i] = r * g;
    }
    this.g = g;
  }
}

const FADE = .005, BLOCK = 128;
export class Monitor {
  constructor(rate) { this.rate = rate; this.steps = []; this.gain = this.back = 1; this.level = 1; this.mix = 0; this.want = 0; this.guard = new Clamp(rate, {release: 100}); this.size(BLOCK); this.probe = null; }
  size(n) { this.mic = [new Float32Array(n)]; }
  async open({slots, modules, gain = 1, back = 1}) {
    const steps = [];
    try {
      for (const s of slots) {
        if (s.id === 'push') { steps.push(new Clamp(this.rate, {drive: s.set.drive, ceiling: s.set.ceiling, release: s.set.release})); continue; }
        const t = new Tool(await load(modules[s.id]), s.id);
        steps.push(t);
        t.set(s.set); t.set({bypass: 0}); t.prepare(this.rate, BLOCK, 1);
        if (t.latency) throw new Error(`${s.id} 多了 ${t.latency} 個樣本`);
      }
    } catch (e) { for (const t of steps) t.close?.(); throw e; }
    this.close();
    Object.assign(this, {steps, gain, back});
  }
  // mic：麥克風各聲道（可能沒有）；back：伴奏左右；L、R：送去耳機。
  process(mic, backing, L, R) {
    const n = L.length, bl = backing?.[0], br = backing?.[1] ?? bl;
    if (bl) { L.set(bl); R.set(br); } else { L.fill(0); R.fill(0); }
    const p = this.probe;
    if (!p && !this.want && !this.mix) { this.guard.g = 1; return; } // 沒在監聽：伴奏原封不動
    if (this.mic[0].length !== n) this.size(n);
    const x = this.mic[0]; x.fill(0);
    // 量測：測試音從麥克風的位置進來，走完全一樣的路，只是不放伴奏。
    if (p) { L.fill(0); R.fill(0); for (let i = 0; i < n && p.at + i < p.data.length; ++i) x[i] = p.data[p.at + i]; p.at += n; }
    else if (mic?.length) for (const c of mic) for (let i = 0; i < n; ++i) x[i] += c[i] / mic.length;
    for (let i = 0; i < n; ++i) x[i] *= this.gain;
    for (const s of this.steps) s.run(this.mic);
    const go = 1 / (FADE * this.rate), by = this.back * this.level;
    for (let i = 0; i < n; ++i) {
      this.mix = this.want > this.mix ? Math.min(1, this.mix + go) : Math.max(this.want, this.mix - go);
      const v = x[i] * by * (p ? 1 : this.mix);
      if (!Number.isFinite(v)) throw new Error('監聽算出壞掉的數字');
      L[i] += v; R[i] += v;
    }
    this.out ??= [null, null]; this.out[0] = L; this.out[1] = R; // 相加之後才保護，兩邊各自沒超過，加起來還是可能超過
    this.guard.run(this.out);
  }
  close() { for (const s of this.steps) s.close?.(); this.steps = []; }
}
