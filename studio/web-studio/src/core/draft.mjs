// SPDX-License-Identifier: AGPL-3.0-only
// 自動存草稿。只依賴鍵值介面 kv：get(key)、put(key, value)、del(key)、keys()；
// 瀏覽器用 IndexedDB，測試用記憶體。
// 順序：先寫新音檔，再換掉專案，最後刪沒人用的音檔。中途失敗，上一份草稿仍然完整。
import {migrate, usedSources, isNewer, VERSION} from './project.mjs';

export const KEY = 'project';
const SRC = 'src:', META = 'meta:';

export function checksum(s) { // FNV-1a，抓截斷或改壞用
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; ++i) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}
export const planar = channels => { const n = channels[0].length, a = new Float32Array(n * channels.length); channels.forEach((c, i) => a.set(c, i * n)); return a.buffer; };
export function unplanar(buffer, channels, frames) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== channels * frames * 4) return null;
  const all = new Float32Array(buffer);
  return Array.from({length: channels}, (_, c) => all.slice(c * frames, (c + 1) * frames));
}

export class StorageError extends Error {
  constructor(code, cause) { super(code); this.code = code; this.cause = cause; }
}
const classify = e => e?.code && e instanceof StorageError ? e : new StorageError(e?.name === 'QuotaExceededError' || /quota/i.test(e?.message ?? '') ? 'quota' : 'write', e);

