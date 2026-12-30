// SPDX-License-Identifier: AGPL-3.0-only
// 自動存草稿。只依賴一個很小的鍵值介面 kv：get(key)、put(key, value)、del(key)、keys()，
// 瀏覽器用 IndexedDB 實作，桌機版可以換成檔案，測試用記憶體版本（可以模擬空間不足、資料壞掉）。
// 寫入順序：先寫新的音檔，再一次換掉專案，最後才刪掉沒人用的音檔。中途失敗，上一份草稿仍然完整。
import {migrate, usedSources, isNewer} from './project.mjs';

export const KEY = 'project';
const SRC = 'src:', META = 'meta:';

export function checksum(s) { // FNV-1a 32 位元，抓得到截斷或改壞，不是加密用途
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

// 刪除音檔的規則：只刪「這個專案自己用過、現在沒用到」的（mine）。來路不明的一律留著，
// 讓使用者在「錄音庫」自己決定。草稿壞掉、版本太新、少了音檔，都不會連累其他錄音。
export class DraftStore {
  constructor(kv) { this.kv = kv; this.stored = null; this.mine = new Set(); this.queue = Promise.resolve(); this.frozen = false; this.safe = new Set();
    // 連線斷過（例如使用者清了網站資料）：之前記得的清單不能信，下次重新問磁碟。
    kv.onReopen = () => { this.stored = null; this.safe = new Set(); };
  }
  async storedSources() {
    if (!this.stored) this.stored = new Set((await this.kv.keys()).filter(k => k.startsWith(SRC)).map(k => k.slice(SRC.length)));
    return this.stored;
  }
  // audio(id) 回傳那個音檔的 Float32Array[]。keep：復原／重做還會用到的音檔，不刪。一次只存一份：兩次存檔交錯的話，
  // 新的那次可能刪掉舊的那次正要用的音檔，所以排隊依序做。
  save(project, audio, keep = null) {
    const run = this.queue.then(() => this.saveNow(project, audio, keep));
    this.queue = run.catch(() => {});
    return run;
  }
  async saveNow(project, audio, keep) {
    // 讀不懂的草稿還在原處：不能蓋掉它。
    if (this.frozen) throw new StorageError('frozen');
    try {
      const need = usedSources(project), have = await this.storedSources();
      for (const id of need) {
        if (project.sources[id].missing) continue; // 不見的音檔不寫靜音進去假裝還在；原處的殘檔也不算自己的，之後不會被刪
        this.mine.add(id);
        if (have.has(id)) continue;
        const a = audio(id);
        if (!a) throw new StorageError('missing-audio');
        const {frames, channels, name = ''} = project.sources[id];
        await this.kv.put(META + id, JSON.stringify({frames, channels, name}));
        await this.kv.put(SRC + id, planar(a));
        have.add(id);
      }
      const steady = () => { if (this.stored !== have) throw new StorageError('write'); }; // 寫到一半連線重開過：整份重來
      steady();
      const p = {...project, sources: Object.fromEntries([...need].map(id => [id, project.sources[id]]))};
      const json = JSON.stringify(p);
      // undoOnly：只為了復原而留的音檔。復原紀錄關掉頁面就沒了，下次打開可以清。
      const undoOnly = [...have].filter(id => this.mine.has(id) && !need.has(id) && keep?.has(id));
      await this.kv.put(KEY, JSON.stringify({sum: checksum(json), saved: Date.now(), undoOnly, json}));
      steady();
      this.safe = new Set([...need].filter(id => !project.sources[id].missing)); // 音檔和引用它的專案都在磁碟上了
      for (const id of [...have]) if (this.mine.has(id) && !need.has(id) && !keep?.has(id)) await this.drop(id);
      return {bytes: json.length};
    } catch (e) { this.stored = null; throw classify(e); }
  }
  async drop(id) { await this.kv.del(SRC + id); await this.kv.del(META + id); this.stored?.delete(id); this.mine.delete(id); }
  // {empty: true}
  // {project, audio: Map, missing: [編號]}：少掉的音檔標成 missing，用靜音占位，其他片段照常。
  // {error: 'newer'}：較新版本存的，原封不動，這次不存檔。
  // {error: 'corrupt', kept}：專案資料壞了。搬到 broken: 開頭的鍵；搬不動就留在原處並停止存檔。錄音都還在。
  // {error: 'read'}：瀏覽器讀不出來，停止存檔。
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
    } catch (e) { return bad(String(e?.message ?? e)); }
    const audio = new Map(), missing = [];
    for (const id of usedSources(project)) {
      const m = project.sources[id];
      let buf;
      try { buf = await this.kv.get(SRC + id); } catch (e) { this.frozen = true; return {error: 'read', reason: String(e?.message ?? e)}; }
      const a = unplanar(buf, m.channels, m.frames);
      if (a) delete m.missing; else { m.missing = true; missing.push(id); }
      audio.set(id, a ?? Array.from({length: m.channels}, () => new Float32Array(m.frames)));
      if (a) { this.mine.add(id); this.safe.add(id); } // 長度不對的不算自己的，免得之後把它刪掉
    }
    if (Array.isArray(wrap.undoOnly)) for (const id of wrap.undoOnly) if (typeof id === 'string') this.mine.add(id);
    return {project, audio, missing};
  }
  // 錄音庫：存著但目前專案沒在用的音檔（草稿壞掉後留下的，或別的專案的）。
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
  // 使用者按「刪除本機資料」：草稿、錄音、錄到一半的、壞掉另存的，全部刪乾淨。
  async clear() {
    await this.queue;
    for (const k of await this.kv.keys()) await this.kv.del(k);
    this.stored = new Set(); this.safe = new Set(); this.mine = new Set(); this.frozen = false;
  }
}

// 錄音日誌：邊錄邊寫，每塊約 1 秒。分頁當掉、誤關、沒電，下次打開還救得回來。
//   rec:<編號>:meta             {track, name, start, from, latency, ctx0, rate, at}
//   rec:<編號>:<序號>:<時鐘>    Float32 原始樣本；時鐘是這塊第一個樣本的聲卡時間
// 編號就是之後的音檔編號：專案裡已經有它，代表存檔成功、只是還沒刪日誌，不用再問。
// 寫入失敗不影響錄音本身（記憶體裡還有），failed 會變成 true。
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
    await kv.del(`${REC}${id}:meta`); // 說明最後刪：刪到一半中斷，剩下的還認得
  }
  // 上次沒收尾的錄音，舊的在前。只列說明與塊數，不讀聲音。要拿到分頁鎖之後才能呼叫，不然會把別的分頁正在錄的當成殘留。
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
// 照聲卡時鐘把一塊一塊的錄音接起來。中間缺的補靜音；離譜的時鐘（往回跳或一次跳超過 10 分鐘）當作接在後面。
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

// 測試與「瀏覽器不給存」時用的記憶體版本。quota：超過這麼多位元組就丟出 QuotaExceededError。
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
