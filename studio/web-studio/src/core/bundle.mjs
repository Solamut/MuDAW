// SPDX-License-Identifier: AGPL-3.0-only
// 專案備份檔（.mujiu）：專案 JSON＋原始音檔，一個檔案帶著走。
//   8 位元組 "MUJIU\0\1\n"、uint32（小端）標頭長度、標頭 JSON、接著每個音檔的 Float32 樣本（小端，逐聲道排）。
//   標頭：{sum, json, sources: [{id, channels, frames, sum}]}，順序就是資料順序；每個音檔有自己的校驗。
import {migrate, usedSources, isNewer, newId} from './project.mjs';
import {checksum} from './draft.mjs';

const MAGIC = [77, 85, 74, 73, 85, 0, 1, 10];
export class BundleError extends Error { constructor(code) { super(code); this.code = code; } }

// FNV-1a，一次吃 32 位元，逐聲道接著算。
function soundSum(channels) {
  let h = 0x811c9dc5;
  for (const c of channels) { const w = new Uint32Array(c.buffer, c.byteOffset, c.length); for (let i = 0; i < w.length; ++i) { h ^= w[i]; h = Math.imul(h, 0x01000193); h ^= h >>> 15; } }
  return (h >>> 0).toString(16);
}
// 回傳可以直接丟給 new Blob() 的片段：各聲道原樣交出去，不另外複製。拿不到聲音就丟 incomplete，不做出漏音的備份。
export function packBundle(project, audio) {
  const ids = [...usedSources(project)].filter(id => !project.sources[id].missing);
  for (const id of ids) if (audio(id)?.[0]?.length !== project.sources[id].frames) throw new BundleError('incomplete');
  const p = {...project, sources: Object.fromEntries([...usedSources(project)].map(id => [id, project.sources[id]]))};
  const json = JSON.stringify(p);
  const head = new TextEncoder().encode(JSON.stringify({sum: checksum(json), json, sources: ids.map(id => ({id, channels: p.sources[id].channels, frames: p.sources[id].frames, sum: soundSum(audio(id))}))}));
  const top = new Uint8Array(12);
  top.set(MAGIC); new DataView(top.buffer).setUint32(8, head.length, true);
  return [top, head, ...ids.flatMap(id => audio(id))];
}

// file：Blob 或 File。音檔編號全部換新，不會和目前專案的撞在一起。壞檔丟 BundleError：format、newer、damaged。
export async function readBundle(file) {
  const bytes = async (a, b) => { const x = await file.slice(a, b).arrayBuffer(); if (x.byteLength !== b - a) throw new BundleError('damaged'); return x; };
  if (file.size < 12) throw new BundleError('format');
  const top = new Uint8Array(await bytes(0, 12));
  if (MAGIC.some((v, i) => top[i] !== v)) throw new BundleError('format');
  const n = new DataView(top.buffer).getUint32(8, true);
  if (n > 64 * 1048576) throw new BundleError('damaged');
  let head, project;
  try {
    head = JSON.parse(new TextDecoder().decode(await bytes(12, 12 + n)));
    if (checksum(head.json) !== head.sum || !Array.isArray(head.sources)) throw new Error('sum');
    if (isNewer(head.json)) throw new BundleError('newer');
    project = migrate(head.json);
  } catch (e) { throw e instanceof BundleError ? e : new BundleError('damaged'); }
  const audio = new Map(), names = new Map();
  let at = 12 + n;
  for (const {id, channels, frames, sum} of head.sources) {
    const m = project.sources[id];
    if (!m || m.channels !== channels || m.frames !== frames || names.has(id)) throw new BundleError('damaged');
    const all = new Float32Array(await bytes(at, at += channels * frames * 4));
    const parts = Array.from({length: channels}, (_, c) => all.slice(c * frames, (c + 1) * frames));
    if (soundSum(parts) !== sum) throw new BundleError('damaged');
    names.set(id, newId('s'));
    audio.set(names.get(id), parts);
  }
  if (at !== file.size) throw new BundleError('damaged');
  const sources = {}, missing = [];
  for (const [id, m] of Object.entries(project.sources)) {
    const to = names.get(id) ?? newId('s');
    if (!names.has(id)) { m.missing = true; missing.push(to); audio.set(to, Array.from({length: m.channels}, () => new Float32Array(m.frames))); names.set(id, to); } else delete m.missing;
    sources[to] = m;
  }
  project.sources = sources;
  for (const t of project.tracks) for (const c of t.clips) c.source = names.get(c.source);
  return {project, audio, missing};
}