// 只刪「這個專案自己用過、現在沒用到」的音檔（mine），來路不明的一律留著，
// 由使用者在「錄音庫」決定。
export class DraftStore {
  constructor(kv) { this.kv = kv; this.stored = null; this.mine = new Set(); this.queue = Promise.resolve(); this.frozen = false; this.safe = new Set();
    // 連線斷過，清單可能過期（例如清了網站資料），下次重新問磁碟。
    kv.onReopen = () => { this.stored = null; this.safe = new Set(); };
  }
  async storedSources() {
    if (!this.stored) this.stored = new Set((await this.kv.keys()).filter(k => k.startsWith(SRC)).map(k => k.slice(SRC.length)));
    return this.stored;
  }
  // audio(id) 回傳 Float32Array[]。keep：復原／重做還會用到的，不刪。
  // 排隊依序存：兩次交錯的話，新的可能刪掉舊的正要用的音檔。
  save(project, audio, keep = null) {
    const run = this.queue.then(() => this.saveNow(project, audio, keep));
    this.queue = run.catch(() => {});
    return run;
  }
  async saveNow(project, audio, keep) {
    // 讀不懂的草稿不能蓋掉。
    if (this.frozen) throw new StorageError('frozen');
    try {
      const need = usedSources(project), have = await this.storedSources();
      const trash = () => [...have].filter(id => this.mine.has(id) && !need.has(id) && !keep?.has(id));
      const wrap = p => {
        const json = JSON.stringify(p);
        // undoOnly：只為了復原而留的音檔，下次打開可以清。
        const undoOnly = [...have].filter(id => this.mine.has(id) && !need.has(id) && keep?.has(id));
        return JSON.stringify({sum: checksum(json), saved: Date.now(), undoOnly, json});
      };
      const pick = f => ({...project, sources: Object.fromEntries([...need].map(id => [id, f(id, project.sources[id])]))});
      for (const id of need) {
        if (project.sources[id].missing) continue; // 不見的音檔不寫靜音充數；殘檔不算自己的，不會被刪
        this.mine.add(id);
        if (have.has(id)) continue;
        const a = audio(id);
        if (!a) throw new StorageError('missing-audio');
        const {frames, channels, name = ''} = project.sources[id];
        const put = async () => { await this.kv.put(META + id, JSON.stringify({frames, channels, name})); await this.kv.put(SRC + id, planar(a)); };
        try { await put(); } catch (e) {
          // 空間滿了：先存一份把還沒寫進去的標成不見的專案，才能安全刪掉沒人用的，再寫一次。
          if (classify(e).code !== 'quota' || !trash().length) throw e;
          await this.kv.put(KEY, wrap(pick((x, m) => have.has(x) ? m : {...m, missing: true})));
          for (const x of trash()) await this.drop(x);
          await put();
        }
        have.add(id);
      }
      const steady = () => { if (this.stored !== have) throw new StorageError('write'); }; // 寫到一半連線重開過：整份重來
      steady();
      const data = wrap(pick((_, m) => m));
      await this.kv.put(KEY, data);
      steady();
      this.safe = new Set([...need].filter(id => !project.sources[id].missing));
      for (const id of trash()) await this.drop(id);
      return {bytes: data.length};
    } catch (e) { this.stored = null; throw classify(e); }
  }
  async drop(id) { await this.kv.del(SRC + id); await this.kv.del(META + id); this.stored?.delete(id); this.mine.delete(id); }
  // {empty: true}
  // {project, audio: Map, missing: [編號]}：少掉的音檔用靜音占位。
  // {error: 'newer'}：較新版本存的，不動它，這次不存檔。
  // {error: 'corrupt', kept}：專案壞了，搬到 broken: 開頭的鍵；搬不動就停止存檔。
  // {error: 'read'}：讀不出來，停止存檔。
  async load() {
    let raw;
    try { raw = await this.kv.get(KEY); } catch (e) { this.frozen = true; return {error: 'read', reason: String(e?.message ?? e)}; }
    if (raw === undefined || raw === null) return {empty: true};
    const bad = async reason => {
      let kept = true;
      try { await this.kv.put(`broken:${Date.now()}`, raw); await this.kv.del(KEY); } catch { kept = false; this.frozen = true; }
      return {error: 'corrupt', reason, kept};
    };
    let project, wrap;
    try {
      wrap = JSON.parse(raw);
      if (typeof wrap?.json !== 'string' || checksum(wrap.json) !== wrap.sum) return bad('checksum');
      if (isNewer(wrap.json)) { this.frozen = true; return {error: 'newer'}; }
      project = migrate(wrap.json);
      // 存成新格式後舊版就打不開，所以先把原本那份留著。存不下也不影響開啟。
      const was = JSON.parse(wrap.json).version;
      if (was < VERSION && project.tracks.some(t => t.chain.length)) try { if (await this.kv.get(`before-v${VERSION}`) == null) await this.kv.put(`before-v${VERSION}`, raw); } catch { /* 空間不足 */ }
    } catch (e) { return bad(String(e?.message ?? e)); }
    const audio = new Map(), missing = [];
    const heard = new Set(project.tracks.flatMap(t => t.clips.map(c => c.source)));
    for (const id of usedSources(project)) {
      const m = project.sources[id];
      let buf;
      // 成品沒用到的錄音讀不出來，標成不見就好，不要鎖住整首
      try { buf = await this.kv.get(SRC + id); } catch (e) { if (heard.has(id)) { this.frozen = true; return {error: 'read', reason: String(e?.message ?? e)}; } }
      const a = unplanar(buf, m.channels, m.frames);
      if (a) delete m.missing; else { m.missing = true; missing.push(id); }
      audio.set(id, a ?? Array.from({length: m.channels}, () => new Float32Array(m.frames)));
      if (a) { this.mine.add(id); this.safe.add(id); } // 長度不對的不算自己的，免得之後被刪
    }
    if (Array.isArray(wrap.undoOnly)) for (const id of wrap.undoOnly) if (typeof id === 'string') this.mine.add(id);
    return {project, audio, missing};
  }
  // 錄音庫：存著但目前專案沒在用的音檔。
  async orphans(inUse = new Set()) {
    const out = [];
    for (const id of await this.storedSources()) {
      if (inUse.has(id) || this.mine.has(id)) continue;
      let meta = null;
      try { meta = JSON.parse(await this.kv.get(META + id)); } catch { /* 沒有說明就當單聲道 */ }
      out.push({id, name: meta?.name ?? '', channels: meta?.channels ?? 1, frames: meta?.frames ?? null});
    }
    return out;
  }
  async dropOrphan(id) { await this.storedSources(); if (!this.mine.has(id)) await this.drop(id); }
  async readOrphan({id, channels}) {
    const buf = await this.kv.get(SRC + id);
    if (!(buf instanceof ArrayBuffer) || !buf.byteLength) return null;
    return unplanar(buf, channels, buf.byteLength / 4 / channels) ?? unplanar(buf, 1, buf.byteLength >> 2);
  }
  // 「刪除本機資料」：全部刪乾淨。
  async clear() {
    await this.queue;
    for (const k of await this.kv.keys()) await this.kv.del(k);
    this.stored = new Set(); this.safe = new Set(); this.mine = new Set(); this.frozen = false;
  }
}

