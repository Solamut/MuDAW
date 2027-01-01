// SPDX-License-Identifier: AGPL-3.0-only
// 決定正在編輯的那軌能不能即時跑、要送什麼給播放執行緒。
// 參數變了只送差異；片段、順序或前面的重工具變了才換輸入或重建。
import {LiveChain, liveStage} from './live.mjs';
import {inputKey, trackChannels} from './engine.mjs';
import {heard} from './project.mjs';
import {keyOf} from './tools.mjs';
import {assemble} from './timeline.mjs';

// 佔即時的比例：超過 SLOW 就不即時跑；追趕時每格要多算幾倍，總量壓在 BUDGET 以內。
// GUESS：剛加進來、還沒量過的那款先估這麼多。
const SLOW = .25, BUDGET = .6, GUESS = .02;

export function createLive({platform, engine, rate, project, wanted, onState = () => {}}) {
  const costs = new Map(); // 款式 → 量到的比例（同一台電腦，換軌也適用）
  let open = null, serial = 0, monitor = null, tap = null, asking = null, failed = '';
  const send = (m, transfer) => platform.audio.toMixer(m, transfer);
  // 有自動化的參數由播放執行緒照時間改，這裡不送
  const sets = s => ({...Object.fromEntries(Object.entries(s.values).filter(([k]) => !s.auto?.[k])), bypass: s.on ? 0 : 1, ...(monitor?.id === keyOf(s) && monitor.track === wanted() ? monitor.values : {})});

  function plan(id) {
    const p = project(), t = p.tracks.find(x => x.id === id);
    if (!t || t.bypassAll || !heard(t, p).clips.length) return null;
    const stage = liveStage(t.chain), chain = t.chain.slice(stage), gain = engine.inputGain(t);
    if (!chain.some(s => s.on) || gain === undefined) return null;
    const r = engine.result(id);
    // 從存檔點接著算的工具這次沒有跑，不能當成 0。
    if (r?.frames) for (const id of new Set(r.tools.map(x => x.id))) { const ms = Math.max(...r.tools.filter(x => x.id === id).map(x => x.ms)); if (ms > 0) costs.set(id, ms / 1000 / (r.frames / rate)); }
    if (!chain.some(s => costs.has(s.id))) return null; // 還不知道這台多快，先不開
    const cost = chain.reduce((n, s) => n + (costs.get(s.id) ?? GUESS), 0);
    if (cost > SLOW) return null;
    const catchUp = Math.max(2, Math.min(4, Math.floor(BUDGET / cost)));
    const channels = trackChannels(t, p.sources), heavy = t.chain.slice(0, stage).filter(s => s.on).map(s => ({id: s.id, key: keyOf(s), set: {...s.values}, ...(s.auto ? {auto: s.auto} : {})}));
    const {frames: _, ...dry} = JSON.parse(inputKey(t, p)); // 長度含殘響尾巴，和輸入無關；算進去的話，改殘響長度會整段重送、重新暖機
    return {id, t, p, chain, gain, catchUp, fixed: t.input !== undefined, channels, heavy,
      openKey: JSON.stringify([id, channels, chain.map(s => [keyOf(s), s.id === 'glue' ? s.values.precomp : s.id === 'ess' ? s.values.freq : s.id === 'space' ? s.on : 0])]),
      feedKey: JSON.stringify([dry, heavy, gain, channels])};
  }
  async function supply(x) {
    const key = x.feedKey, clips = heard(x.t, x.p).clips, sources = Object.fromEntries(clips.map(c => [c.source, engine.sources.get(c.source)]));
    if (Object.values(sources).some(s => !s)) return;
    const frames = Math.max(...clips.map(c => c.at + c.length));
    let data = assemble(clips, sources, x.p.sources, frames, x.channels, rate);
    if (x.heavy.length) {
      // 另一個背景工作先算重的那幾款，算好前照舊用預覽。
      asking = key;
      const stale = () => asking !== key;
      try { data = (await platform.renderer.render({track: `${x.id}-feed`, rate, audio: data, slots: x.heavy, input: key, gain: x.gain, limit: 8, keepAt: -1, stale, progress: () => {}})).audio; }
      catch { return; }
      if (stale()) return;
      platform.renderer.forget(`${x.id}-feed`);
      asking = null;
    }
    if (open?.id !== x.id || open.feedKey !== key) return;
    send({type: 'live-feed', id: x.id, key, feed: {data, shift: 0, gain: x.fixed ? 1 : x.gain, scale: x.gain}}, [...new Set(data.map(d => d.buffer))]);
    open.fed = true;
  }
  async function start(x) {
    const mine = ++serial;
    open = {id: x.id, openKey: x.openKey, feedKey: x.feedKey, asked: x.feedKey, sent: new Map(x.chain.map(s => [keyOf(s), sets(s)])), rides: new Map(x.chain.map(s => [keyOf(s), JSON.stringify(s.auto ?? null)])), ready: false};
    try {
      const got = await Promise.all(x.chain.map(s => platform.renderer.core(s.id)));
      if (mine !== serial) return;
      send({type: 'live-open', serial: mine, id: x.id, channels: x.channels, catchUp: x.catchUp, tap, feedKey: x.feedKey, modules: Object.fromEntries(x.chain.map((s, i) => [s.id, got[i]])),
        slots: x.chain.map(s => ({id: s.id, key: keyOf(s), on: s.on, set: open.sent.get(keyOf(s)), ...(s.auto ? {auto: s.auto} : {})}))});
    } catch { if (mine === serial) open = null; } // 下載失敗：照舊用預覽
  }
  const api = {
    // 播放執行緒正在即時跑這軌。
    active: id => !!open?.ready && !!open.fed && open.id === id,
    update() {
      const id = wanted(), x = id && !failed ? plan(id) : null;
      if (!x) return api.close();
      if (!open || open.openKey !== x.openKey) { start(x); return; }
      for (const s of x.chain) {
        const key = keyOf(s), old = open.sent.get(key), now = sets(s), diff = Object.fromEntries(Object.entries({...(monitor?.id === key ? {} : Object.fromEntries(Object.keys(old).filter(k => !(k in now) && !s.auto?.[k]).map(k => [k, 0]))), ...now}).filter(([k, v]) => old[k] !== v));
        const ride = JSON.stringify(s.auto ?? null);
        if (open.rides.get(key) !== ride) { send({type: 'live-auto', tool: key, auto: s.auto ?? null}); open.rides.set(key, ride); }
        if (Object.keys(diff).length) { send({type: 'live-set', tool: key, values: diff}); open.sent.set(key, now); }
      }
      if (open.feedKey !== x.feedKey) { open.feedKey = x.feedKey; open.fed = false; send({type: 'live-stale', id: x.id}); if (open.ready) supply(x); }
    },
    handle(m) {
      if (m.type === 'live-ready' && m.serial === serial && open) {
        // 下載核心時輸入又改了：播放執行緒手上的是舊的，要重送。
        const moved = open.asked !== open.feedKey, need = m.needFeed || moved;
        open.ready = true; open.fed = !need;
        if (moved) send({type: 'live-stale', id: open.id});
        if (need) { const x = plan(open.id); if (x) { open.feedKey = x.feedKey; supply(x); } }
        onState();
      } else if (m.type === 'live-failed' && m.serial === serial) { failed = m.message; api.close(); }
    },
    // 只聽、獨聽：只給監聽，不進專案也不進匯出。
    setMonitor(m) { monitor = m; api.update(); },
    get monitor() { return monitor; },
    setTap(id) { if (tap !== id) { tap = id; if (open) send({type: 'live-tap', tap: id}); } },
    close() { asking = null; if (!open) return; ++serial; open = null; send({type: 'live-close'}); onState(); }
  };
  return api;
}
