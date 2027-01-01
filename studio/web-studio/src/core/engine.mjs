// SPDX-License-Identifier: AGPL-3.0-only
// 多軌引擎：擺好片段、交給 renderer 套工具鏈、快取結果，再交給混音器。
// 改哪軌只重剪哪軌，有新設定時舊的那輪立刻作廢。不碰瀏覽器。
import {projectFrames, heard, soloing, clipHeard} from './project.mjs';
import {assemble} from './timeline.mjs';
import {Mixer, openReverb} from './mix.mjs';
import {measureGain} from './render.mjs';
import {mixOf, peakOf, reverbTail, reverbUsed} from './automation.mjs';

// 每軌只留目前這份成品（4 分鐘立體聲約 92 MB），復原時靠存檔點與預覽重算。
const KEEP_FOCUS = 1, KEEP_OTHER = 1;

// 片段結束後留給殘響、釋放的尾巴。
export function tail(t, rate) {
  const rooms = t.chain.filter(s => s.id === 'space' && s.on);
  if (t.bypassAll || !t.chain.some(s => s.on)) return 0;
  return Math.round(rate * (rooms.reduce((n, s) => n + peakOf(s, 'decay') * 1.5 + s.values.predelay / 1000, .5)));
}
export const activeSlots = t => t.bypassAll ? [] : t.chain.filter(s => s.on).map(({id, key, values, auto}) => ({id, ...(key ? {key} : {}), set: {...values}, ...(auto && Object.keys(auto).length ? {auto} : {})}));
export function trackChannels(t, meta) {
  const n = Math.max(1, ...t.clips.map(c => meta[c.source]?.channels ?? 1));
  return t.kind === 'backing' || n === 2 || activeSlots(t).some(s => s.id === 'space') ? 2 : 1;
}
// 乾聲的身分，存檔點靠它判斷能不能接著用。
// ref：響度校正一律看「全部片段、沒套增益」的聲音，不然會抵消片段增益。
const place = c => [c.source, c.at, c.offset, c.length];
function dryState(t, p) {
  const on = heard(t, p).clips, plain = !on.length || (on.length === t.clips.length && on.every(c => !c.gain));
  return {clips: on.map(c => c.gain ? [...place(c), c.gain] : place(c)), channels: trackChannels(t, p.sources),
    ...(t.input === undefined ? {} : {pre: t.input}), frames: on.length ? Math.max(...on.map(c => c.at + c.length)) + tail(t, p.rate) : 0, ...(plain ? {} : {ref: t.clips.map(place)})};
}
export const inputKey = (t, p) => JSON.stringify(dryState(t, p));
// 兩條鏈第一個不一樣的位置；完全一樣回傳 -1。
export function firstChange(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); ++i) if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return i;
  return -1;
}
const dryOf = ({slots, rate, ...dry}) => JSON.stringify(dry);
// 沒有片段出聲就不用算效果器。
export function trackKey(t, p) { const d = dryState(t, p); return JSON.stringify({...d, slots: d.clips.length ? activeSlots(t) : [], rate: p.rate}); }

