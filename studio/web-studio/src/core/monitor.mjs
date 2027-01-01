// SPDX-License-Identifier: AGPL-3.0-only
// 從耳機聽自己的聲音：麥克風 → EQ、壓縮、限幅 → 和伴奏相加 → 保護 → 耳機。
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
  constructor(rate, {drive = 0, ceiling = -.3, release = 120} = {}) { this.rate = rate; this.g = 1; this.set({drive, ceiling, release}); }
  set({drive, ceiling, release}) { this.drive = amp(drive); this.top = amp(ceiling); this.keep = Math.exp(-1000 / (this.rate * release)); }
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

const keys = slots => slots.map(s => `${s.id}:${s.key}`).join();
const FADE = .005, BLOCK = 128;
export class Monitor {
  constructor(rate) { this.rate = rate; this.steps = []; this.gain = this.back = 1; this.level = 1; this.mix = 0; this.want = 0; this.guard = new Clamp(rate, {release: 100}); this.size(BLOCK); this.probe = null; this.turn = 0; this.prev = null; this.key = ''; this.micPeak = this.voicePeak = this.L = this.R = 0; }
  size(n) { this.mic = [new Float32Array(n)]; this.was = [new Float32Array(n)]; }
  // 監聽中改了效果器。只動參數就直接改，聲音不會斷；增減或換順序才重建，建好再一次換上。
  async update(plan) {
    if (keys(plan.slots) !== this.key) return this.open(plan);
    ++this.turn; // 還在重建的那次作廢
    plan.slots.forEach((s, i) => this.steps[i].set(s.set));
    this.gain = plan.gain ?? 1; this.back = plan.back ?? 1;
  }
  async open({slots, modules, gain = 1, back = 1}) {
    const steps = [], turn = ++this.turn;
    try {
      for (const s of slots) {
        if (s.id === 'push') { steps.push(new Clamp(this.rate, {drive: s.set.drive, ceiling: s.set.ceiling, release: s.set.release})); continue; }
        const t = new Tool(await load(modules[s.id]), s.id);
        steps.push(t);
        t.set(s.set); t.set({bypass: 0}); t.prepare(this.rate, BLOCK, 1);
        if (t.latency) throw new Error(`${s.id} 多了 ${t.latency} 個樣本`);
      }
    } catch (e) { for (const t of steps) t.close?.(); throw e; }
    if (turn !== this.turn) { for (const t of steps) t.close?.(); return; } // 等的時候又改了
    // 正在聽的話，新舊兩串疊 5 ms 再換，才不會啪一聲。
    const prev = this.mix > 0 ? {steps: this.steps, gain: this.gain, back: this.back, at: 0} : null;
    if (prev) { this.drop(); this.steps = []; }
    this.close();
    Object.assign(this, {steps, gain, back, prev, key: keys(slots)});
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
    const old = this.prev, y = this.was[0];
    if (old) { for (let i = 0; i < n; ++i) y[i] = x[i] * old.gain; for (const s of old.steps) s.run(this.was); }
    for (let i = 0; i < n; ++i) { const a = Math.abs(x[i]); if (a > this.micPeak) this.micPeak = a; x[i] *= this.gain; }
    for (const s of this.steps) s.run(this.mic);
    const go = 1 / (FADE * this.rate), len = FADE * this.rate;
    for (let i = 0; i < n; ++i) {
      this.mix = this.want > this.mix ? Math.min(1, this.mix + go) : Math.max(this.want, this.mix - go);
      let v = x[i] * this.back;
      if (old) { const k = Math.min(1, (old.at + i) / len); v = v * k + y[i] * old.back * (1 - k); }
      v *= this.level * (p ? 1 : this.mix);
      if (!Number.isFinite(v)) throw new Error('監聽算出壞掉的數字');
      const a = Math.abs(v); if (a > this.voicePeak) this.voicePeak = a;
      L[i] += v; R[i] += v;
    }
    if (old && (old.at += n) >= len) this.drop();
    this.out ??= [null, null]; this.out[0] = L; this.out[1] = R; // 相加之後才保護，兩邊各自沒超過，加起來還是可能超過
    this.guard.run(this.out);
    for (let i = 0; i < n; ++i) { this.L = Math.max(this.L, Math.abs(L[i])); this.R = Math.max(this.R, Math.abs(R[i])); }
  }
  // 電表：上次讀到現在的峰值。mic 麥克風收到的、voice 送進耳機的自己、L／R 耳機全部。
  read() { const r = {mic: this.micPeak, voice: this.voicePeak, L: this.L, R: this.R}; this.micPeak = this.voicePeak = this.L = this.R = 0; return r; }
  drop() { for (const s of this.prev?.steps ?? []) s.close?.(); this.prev = null; }
  close() { ++this.turn; this.drop(); for (const s of this.steps) s.close?.(); this.steps = []; this.key = ''; }
}
