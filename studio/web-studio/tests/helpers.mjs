// SPDX-License-Identifier: AGPL-3.0-only
// 測試共用。WASM 來自 build-web/（bash web/build.sh 或 scripts/wasm-from-try.mjs）。
import {readFileSync} from 'node:fs';
import {ORDER} from '../src/core/tools.mjs';
import {TrackRenderer} from '../src/core/render.mjs';
import {Mixer} from '../src/core/mix.mjs';

export const modules = Object.fromEntries(await Promise.all(ORDER.map(async id => [id, await WebAssembly.compile(readFileSync(`build-web/${id}-simd.wasm`))])));
export const limit = JSON.parse(readFileSync(new URL('../../web/tolerance.json', import.meta.url)));

// 和瀏覽器背景執行緒同一個介面。log 記下每輪的結局。
// 一軌一個，存檔點留在裡面。
export function nodeRenderer(log = []) {
  const per = new Map();
  let serial = 0;
  const r = {
    log, running: 0, maxRunning: 0, per,
    async render({track, key, rate, audio, slots, input, gain, ref, limit, keepAt, preview, onPreview, stale, progress}) {
      if (!per.has(track)) per.set(track, new TrackRenderer(modules));
      r.running++; r.maxRunning = Math.max(r.maxRunning, r.running);
      try {
        const out = await per.get(track).render({serial: ++serial, rate, audio, slots, input, gain, ref, limit, keepAt, preview, onPreview, stale, progress});
        log.push({track, key, outcome: 'done', start: out.start, kept: out.kept});
        return out;
      } catch (e) { log.push({track, key, outcome: e.cancelled ? 'cancelled' : 'error'}); throw e; }
      finally { r.running--; }
    },
    forget(track) { per.get(track)?.forget(); }
  };
  return r;
}
// 假的混音器，記下每次送進來的內容。
export function sink() {
  const m = new Mixer(48000);
  m.received = [];
  const set = m.setAudio.bind(m);
  m.setAudio = (id, data, result) => { m.received.push({id, data}); set(id, data); };
  const patch = m.setPatch.bind(m);
  m.setPatch = (id, p) => { m.received.push({id, patch: p}); patch(id, p); };
  return m;
}
export function same(a, b) {
  if (a.length !== b.length) return `長度 ${a.length} ≠ ${b.length}`;
  for (let i = 0; i < a.length; ++i) if (a[i] !== b[i] && !(a[i] !== a[i] && b[i] !== b[i])) return `第 ${i} 個樣本 ${a[i]} ≠ ${b[i]}`;
  return '';
}
