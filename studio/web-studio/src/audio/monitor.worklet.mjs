// SPDX-License-Identifier: AGPL-3.0-only
// 監聽用的 AudioWorklet。輸入 0 和 2 是同一支麥克風的兩條線（side 是正在聽的那條），輸入 1 是混音器；錄音器另外接麥克風，不經過這裡。
// 出任何錯就只放伴奏並回報，錄音不受影響。
import {Monitor} from '../core/monitor.mjs';

class MonitorProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.core = new Monitor(sampleRate); this.serial = 0; this.since = 0; this.side = this.blend = 0; this.pair = null; this.port.onmessage = ({data: m}) => this.handle(m); }
  handle(m) {
    if (m.type === 'open') {
      const serial = this.serial = m.serial, core = new Monitor(sampleRate);
      core.level = m.level; this.side = this.blend = 0; this.pair = null;
      // 等的時候已經關掉或換一次：晚到的不能自己打開。
      core.open(m).then(() => {
        if (serial !== this.serial) return core.close();
        this.core.close(); this.core = core; core.want = m.measure ? 0 : 1;
        this.port.postMessage({type: 'monitor-ready', serial});
      }, e => { if (serial === this.serial) this.fail(e); });
    }
    else if (m.type === 'plan') { const core = this.core, n = this.plan = (this.plan ?? 0) + 1; if (m.serial === this.serial) core.update(m).catch(e => { if (n === this.plan && core === this.core && m.serial === this.serial) this.fail(e); }); }
    else if (m.type === 'side') { if (m.serial === this.serial) this.side = m.side; }
    else if (m.type === 'compare') { if (m.serial === this.serial) this.pair = {now: new Float32Array(9600), next: new Float32Array(9600), at: 0}; }
    else if (m.type === 'level') this.core.level = m.level;
    else if (m.type === 'probe') { if (m.serial !== this.serial) return; // 等的時候已經關掉
      this.core.probe = {data: m.data, at: 0, id: m.id}; this.port.postMessage({type: 'probe-start', id: m.id, ctx0: currentFrame}); }
    else if (m.type === 'off') { ++this.serial; this.core.want = 0; this.core.probe = null; }
  }
  fail(e) { const serial = this.serial++; this.core = new Monitor(sampleRate); this.port.postMessage({type: 'monitor-failed', serial, message: String(e?.message ?? e)}); }
  // 兩條麥克風線換的時候疊 5 ms。比對用的聲音也在這裡收。
  mic(inputs, n) {
    const a = inputs[0], b = inputs[2];
    if (this.pair) {
      const p = this.pair, now = this.side ? b : a, next = this.side ? a : b;
      if (now?.[0]) p.now.set(now[0], p.at);
      if (next?.[0]) p.next.set(next[0], p.at);
      if ((p.at += n) + n > p.now.length) { this.pair = null; this.port.postMessage({type: 'monitor-pair', serial: this.serial, now: p.now, next: p.next}, [p.now.buffer, p.next.buffer]); }
    }
    if (this.blend === this.side) return this.side ? b : a;
    const x = new Float32Array(n), go = (this.side ? 1 : -1) / (.005 * sampleRate);
    for (let i = 0; i < n; ++i) {
      this.blend = Math.max(0, Math.min(1, this.blend + go));
      for (const c of a) x[i] += c[i] / a.length * (1 - this.blend);
      for (const c of b) x[i] += c[i] / b.length * this.blend;
    }
    return [x];
  }
  process(inputs, outputs) {
    const [L, R] = outputs[0], probe = this.core.probe;
    try { this.core.process(this.mic(inputs, L.length), inputs[1]?.length ? inputs[1] : null, L, R); }
    catch (e) { this.fail(e); this.core.process(null, inputs[1]?.length ? inputs[1] : null, L, R); }
    if (probe && probe.at >= probe.data.length) { this.core.probe = null; this.port.postMessage({type: 'probe-end', id: probe.id}); }
    if ((this.since += L.length) >= 2048) { this.since = 0; const r = this.core.read(); if (this.core.want) this.port.postMessage({type: 'monitor-level', serial: this.serial, ...r}); }
    return true;
  }
}
registerProcessor('ss-monitor', MonitorProcessor);
