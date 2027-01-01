// SPDX-License-Identifier: AGPL-3.0-only
// 播放用的 AudioWorklet，和匯出用同一份 Mixer；節拍器和量測聲只在監聽時加。
// 聲卡時鐘 currentFrame 和錄音共用，錄音擺位置靠它。
import {Mixer, metronome, openReverb} from '../core/mix.mjs';
import {LiveChain} from '../core/live.mjs';
import {reverbSet} from '../core/automation.mjs';

class MixerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.mixer = new Mixer(sampleRate);
    this.playing = false;
    this.metro = {on: false, bpm: 120, perBar: 4, level: .25};
    this.hold = {}; this.peakL = 0; this.peakR = 0; this.since = 0;
    this.versions = new Map(); // 音軌 → [{key, data}]，主畫面不留第二份
    this.live = null; this.liveSerial = 0; this.scope = [new Float32Array(2048), new Float32Array(2048)]; this.scopeAt = [0, 0];
    this.now = new Map();      // 音軌 → 目前這版的 key
    this.port.onmessage = ({data: m}) => this.handle(m);
    // 離線算圖時用，保證第一格之前就到。
    for (const m of options?.processorOptions?.init ?? []) this.handle(m);
  }
  // 殘響回送：核心第一次用到才送來。設定只送有變的。
  reverb(r, module) {
    if (module && r && !this.verb) { this.verb = {set: {}}; openReverb(module, sampleRate, r).then(t => { this.verb.tool = t; this.verb.set = reverbSet(r); if (this.verb.late) this.reverb(this.verb.late); this.mixer.setBus(this.verb.on === false ? null : t); }, e => { this.verb = null; this.port.postMessage({type: 'reverb-failed', message: String(e?.message ?? e)}); }); return; }
    const v = this.verb;
    if (!v) return;
    if (!v.tool) { v.late = r; return; }
    const now = reverbSet(r ?? {values: {}}), diff = r ? Object.entries(now).filter(([k, x]) => v.set[k] !== x) : [];
    if (diff.length) { v.tool.set(Object.fromEntries(diff)); v.set = now; }
  }
  // 匯出用另一份，載好才開始混；等的時候可能已經取消。
  async exportStart(m) {
    const ex = new Mixer(sampleRate);
    for (const {id} of m.tracks) { const t = this.mixer.tracks.get(id); if (t?.data) ex.setAudio(id, t.data); }
    if (m.reverb) ex.setBus(await openReverb(m.reverb.module, sampleRate, m.reverb));
    ex.busOnly = !!m.busOnly; ex.setParams(m.tracks, m.limiter, m.reverb ?? null);
    if (this.exSerial === m.serial) { this.ex = ex; this.exportNext(m); } else ex.bus?.close();
  }
  exportNext(m) {
    if (!this.ex || this.exSerial !== m.serial) return;
    const ex = this.ex, L = new Float32Array(m.n), R = new Float32Array(m.n);
    ex.process(L, R, m.from, m.n);
    this.port.postMessage({type: 'export-chunk', serial: m.serial, from: m.from, L, R, limiter: {acted: ex.acted, maxReductionDb: ex.maxReduction ? 20 * Math.log10(1 - ex.maxReduction) : 0, overs: ex.overs}}, [L.buffer, R.buffer]);
    if (m.last) this.exportEnd();
  }
  exportEnd() { this.ex?.bus?.close(); this.ex = null; }
  dropOld() { if (!this.old) return; const t = this.mixer.tracks.get(this.live?.id); if (t) t.old = null; this.old.close(); this.old = null; }
  // 輸入過時、還在等重的工具算完：預覽或成品先到就讓它們出聲，別被舊聲音蓋住。
  yieldTo(id) { if (this.live?.id === id && this.live.stale) { this.live.chain.setFeed(null); this.dropOld(); } }
  handle(m) {
    if (m.type === 'audio' || m.type === 'show' || m.type === 'patch' && m.patch) this.yieldTo(m.id);
    if (m.type === 'audio') {
      if (m.key !== undefined) { const list = (this.versions.get(m.id) ?? []).filter(v => v.key !== m.key); list.unshift({key: m.key, data: m.data}); this.versions.set(m.id, list.slice(0, m.keep ?? 1)); }
      this.now.set(m.id, m.key);
      this.mixer.setAudio(m.id, m.data);
    }
    else if (m.type === 'show') { const v = this.versions.get(m.id)?.find(x => x.key === m.key); if (v) { this.now.set(m.id, m.key); this.mixer.setAudio(m.id, v.data); } }
    else if (m.type === 'remove') { this.mixer.remove(m.id); this.versions.delete(m.id); this.now.delete(m.id); }
    else if (m.type === 'get') {
      // 測試用
      const d = this.mixer.tracks.get(m.id)?.data;
      this.port.postMessage({type: 'got', serial: m.serial, data: d ? d.map(x => x.slice()) : null});
    }
    else if (m.type === 'export') {
      // 匯出：另開一個 Mixer，每次只混一段，聲卡執行緒才不會卡住。
      // 認序號：取消後重按，舊的那次不能混進新的。
      // 版本不符就回報，不拿別版充數；第一段之後聲音就固定了。
      if (m.from === 0 && m.keys && Object.entries(m.keys).some(([id, key]) => this.now.get(id) !== key)) { this.port.postMessage({type: 'export-chunk', serial: m.serial, from: 0, moved: true}); return; }
      if (m.from === 0) { this.exportEnd(); this.exSerial = m.serial; this.exportStart(m).catch(e => this.port.postMessage({type: 'export-chunk', serial: m.serial, from: 0, error: String(e?.message ?? e)})); } else this.exportNext(m);
    }
    else if (m.type === 'export-end') { if (this.exSerial === m.serial) { this.exportEnd(); this.exSerial = null; } }
    else if (m.type === 'raw-gain') this.mixer.rawGain(m.id, m.gain);
    else if (m.type === 'raw') this.mixer.setRaw(m.id, m.raw);
    // 即時效果鏈：一次只有正在編輯的那一軌。
    else if (m.type === 'live-open') {
      const serial = this.liveSerial = m.serial, chain = new LiveChain(sampleRate);
      chain.open(m).then(() => {
        if (serial !== this.liveSerial) return chain.close();
        const feed = this.live?.id === m.id && this.live.key === m.feedKey ? this.live.chain.feed : null;
        // 同一軌只是換核心：舊的繼續出聲，新的暖好才淡入，不會先跳回舊成品。
        const now = this.live, heard = now?.id === m.id ? [now.chain, this.old].find(c => c?.mix) ?? null : null; // 沒出聲的不留，兩條一起暖機會超過負載
        for (const c of [this.old, now?.chain]) if (c && c !== heard) c.close();
        this.old = heard;
        chain.tap = m.tap; this.live = {id: m.id, key: m.feedKey, chain, stale: !feed};
        for (const [what, id, values] of this.lateSets ?? []) chain[what](id, values);
        this.lateSets = null;
        if (feed) chain.setFeed(feed);
        this.mixer.setLive(m.id, chain, (view, side) => this.capture(view, side), heard);
        this.port.postMessage({type: 'live-ready', serial, needFeed: !feed});
      }, e => { this.port.postMessage({type: 'live-failed', serial, message: String(e?.message ?? e)}); });
      this.lateSets = [];
    }
    else if (m.type === 'live-stale') { if (this.live?.id === m.id) this.live.stale = true; }
    else if (m.type === 'live-feed') { if (this.live?.id === m.id) { this.live.key = m.key; this.live.stale = false; this.live.chain.setFeed(m.feed); } }
    else if (m.type === 'live-set') { this.lateSets?.push(['set', m.tool, m.values]); this.live?.chain.set(m.tool, m.values); this.old?.set(m.tool, m.values); }
    else if (m.type === 'live-auto') { this.lateSets?.push(['ride', m.tool, m.auto]); this.live?.chain.ride(m.tool, m.auto); this.old?.ride(m.tool, m.auto); }
    else if (m.type === 'live-tap') { if (this.live) this.live.chain.tap = m.tap; }
    else if (m.type === 'live-close') { ++this.liveSerial; this.lateSets = null; this.mixer.setLive(null, null); this.live?.chain.close(); this.old?.close(); this.live = this.old = null; }
    else if (m.type === 'patch') this.mixer.setPatch(m.id, m.patch);
    else if (m.type === 'params') { this.mixer.setParams(m.tracks, m.limiter, m.reverb ?? null); this.reverb(m.reverb ?? null, m.reverbModule); if (m.metro) this.metro = m.metro; }
    else if (m.type === 'play') { this.pending = m; }
    // 播放中改循環：不重播，效果器也不用重來。
    else if (m.type === 'loop') { const to = this.pending ?? this; to.loop = m.loop; to.end = m.end; this.mixer.setLoop(this.loop ?? null); }
    else if (m.type === 'stop') { this.playing = false; this.pending = null; this.probe = null; this.port.postMessage({type: 'stopped', pos: this.pos ?? 0}); }
    else if (m.type === 'probe') { this.probe = {data: m.data, id: m.id, at: null}; }
  }
  // 頻譜用：打開的那款進、出的聲音，左右相加。
  capture(view, side) {
    const b = this.scope[side], n = view[0].length, two = view.length > 1;
    let at = this.scopeAt[side];
    for (let i = 0; i < n; ++i) { b[at] = two ? (view[0][i] + view[1][i]) * .5 : view[0][i]; at = (at + 1) % b.length; }
    this.scopeAt[side] = at;
  }
  process(inputs, outputs) {
    const out = outputs[0], L = out[0], R = out[1] ?? out[0], n = L.length;
    if (this.pending) {
      // 下一個樣本就是時間軸 start，錄音用同一個時鐘數字。
      const m = this.pending;
      this.pending = null;
      Object.assign(this, {playing: true, start: m.start, ctx0: currentFrame, end: m.end ?? Infinity, loop: m.loop ?? null, metroFrom: m.metroFrom ?? -Infinity, metroTo: m.metroTo ?? Infinity});
      this.mixer.reset(); this.mixer.setLoop(this.loop);
      this.port.postMessage({type: 'started', ctx0: currentFrame, start: m.start, id: m.id});
    }
    if (this.playing) {
      const loop = this.loop;
      let pos;
      // 循環的接點常在一格中間：切成兩段，起點接在迄點的下一個樣本。
      for (let i = 0, m; i < n; i += m) {
        pos = this.start + (currentFrame + i - this.ctx0);
        if (loop && pos >= loop[1]) { this.start += loop[0] - pos; pos = loop[0]; }
        m = loop ? Math.min(n - i, loop[1] - pos) : n;
        const l = m === n ? L : L.subarray(i, i + m), r = m === n ? R : R.subarray(i, i + m);
        this.pos = pos;
        this.mixer.process(l, r, pos, m);
        if (this.metro.on && pos + m > this.metroFrom && pos < this.metroTo) metronome(l, r, pos, m, this.metro.bpm, sampleRate, this.metro.perBar, this.metro.level, this.metro.kind);
        for (const [id, t] of this.mixer.tracks) this.hold[id] = Math.max(this.hold[id] ?? 0, t.peak);
        this.peakL = Math.max(this.peakL, this.mixer.peakL); this.peakR = Math.max(this.peakR, this.mixer.peakR);
      }
      if (!loop && pos + n >= this.end) { this.playing = false; this.port.postMessage({type: 'ended', pos: this.end}); }
    } else {
      L.fill(0); if (R !== L) R.fill(0);
    }
    if (this.old && (this.live.chain.mix >= 1 || !this.old.mix || !this.playing)) this.dropOld();
    if (this.probe) {
      const p = this.probe;
      if (p.at === null) { p.at = currentFrame; this.port.postMessage({type: 'probe-start', id: p.id, ctx0: currentFrame}); }
      const k = currentFrame - p.at;
      for (let i = 0; i < n && k + i < p.data.length; ++i) { L[i] += p.data[k + i]; if (R !== L) R[i] += p.data[k + i]; }
      if (k + n >= p.data.length) { this.probe = null; this.port.postMessage({type: 'probe-end', id: p.id}); }
    }
    if ((this.since += n) >= 2048) {
      this.since = 0;
      this.port.postMessage({type: 'meter', pos: this.playing ? this.pos : null, tracks: this.hold, L: this.peakL, R: this.peakR, acted: this.mixer.acted, overs: this.mixer.overs});
      this.hold = {}; this.peakL = this.peakR = 0;
      const v = this.live, on = this.playing && v && this.mixer.tracks.get(v.id)?.fresh;
      if (on) {
        const flat = k => { const o = new Float32Array(2048), at = this.scopeAt[k]; o.set(this.scope[k].subarray(at)); o.set(this.scope[k].subarray(0, at), 2048 - at); return o; };
        this.port.postMessage({type: 'live-meter', id: v.id, pos: this.pos, tap: v.chain.tap, scope: [flat(0), flat(1)], tools: Object.fromEntries(v.chain.tools.map(t => [t.key, t.meters.slice()]))});
        v.chain.fresh = true;
      }
    }
    return true;
  }
}
registerProcessor('ss-mixer', MixerProcessor);