// 舊的片段裡被拿走的。同一段聲音可能擺了好幾次，所以一個對一個配：先配沒動的，再配修剪的（at - offset 不變），最後配移動的。
function missing(old, on) {
  const rest = [...on], near = (n, c) => n[0] === c[0] && n[2] < c[2] + c[3] && c[2] < n[2] + n[3];
  return [(n, c) => n.slice(0, 4).join() === c.slice(0, 4).join(), (n, c) => near(n, c) && n[1] - n[2] === c[1] - c[2], near].reduce((left, same) => left.filter(c => {
    const k = rest.findIndex(n => same(n, c));
    if (k >= 0) rest.splice(k, 1);
    return k < 0;
  }), old);
}
export class Engine {
  // renderer.render(…) → {audio, meters, latency, ...}，被取消時丟出 {cancelled: true}
  // sink：收整軌聲音（瀏覽器是 AudioWorklet，測試是 Mixer）
  // parallel：同時最多算幾軌。focus：{track, from, to} 正在編輯的軌與播放頭附近，
  // 優先排，先算這段預覽。
  // core：拿效果器核心，殘響回送匯出時用
  constructor({rate, renderer, sink, onState = () => {}, parallel = 2, core = id => renderer.core(id)}) {
    Object.assign(this, {rate, renderer, sink, onState, parallel, core});
    this.active = 0; this.waiting = []; this.focus = null;
    this.sources = new Map(); // 音檔編號 → Float32Array[]
    this.cache = new Map();   // 音軌 → [{key, result}]
    this.jobs = new Map();    // 音軌 → {key, serial, progress, promise}
    this.current = new Map(); // 音軌 → 目前送進混音器的 key
    this.serial = 0;
    this.patched = new Map(); // 音軌 → 正在播的預覽：{key, from, to}
    this.refs = new Map();    // 音軌 → {key, gain}：上次量到的響度校正
  }
  addSource(id, channels) { this.sources.set(id, channels); }
  // keep：目前專案、復原與重做用到的音檔，其他丟掉。
  dropUnused(keep) { for (const id of [...this.sources.keys()]) if (!keep.has(id)) this.sources.delete(id); }
  status(id) {
    const j = this.jobs.get(id);
    return j ? {busy: true, progress: j.progress, preview: !!j.previewed, queued: !j.started} : {busy: false};
  }
  get busy() { return this.jobs.size > 0; }
  // 同時只算 parallel 軌，正在編輯的插隊。
  acquire(id) {
    if (this.active < this.parallel) { ++this.active; return Promise.resolve(); }
    return new Promise(r => this.waiting.push({id, r}));
  }
  release() {
    // 失敗後 parallel 會降為 1，名額太多時先還掉。
    if (!this.waiting.length || this.active > this.parallel) { --this.active; return; }
    let i = this.waiting.findIndex(w => w.id === this.focus?.track);
    if (i < 0) i = 0;
    this.waiting.splice(i, 1)[0].r();
  }
  setFocus(focus) {
    const old = this.focus?.track;
    this.focus = focus;
    if (old && old !== focus?.track) this.renderer.forget?.(old); // 放掉舊軌的存檔點
  }
  // 專案改了就呼叫。所有軌都算好（或被取代）時完成。
  // only：只算這幾軌。這時 p 可能是舊快照，不能照它移除別的軌。
  sync(p, only = null) {
    if (only) return Promise.all(p.tracks.filter(t => only.has(t.id)).map(t => this.syncTrack(t, p)));
    const waits = [];
    const live = new Set(p.tracks.map(t => t.id));
    for (const id of new Set([...this.current.keys(), ...this.jobs.keys(), ...this.cache.keys()])) if (!live.has(id)) { this.current.delete(id); this.cache.delete(id); this.jobs.delete(id); this.refs.delete(id); this.patched.delete(id); this.sink.remove(id); this.renderer.forget?.(id); }
    for (const t of p.tracks) waits.push(this.syncTrack(t, p));
    return Promise.all(waits);
  }
  syncTrack(t, p) {
    const key = trackKey(t, p);
    if (this.current.get(t.id) === key && !this.jobs.has(t.id)) return Promise.resolve();
    // sink.owns：成品由混音器保管，這裡只留錶頭與長度；混音器還留著這版才算命中。
    const hit = this.cache.get(t.id)?.find(e => e.key === key && (!this.sink.owns || this.sink.has(t.id, key)));
    if (hit) {
      this.jobs.delete(t.id);
      this.show(t.id, key, hit.result);
      return Promise.resolve();
    }
    const running = this.jobs.get(t.id);
    if (running?.key === key) return running.promise;
    const serial = ++this.serial, job = {key, serial, progress: 0};
    this.jobs.set(t.id, job);
    this.onState(t.id, this.status(t.id));
    const stale = () => this.jobs.get(t.id) !== job;
    const oldKey = this.current.get(t.id), slots = JSON.parse(key).slots, input = inputKey(t, p), clips = heard(t, p).clips;
    const focused = this.focus?.track === t.id;
    // 存「改的那款之前」的聲音，下次再改就不用重算前面的工具。
    const old = oldKey ? JSON.parse(oldKey) : null;
    const keepAt = focused && old && input === dryOf(old) ? firstChange(old.slots, slots) : -1;
    job.promise = (async () => {
      await this.acquire(t.id);
      try {
        if (stale()) return;
        job.started = true;
        this.onState(t.id, this.status(t.id));
        const frames = JSON.parse(key).frames, channels = trackChannels(t, p.sources);
        // 整段沒剪過、沒開工具（常見的伴奏）：直接用音檔本身，不複製。
        const c0 = clips[0], src = c0 && this.sources.get(c0.source);
        const whole = !this.sink.owns && !t.input && !slots.length && clips.length === 1 && !c0.gain && c0.at === 0 && c0.offset === 0 && src && c0.length === src[0].length && frames === c0.length && src.length === channels;
        const build = list => assemble(list, Object.fromEntries(list.map(c => [c.source, this.sources.get(c.source)])), p.sources, frames, channels, p.rate);
        const dry = () => {
          if (whole) return [...src];
          const x = build(clips);
          // 沒開效果器時輸入增益一樣有效，開關效果器才不會忽大忽小。
          if (t.input && !slots.length) { const g = 10 ** (t.input / 20); for (const c of new Set(x)) for (let i = 0; i < c.length; ++i) c[i] *= g; }
          return x;
        };
        const refKey = JSON.stringify([t.clips.map(place), channels]), known = this.refs.get(t.id), gain = t.input !== undefined ? 10 ** (t.input / 20) : known?.key === refKey ? known.gain : undefined;
        const limit = 8 * Math.max(1, ...clips.map(c => 10 ** ((c.gain ?? 0) / 20)));
        // 長度要和全部片段都出聲時一樣，校正量才會一樣。
        const ref = () => slots.length && gain === undefined && JSON.parse(key).ref ? assemble(t.clips.map(({gain: _, ...c}) => c), Object.fromEntries(t.clips.map(c => [c.source, this.sources.get(c.source)])), p.sources, Math.max(...t.clips.map(c => c.at + c.length)) + tail(t, p.rate), channels, p.rate) : undefined;
        const f = this.focus;
        const preview = focused && oldKey && f && f.to > f.from ? {t0: f.from, t1: f.to} : null;
        const attempt = (audio, keepAt, preview) => this.renderer.render({track: t.id, key, rate: p.rate, audio, slots, input, gain, fixed: t.input !== undefined, ref: ref(), limit, keepAt, preview, stale,
          // 預覽只有播放頭附近是新的。
          onPreview: patch => { if (stale()) return; job.previewed = true; this.patched.set(t.id, {key, from: patch.at, to: patch.at + patch.data[0].length}); this.sink.setPatch?.(t.id, patch); this.onState(t.id, this.status(t.id)); },
          progress: v => { job.progress = v; this.onState(t.id, this.status(t.id)); }});
        let result;
        try { result = await attempt(dry(), keepAt, preview); } catch (e) {
          if (e?.cancelled || stale() || e?.code === 'fx') throw e; // 效果器沒下載到，重算也沒用
          // 多半是記憶體不夠：之後一次只算一軌，從乾聲重來。
          this.parallel = 1;
          this.renderer.drop?.(t.id);
          result = await attempt(dry(), -1, null);
        }
        if (stale()) return;
        if (slots.length && t.input === undefined) this.refs.set(t.id, {key: refKey, gain: result.gain});
        const keep = focused ? KEEP_FOCUS : KEEP_OTHER;
        result.frames = result.audio[0].length; result.channels = result.audio.length;
        const list = (this.cache.get(t.id) ?? []).filter(e => e.key !== key);
        list.unshift({key, result});
        this.cache.set(t.id, list.slice(0, keep));
        this.jobs.delete(t.id);
        this.show(t.id, key, result, keep);
      } catch (e) {
        // 已經被取代的那次失敗了，別動新工作的狀態。
        if (!e?.cancelled && !stale()) { this.jobs.delete(t.id); this.onState(t.id, {busy: false, error: String(e?.message ?? e), code: e?.code}); throw Object.assign(e instanceof Error ? e : new Error(String(e)), {track: t.id}); }
      } finally { this.release(); }
    })();
    return job.promise;
  }
  show(id, key, result, keep = 1) {
    this.current.set(id, key); this.patched.delete(id);
    if (this.sink.owns) {
      // 第一次把聲音整個搬給混音器，之後只要切換版本。
      if (result.audio) { this.sink.setAudio(id, result.audio, {key, keep}); result.audio = null; }
      else this.sink.show(id, key);
    } else this.sink.setAudio(id, result.audio, result);
    this.onState(id, this.status(id));
  }
  // 這軌錄音要加幾 dB 才到 -20 LUFS；量法和自動校正相同。沒有聲音時回傳 null。
  loudGain(t, p) {
    if (!t.clips.length || t.clips.some(c => !this.sources.has(c.source))) return null;
    const x = assemble(t.clips.map(({gain: _, ...c}) => c), Object.fromEntries(t.clips.map(c => [c.source, this.sources.get(c.source)])), p.sources, Math.max(...t.clips.map(c => c.at + c.length)), trackChannels(t, p.sources), p.rate); // 有殘響時是立體聲，和自動校正同一種量法
    return Math.max(-40, Math.min(60, Math.round(200 * Math.log10(measureGain(x, p.rate))) / 10));
  }
  // 進效果器前乘多少：手動設定優先，否則是量到的自動值。
  inputGain(t) { return t.input === undefined ? this.refs.get(t.id)?.gain : 10 ** (t.input / 20); }
  result(id) {
    const key = this.current.get(id);
    return this.cache.get(id)?.find(e => e.key === key)?.result;
  }
  // 重剪好以前，混音器要先蓋掉的範圍：正在播、但已被靜音、獨奏排除或拿走的片段。移動和修剪不算。
  // 有效果器時分不出尾音是誰的，所以蓋掉整軌，只放行新預覽。
  gates(t, p) {
    const now = this.current.get(t.id), seen = this.patched.get(t.id), key = trackKey(t, p), old = [now, seen?.key].filter(k => k && k !== key);
    if (!old.length) return [];
    const {clips: on} = JSON.parse(key), solo = soloing(p), off = t.clips.filter(c => !clipHeard(c, solo)).map(place), left = [];
    let wet = false;
    for (const k of old) {
      const {clips, slots} = JSON.parse(k), gone = missing(clips, on);
      // 剛剪開就靜音其中一半：舊的還是整段，只有靜音的那一半要蓋掉
      for (const c of clips) for (const n of off) if (n[0] === c[0] && n[1] - n[2] === c[1] - c[2]) { const a = Math.max(n[1], c[1]), b = Math.min(n[1] + n[3], c[1] + c[3]); if (b > a) gone.push([c[0], a, 0, b - a]); }
      left.push(...gone.map(c => [c[1], c[1] + c[3]]));
      if (gone.length && slots.length) wet = true;
    }
    if (!left.length) return [];
    if (!wet && on.length) return left;
    // 預覽頭尾 240 個樣本混有舊聲音，再加上閘門自己的 96 個淡化
    return seen?.key === key ? [[-Infinity, seen.from + 336], [seen.to - 336, Infinity]] : [[-Infinity, Infinity]];
  }
  // 等到都是最新；取消時回傳 false。
  async settle(p, stale = () => false, only = null) {
    const list = p.tracks.filter(t => !only || only.has(t.id));
    for (;;) { if (stale()) return false; await this.sync(p, only); if (list.every(t => this.current.get(t.id) === trackKey(t, p))) return !stale(); }
  }
  exportFrames(p, only = null) { const r = reverbUsed(p); return Math.max(projectFrames(p), ...p.tracks.filter(t => !only || only.has(t.id)).map(t => this.result(t.id)?.frames ?? 0)) + (r ? reverbTail(r, p.rate) : 0); }
  // onChunk(L, R, at, 總長)：給了就分段交出去、不留整首；沒給就回傳整首 L、R。
  async exportMix(p, {chunk = 65536, progress = () => {}, stale = () => false, onChunk = null} = {}) {
    return this.mixDown(p, {tracks: p.tracks, limiter: p.limiter, reverb: reverbUsed(p), chunk, progress, stale, onChunk});
  }
  // 開始讀時若已不是 p 這一版（例如匯入剛好完成），就重來。
  // reverb：殘響回送的設定，沒有就不放；busOnly：只要回送的聲音。
  async mixDown(p, {frames: fixed = null, stale, ...o}) {
    const only = new Set(o.tracks.map(t => t.id));
    for (;;) {
      if (!await this.settle(p, stale, only)) return null;
      const frames = fixed ?? this.exportFrames(p, only), keys = Object.fromEntries(p.tracks.filter(t => only.has(t.id)).map(t => [t.id, trackKey(t, p)]));
      const r = await this.mixNow({...o, stale, frames, keys, rate: p.rate, onChunk: o.onChunk && ((l, rr, at) => o.onChunk(l, rr, at, frames))});
      if (!r?.moved) return r;
    }
  }
  async mixNow({tracks: list, limiter, reverb = null, busOnly = false, frames, keys, rate, chunk, progress, stale, onChunk}) {
    const tracks = list.map(t => ({id: t.id, mute: t.mute, solo: t.solo, ...mixOf(t)})), module = reverb && await this.core('space');
    if (stale()) return null;
    // 成品在混音器那邊，由它分段混好送回來。
    if (this.sink.owns) {
      const r = await this.sink.exportMix({tracks, limiter, reverb: reverb && {...reverb, module}, busOnly, frames, keys, chunk, progress, stale, onChunk});
      return r && {...r, frames};
    }
    const mixer = new Mixer(rate);
    for (const t of tracks) { const r = this.result(t.id); if (r) mixer.setAudio(t.id, r.audio); }
    if (reverb) mixer.setBus(await openReverb(module, rate, reverb));
    mixer.busOnly = busOnly; mixer.setParams(tracks, limiter, reverb);
    const L = new Float32Array(onChunk ? chunk : frames), R = new Float32Array(onChunk ? chunk : frames);
    for (let i = 0; i < frames; i += chunk) {
      const n = Math.min(chunk, frames - i), o = onChunk ? 0 : i;
      mixer.process(L.subarray(o, o + n), R.subarray(o, o + n), i, n);
      onChunk?.(L.subarray(0, n), R.subarray(0, n), i);
      progress((i + n) / frames);
      if (stale()) return null;
      await new Promise(r => setTimeout(r));
    }
    return {L: onChunk ? null : L, R: onChunk ? null : R, frames, limiter: {acted: mixer.acted, maxReductionDb: mixer.maxReduction ? 20 * Math.log10(1 - mixer.maxReduction) : 0, overs: mixer.overs}};
  }
}