// 錄音日誌：邊錄邊寫，每塊約 1 秒，當掉或誤關還救得回來。
//   rec:<編號>:meta             {track, name, start, from, latency, ctx0, rate, at}
//   rec:<編號>:<序號>:<時鐘>    Float32 原始樣本；時鐘是這塊第一個樣本的聲卡時間
// 編號就是之後的音檔編號：專案裡已經有它，就代表存好了。
// 寫入失敗不影響錄音，只把 failed 設成 true。
const REC = 'rec:';
export class TakeJournal {
  constructor(kv, id, meta, {block = 48000, onFail = () => {}} = {}) {
    Object.assign(this, {kv, id, meta, block, onFail}); this.n = 0; this.buf = []; this.size = 0; this.failed = false;
    this.queue = this.write('meta', JSON.stringify(meta));
  }
  async write(key, value) {
    try { await this.kv.put(`${REC}${this.id}:${key}`, value); } catch (e) { if (!this.failed) { this.failed = true; this.onFail(classify(e)); } }
  }
  update(values) { Object.assign(this.meta, values); const json = JSON.stringify(this.meta); this.queue = this.queue.then(() => this.write('meta', json)); }
  add({first, data}) {
    if (this.size && first !== this.first + this.size) this.flush(); // 時鐘跳了就另開一塊
    if (!this.size) this.first = first;
    this.buf.push({first, data}); this.size += data.length;
    if (this.size >= this.block) this.flush();
  }
  flush() {
    if (!this.size) return;
    const {data} = joinChunks(this.buf), key = `${String(this.n++).padStart(6, '0')}:${this.first}`;
    this.buf = []; this.size = 0;
    this.queue = this.queue.then(() => this.write(key, data.buffer));
  }
  finish() { this.flush(); return this.queue; }
  async remove() { await this.finish(); await TakeJournal.remove(this.kv, this.id); }
  static async remove(kv, id) {
    const keys = (await kv.keys()).filter(k => k.startsWith(`${REC}${id}:`));
    for (const k of keys.filter(k => !k.endsWith(':meta'))) await kv.del(k);
    await kv.del(`${REC}${id}:meta`); // 說明最後刪，刪到一半中斷才認得剩下的
  }
  // 上次沒收尾的錄音，舊的在前。要先拿到分頁鎖，不然會把別的分頁正在錄的當成殘留。
  static async list(kv) {
    const all = new Map();
    for (const k of await kv.keys()) {
      const m = k.match(/^rec:([\w-]+):(?:meta|(\d{6}):(\d+))$/);
      if (!m) continue;
      const e = all.get(m[1]) ?? {id: m[1], blocks: []};
      if (m[2]) e.blocks.push({key: k, n: Number(m[2]), first: Number(m[3])});
      all.set(m[1], e);
    }
    const out = [];
    for (const e of all.values()) {
      let meta = {};
      try { meta = JSON.parse(await kv.get(`${REC}${e.id}:meta`)) ?? {}; } catch { /* 說明壞了，聲音照救 */ }
      out.push({...e, blocks: e.blocks.sort((a, b) => a.n - b.n), meta});
    }
    return out.sort((a, b) => (a.meta.at ?? 0) - (b.meta.at ?? 0));
  }
  // 回傳 {data, first, gaps}：少掉的塊補靜音，後面的不會提前。
  static async read(kv, entry) {
    const chunks = [];
    for (const b of entry.blocks) {
      const buf = await kv.get(b.key);
      if (buf instanceof ArrayBuffer && buf.byteLength && buf.byteLength % 4 === 0) chunks.push({first: b.first, data: new Float32Array(buf)});
    }
    return joinChunks(chunks);
  }
}
// 照聲卡時鐘把錄音接起來，缺的補靜音；時鐘往回跳或一次跳超過 10 分鐘，就接在後面。
export function joinChunks(chunks) {
  if (!chunks.length) return {data: new Float32Array(0), first: null, gaps: 0};
  const first = chunks[0].first, place = [];
  let end = 0, gaps = 0;
  for (const c of chunks) {
    let at = c.first - first;
    if (!(at >= end && at - end < 48000 * 600)) at = end;
    if (at > end) ++gaps;
    place.push(at); end = at + c.data.length;
  }
  const data = new Float32Array(end);
  chunks.forEach((c, i) => data.set(c.data, place[i]));
  return {data, first, gaps};
}

// 記憶體版本：測試與「瀏覽器不給存」時用。quota：超過就丟 QuotaExceededError。
export class MemoryKV {
  constructor(quota = Infinity) { this.map = new Map(); this.quota = quota; this.failNext = 0; }
  size() { let n = 0; for (const v of this.map.values()) n += typeof v === 'string' ? v.length * 2 : v.byteLength; return n; }
  async get(k) { const v = this.map.get(k); return v instanceof ArrayBuffer ? v.slice(0) : v; }
  async put(k, v) {
    if (this.failNext > 0 && --this.failNext === 0) throw Object.assign(new Error('模擬寫入中斷'), {name: 'AbortError'});
    const old = this.map.get(k), add = (typeof v === 'string' ? v.length * 2 : v.byteLength) - (old ? (typeof old === 'string' ? old.length * 2 : old.byteLength) : 0);
    if (this.size() + add > this.quota) throw Object.assign(new Error('QuotaExceededError'), {name: 'QuotaExceededError'});
    this.map.set(k, v instanceof ArrayBuffer ? v.slice(0) : v);
  }
  async del(k) { this.map.delete(k); }
  async keys() { return [...this.map.keys()]; }
}
