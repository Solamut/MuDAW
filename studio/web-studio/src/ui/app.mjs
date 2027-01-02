// SPDX-License-Identifier: AGPL-3.0-only
// 錄音室畫面。聲卡、麥克風、檔案、儲存都透過 platform（見 PLATFORM.md）。
import {STUDIO, TOOLTEXT, SITE, fill} from './strings.mjs';
import {privacyHtml} from './privacy.mjs';
import {LANGS} from '../../../web/app/lang.mjs';
import {LANG_ORDER, pickLang} from '../core/lang.mjs';
import {TOOLS, ORDER, fresh, keyOf} from '../core/tools.mjs';
import {emptyProject, track, projectFrames, usedSources, newId, findClip, soloing, clipHeard, presetChain, GAIN_MIN, GAIN_MAX, MAX_VOCALS, MAX_END, MAX_FX, heard} from '../core/project.mjs';
import * as E from '../core/edit.mjs';
import {Doc} from '../core/doc.mjs';
import {Engine, trackChannels, inputKey} from '../core/engine.mjs';
import {DraftStore, MemoryKV, TakeJournal, joinChunks} from '../core/draft.mjs';
import {packBundle, readBundle} from '../core/bundle.mjs';
import {peaks, PEAK_HOP, snap, beatFrames, assemble} from '../core/timeline.mjs';
import {probe, assess, placeTake} from '../core/latency.mjs';
import {monitorPlan, fullPlan, coresFor, verdict} from '../core/monitor.mjs';
import {MIX, ROOM_ORDER, ROOM_PARAMS, freshReverb, height, level, mixOf, reverbUsed, sends, valueAt} from '../core/automation.mjs';
import {wav24, wav24Writer, floatHead, floatBody} from '../core/wav.mjs';
import {REVERB, TAPS, stemTracks, stemBytes, exportStems} from '../core/stems.mjs';
import {zip, crc32} from '../core/zip.mjs';
import {EqProbe} from '../core/probe.mjs';
import {createToolRack} from './toolrack.mjs';
import {createLive} from '../core/live-control.mjs';
import {Spectrum} from '../core/spectrum.mjs';
import {Loudness} from '../../../web/app/engine.mjs';
import {paramNames, EQ_TYPES, KINDS, formatValue, fromPos, toPos, fxName} from './fx-layout.mjs';
import {GRAPHS} from './graphs.mjs';
import {HELP, icon, createHelp} from './help.mjs';
import {createLayout} from './layout.mjs';
import {autoOptions, createAutoLane, formatAuto} from './auto-lane.mjs';
import {createMobile, isPhone} from './mobile.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const fmtTime = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const fmtDb = v => `${v >= 0 ? '+' : ''}${v.toFixed(1)} dB`;
const fmtPan = v => Math.round(v * 50) === 0 ? 'C' : v < 0 ? `L${Math.round(-v * 50)}` : `R${Math.round(v * 50)}`;
const MAX_FILE_FRAMES = 12 * 60 * 48000;
const safeName = s => s.replace(/[\\/:*?"<>|]/g, '_');
const fmtBytes = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(n / 1e6))} MB`;

export async function startStudio(platform, {art, legal = '', lang: wanted}) {
  let lang = LANG_ORDER.includes(wanted) ? wanted : 'en';
  const texts = k => ({...LANGS[k], ...TOOLTEXT[k], tools: Object.fromEntries(ORDER.map(id => [id, {fn: HELP[k].fn[id], ...TOOLTEXT[k].tools[id], params: {...LANGS[k].tools[id]?.params, ...TOOLTEXT[k].tools[id].params}}]))});
  let S = STUDIO[lang], L = texts(lang);
  const RATE = 48000;

  // 手機頁與「別的分頁已開啟」頁也要看得到。
  const paintText = () => document.querySelectorAll('[data-t]').forEach(el => { el.textContent = S[el.dataset.t]; });
  document.documentElement.lang = lang === 'zh-TW' ? 'zh-Hant-TW' : lang;
  document.querySelectorAll('[data-icon]').forEach(el => { el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)); });
  paintText();
  document.querySelectorAll('[data-source]').forEach(a => { a.href = SITE.source; });
  document.querySelectorAll('[data-open="privacy"]').forEach(b => { b.onclick = () => { $('privacyBody').innerHTML = privacyHtml(lang, SITE); $('privacyDlg').showModal(); $('privacyBody').scrollTop = 0; }; });
  document.querySelectorAll('[data-open="legal"]').forEach(b => { b.onclick = () => { $('legalText').textContent = legal; $('legalDlg').showModal(); }; });
  $('privacyClose').onclick = () => $('privacyDlg').close();
  $('legalClose').onclick = () => $('legalDlg').close();

  // mob 有值時是手機版（mobile.mjs），桌機的畫面一律不畫。
  const phone = isPhone();
  let mob = null;
  // 只准一個分頁編輯。要在讀草稿之前拿到鎖；等到之後重新載入。
  const mineOnly = await platform.storage.lock();
  if (mineOnly === false) {
    $('notice').hidden = false;
    $('noticeTitle').textContent = S.tabTitle; $('noticeBody').textContent = S.tabBody;
    document.title = S.title;
    platform.storage.lock({wait: true}).then(() => platform.reload());
    return {blocked: true};
  }
  $('shell').hidden = phone;

  const ui = {sel: null, clip: null, band: 6, more: false, zoom: 40, playing: false, rec: null, arming: false, exporting: null, pos: 0,
    rev: 0, savedRev: 0, backedRev: 0, dirtyAt: 0, saving: false, alert: '', fxView: 'all', auto: false, autoKey: new Map(), rackOpen: false, takes: new Set(), hear: null, swap: null, loop: false, busy: {}, storage: 'ok',
    meters: {tracks: {}, L: 0, R: 0, acted: 0}, processing: false, mon: false, monDb: 0, monTold: false, monMoves: 0, monNow: null, monTrack: '', monHeard: 0, focus: null, curve: null, curveKey: '', ab: new Map(), compare: null, range: null};
  const sourcePeaks = new Map();

  // 聲卡要等使用者按一下才開，先留著，開了再一起送。
  const patches = new Map();
  let audioOn = false;
  // owns：成品交給混音器保管，聲卡還沒開之前先放這裡。
  // held：混音器手上有哪些版本，保留規則和它一樣。
  const held = new Map(), current = new Map();
  const buffers = data => [...new Set(data.map(x => x.buffer))];
  let exportSerial = 0;
  const sink = {
    owns: true,
    has(id, key) { return !!held.get(id)?.some(v => v.key === key); },
    setAudio(id, data, {key, keep}) {
      patches.delete(id);
      const list = (held.get(id) ?? []).filter(v => v.key !== key);
      list.unshift({key, keep, data: audioOn ? null : data});
      held.set(id, list.slice(0, keep)); current.set(id, key);
      if (audioOn) platform.audio.toMixer({type: 'audio', id, key, keep, data}, buffers(data));
    },
    show(id, key) { patches.delete(id); current.set(id, key); if (audioOn) platform.audio.toMixer({type: 'show', id, key}); },
    setPatch(id, patch) { patches.set(id, patch); if (audioOn) platform.audio.toMixer({type: 'patch', id, patch}); sendParams(); },
    remove(id) { held.delete(id); current.delete(id); patches.delete(id); if (audioOn) platform.audio.toMixer({type: 'remove', id}); },
    // 舊版先送，目前這版最後。
    flush() {
      for (const [id, list] of held) {
        for (const v of [...list].reverse()) if (v.data) { platform.audio.toMixer({type: 'audio', id, key: v.key, keep: v.keep, data: v.data}, buffers(v.data)); v.data = null; }
        platform.audio.toMixer({type: 'show', id, key: current.get(id)});
      }
    },
    async exportMix({tracks, limiter, reverb, busOnly, frames, keys, chunk, progress, stale, onChunk}) {
      if (!await ensureAudio()) throw new Error('audio');
      const serial = ++exportSerial, L = onChunk ? null : new Float32Array(frames), R = onChunk ? null : new Float32Array(frames);
      let lim = null;
      try { for (let from = 0; from < frames; from += chunk) {
        const n = Math.min(chunk, frames - from);
        // 聲卡停掉就不會有回音：等 15 秒當失敗，不能一直卡著。
        const m = await new Promise((resolve, reject) => {
          const end = (f, v) => { clearTimeout(timer); clearInterval(watch); off(); f(v); };
          const timer = setTimeout(() => end(reject, new Error('mixer')), 15000);
          const watch = setInterval(() => { if (stale()) end(resolve, null); }, 100);
          const off = platform.audio.onMixer(x => { if (x.type === 'export-chunk' && x.serial === serial && x.from === from) end(resolve, x); });
          platform.audio.toMixer({type: 'export', serial, from, n, last: from + n >= frames, keys, limiter, ...(from ? {} : {reverb, busOnly, tracks})});
        });
        if (!m) return null;
        if (m.error) throw new Error('mixer');
        if (m.moved) return {moved: true};
        if (onChunk) onChunk(m.L, m.R, from); else { L.set(m.L, from); R.set(m.R, from); }
        lim = m.limiter;
        progress((from + n) / frames);
        if (stale()) return null;
      } } finally { platform.audio.toMixer({type: 'export-end', serial}); }
      return {L, R, limiter: lim};
    },
    // 測試用
    fetch(id) { if (!audioOn) { const v = held.get(id)?.find(x => x.key === current.get(id)); return Promise.resolve(v?.data?.map(x => x.slice()) ?? null); } return new Promise(resolve => { const serial = ++exportSerial; const off = platform.audio.onMixer(x => { if (x.type === 'got' && x.serial === serial) { off(); resolve(x.data); } }); platform.audio.toMixer({type: 'get', id, serial}); }); }
  };
  let fx = null; // 即時效果鏈的控制，下面才建立
  const engine = new Engine({rate: RATE, renderer: platform.renderer, sink, parallel: platform.renderer.parallel ?? 2, onState: (id, st) => { ui.busy[id] = st; paintBusy(id); if (!st.busy) { sendParams(); if (ui.compare === id) platform.audio.toMixer({type: 'raw-gain', id, gain: matchGain(id, ui.compareLoud)}); if (id === ui.sel) fx?.update(); } if (st.code === 'fx') fxLost(); else if (st.error) toast(`${S.renderFail} ${st.error}`, 9000); paintStorage(); }});
  // 效果器沒下載到：每 15 秒和網路恢復時自動再試。不算當機。
  const fxDown = () => P().tracks.filter(t => ui.busy[t.id]?.code === 'fx' && !ui.busy[t.id].busy);
  let fxTimer = 0;
  function fxLost() {
    clearTimeout(fxTimer); fxTimer = setTimeout(() => { if (fxDown().length) sync(); }, 15000);
    if (ui.booting) { ui.booting = false; store.kv.del('boot').catch(() => {}); }
  }
  // 下載進度條至少顯示半秒，才看得清楚。
  let loadOff = 0, loading = {done: 0, total: 0};
  const loadText = ({done, total}) => total > 1 ? fill(S.fxLoadingMany, done, total) : S.fxLoading;
  // 匯出視窗開著時，要放在視窗裡才看得到。手機有自己的（onLoad）。
  const placeLoad = () => { const el = $('fxLoad'); if (mob) document.body.append(el); else if (ui.exporting) $('exportStatus').closest('.seal-row').after(el); else $('bypassNote').before(el); };
  platform.renderer.onLoading?.(now => {
    const {done, total} = now, el = $('fxLoad');
    loading = now;
    // 還在下載就重新整理，不算當機。
    if (ui.booting) store.kv.put('boot', total ? ui.bootTry - 1 : ui.bootTry).catch(() => {});
    if (total) ui.exporting?.onLoad?.(loadText(now), done / total);
    clearTimeout(loadOff);
    if (!total) { loadOff = setTimeout(() => { el.hidden = true; }, 500); return; }
    placeLoad();
    const text = loadText(now);
    el.hidden = false; el.classList.toggle('one', total === 1 && !done);
    el.querySelector('span').textContent = text; el.querySelector('b').style.width = `${done / total * 100}%`;
    el.setAttribute('aria-label', S.fxLoading); el.setAttribute('aria-valuetext', text); el.setAttribute('aria-valuemax', total);
    if (total === 1 && !done) el.removeAttribute('aria-valuenow'); else el.setAttribute('aria-valuenow', done);
  });
  platform.renderer.onOnline?.(() => { if (fxDown().length) sync(); });

  // 手機的復原只留 12 步，因為錄音都要留在記憶體裡。播放時也不放節拍器。
  const undo = phone ? 12 : 200, blank = () => ({...emptyProject(''), ...(phone ? {metronome: false} : {})});
  let store, doc;
  try { store = new DraftStore(await platform.storage.open()); } catch { ui.storage = 'off'; store = new DraftStore(new MemoryKV()); }
  const loaded = await store.load();
  let notice = '';
  // 讀不懂的草稿搬不走，這次就不存檔，免得蓋掉它。
  if (loaded.error === 'newer') ui.storage = 'newer';
  else if (loaded.error === 'read') ui.storage = 'read';
  else if (loaded.error) { if (loaded.kept) notice = S.draftBroken; else ui.storage = 'read'; }
  if (loaded.project) {
    for (const [id, a] of loaded.audio) { engine.addSource(id, a); sourcePeaks.set(id, peaks(a)); }
    doc = new Doc(loaded.project, {onChange: changed, limit: undo});
    notice = loaded.missing.length ? fill(S.draftMissing, loaded.missing.length) : S.draftLoaded;
  } else {
    doc = new Doc(blank(), {onChange: changed, limit: undo});
  }
  let persisted = null;
  if (ui.storage === 'ok') platform.storage.persist().then(v => { persisted = v; });
  const P = () => doc.project;
  ui.sel = P().tracks.find(t => t.kind === 'vocal')?.id ?? 'backing';
  // 收合是畫面偏好，不進專案。
  ui.rackOpen = await store.kv.get('rack').catch(() => null) === 'open';
  const layout = phone ? null : createLayout({heads: $('trackHeaders'), wrap: $('lanesWrap'), rack: $('rack'), tracks: () => P().tracks, isEmpty: () => !P().tracks.some(t => t.clips.length),
    fitRack: () => showRack(), name: t => trackName(t), text: () => S, busy: () => !!(drag || turn || swipe), extra: id => takeRows(track(P(), id)).length * TAKE_H, save: v => { if (!ui.wiping) store.kv.put('layout', v).catch(() => {}); }, onFirst: () => toast(S.layoutTold, 7000),
    moved: () => { placeBar(); scrollRuler(); cancelAnimationFrame(waveRaf); waveRaf = requestAnimationFrame(drawWaves); if (ui.rackOpen) rack.tick(live()); }});
  const sizes = phone ? null : await store.kv.get('layout').catch(() => null);

  const rackText = () => ({tools: Object.fromEntries(Object.entries(L.tools).map(([id, t]) => [id, {...t, params: paramNames(id, lang)}])), eqTypes: EQ_TYPES[lang], roots: L.roots, scales: L.scales, ui: S});
  let rack = createToolRack($('toolRack'), {defs: TOOLS, text: rackText(), art, graphs: GRAPHS, onAction: rackAction});
  // EQ 曲線要用真的核心量，打開面板才下載。
  let eqProbe = null, eqAsked = 0;
  const openSlot = t => t.chain.find(s => keyOf(s) === t.open) ?? t.chain[0];
  // 只補曲線，不重建面板（可能正拖著滑桿）。
  function showCurve() {
    const eq = openSlot(sel());
    if (mob && !mob.fxOpen() || eq?.id !== 'eq' || rack?.view?.open !== keyOf(eq)) return;
    ui.curve = eqProbe.measure(eq.values); ui.curveKey = JSON.stringify(eq.values);
    rack.update({...rack.view, chain: sel().chain, curve: ui.curve});
  }
  function wantEq() {
    if (eqProbe || performance.now() < eqAsked) return;
    eqAsked = Infinity;
    platform.renderer.core('eq').then(m => EqProbe.open(m, RATE)).then(p => { eqProbe = p; showCurve(); }, () => { eqAsked = performance.now() + 5000; });
  }

  // ===== 存檔與重剪排程 =====
  let turn = null; // 正在轉的增益旋鈕
  let saveTimer = 0, syncTimer = 0;
  function changed() {
    if (ui.compare) { const t = track(P(), ui.compare); if (!t || inputKey(t, P()) !== ui.compareKey) compare(false); } // 片段動過，原音要重組
    // 即時在跑就不急著重算，聽到的已經是新的
    fx?.update(); followMon();
    clearTimeout(syncTimer); syncTimer = setTimeout(sync, fx?.active(ui.sel) ? 900 : 120);
    // 停手 0.7 秒就存，最多 5 秒存一次。
    if (ui.rev === ui.savedRev) ui.dirtyAt = Date.now();
    ++ui.rev;
    // 復原或刪除也可能讓片段不出聲：不等重剪，先蓋掉
    if (P().tracks.some(t => engine.gates(t, P()).length)) sendParams();
    clearTimeout(saveTimer); saveTimer = setTimeout(save, Math.max(0, Math.min(700, ui.dirtyAt + 5000 - Date.now())));
    paintUndo(); paintSave();
  }
  // 先算正在編輯的軌與播放頭附近（或循環的片段）。
  function focus() {
    // 剛換了一段：先算那裡，馬上聽才不會還是舊的
    if (ui.swap) return engine.setFocus({...ui.swap, to: Math.min(ui.swap.to, ui.swap.from + 15 * RATE)});
    const lr = loopRange();
    const from = ui.loop && lr ? lr[0] : Math.max(0, Math.round(ui.pos - .5 * RATE));
    const to = ui.loop && lr ? Math.min(lr[1], lr[0] + 15 * RATE) : from + 6 * RATE;
    engine.setFocus({track: ui.sel, from, to});
  }
  function sync() {
    if (ui.held) return; // 上次打開時當掉：先讓使用者下載備份
    engine.dropUnused(doc.referenced());
    focus();
    fx?.update();
    engine.sync(P()).then(() => { if (ui.booting && !engine.busy) { ui.booting = false; store.kv.del('boot').catch(() => {}); } }, () => {}); // 失敗由 onState 告知
    sendParams();
  }
  // 播放時，正在編輯的那軌即時跑效果器。手機省記憶體，太長的歌不開。
  const history = new Map(), scope = {in: new Spectrum(2048), out: new Spectrum(2048)}; // 即時錶頭的紀錄：工具 → [{at, values}]
  fx = createLive({platform, engine, rate: RATE, project: P, onState: () => paintLive(),
    wanted: () => audioOn && !ui.rec && !ui.arming && !ui.hear && !ui.exporting && (!phone || projectFrames(P()) < 6 * 60 * RATE) && (phone ? mob?.fxOpen?.() : ui.rackOpen) ? ui.sel : null});
  function liveMeter(m) {
    if (m.id !== ui.sel) return;
    for (const [id, v] of Object.entries(m.tools)) { const h = history.get(id) ?? []; if (h.length && m.pos <= h.at(-1).at) h.length = 0; h.push({at: m.pos, v}); if (h.length > 200) h.shift(); history.set(id, h); }
    if (m.tap) { scope.in.feed(m.scope[0]); scope.out.feed(m.scope[1]); scope.tool = m.tap; }
  }
  const paintLive = () => { if (!mob || mob.fxOpen()) rack?.live(!!fx?.active(ui.sel)); };
  // 音檔和引用它的專案都存好，才能刪錄音日誌。
  const journals = new Map();
  const canSave = () => ui.storage === 'ok' || ui.storage === 'full' || ui.storage === 'write';
  async function save() {
    clearTimeout(saveTimer);
    if (!canSave() || ui.wiping) return false;
    const rev = ui.rev, p = P();
    ui.saving = true; paintSave();
    try {
      await store.save(p, id => engine.sources.get(id), doc.referenced());
      ui.savedRev = Math.max(ui.savedRev, rev);
      ui.storage = 'ok';
      for (const [id, j] of journals) if (store.safe.has(id)) { journals.delete(id); j.remove().catch(() => {}); }
      if (ui.rev !== ui.savedRev) { ui.dirtyAt = Date.now(); saveTimer = setTimeout(save, 700); }
      return true;
    } catch (e) {
      ui.storage = e.code === 'quota' ? 'full' : 'write';
      saveTimer = setTimeout(save, 15000); // 空間清出來之後自己會好
      return false;
    } finally { ui.saving = false; paintStorage(); paintSave(); }
  }
  const hasClips = () => P().tracks.some(t => t.clips.length), hasSound = () => hasClips() || P().tracks.some(t => t.takes);
  // 關掉分頁會掉東西：正在錄、還沒存、或存不了又沒下載備份。
  const atRisk = () => !ui.wiping && !!(ui.rec || (hasSound() && ui.rev !== ui.savedRev && ui.rev !== ui.backedRev));
  addEventListener('beforeunload', e => { if (atRisk()) { e.preventDefault(); e.returnValue = ''; } });
  const settle = () => { ui.rec?.journal?.flush(); if (ui.rev !== ui.savedRev) save(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') settle(); });
  addEventListener('pagehide', settle);
  function saveText() {
    const at = !canSave() ? 'no' : ui.saving || ui.rev !== ui.savedRev ? 'wait' : 'ok';
    const backed = hasSound() && ui.backedRev !== ui.rev;
    const text = at === 'no' ? S.saveNo : !hasSound() ? S.dataBtn : at === 'wait' ? S.saveWait : backed ? S.saveOk : S.saveBacked;
    return {text, data: {state: hasSound() || at === 'no' ? at : 'ok', backup: hasSound() && at === 'ok' && backed ? 'none' : ''}};
  }
  function paintSave() {
    if (mob) return mob.paint();
    // 沒存成功時一定寫出文字。小圓點：還沒下載備份。
    const el = $('saveChip'), {text, data} = saveText();
    $('saveTxt').textContent = text; el.setAttribute('aria-label', `${S.dataBtn}：${text}`); Object.assign(el.dataset, data);
  }
  function change(label, fn, merge) {
    if (turn && merge !== turn.key) endTurn(); // 例如轉到一半，匯入剛好完成
    try { const ok = doc.change(label, fn, merge); return ok; } catch (e) { toast(e?.code === 'long' ? S.tooFar : String(e?.message ?? e), 7000); return false; }
  }

  // ===== 文字 =====
  function applyLang() {
    S = STUDIO[lang]; L = texts(lang);
    document.documentElement.lang = lang === 'zh-TW' ? 'zh-Hant-TW' : lang;
    document.title = S.title;
    paintText();
    document.querySelectorAll('[data-tip]').forEach(el => { el.setAttribute('aria-label', S[el.dataset.tip]); });
    paintSettings();
    rack = createToolRack($('toolRack'), {defs: TOOLS, text: rackText(), art, graphs: GRAPHS, onAction: rackAction});
    if (mob) return mob.speak();
    paintAll();
  }

  // ===== 設定 =====
  // 選了就記住；存不了時這次仍然會換。
  let choice = platform.language.saved() ?? 'auto';
  function paintSettings() { for (const r of document.querySelectorAll('[name=lang]')) r.checked = r.value === choice; }
  function setLang(v) {
    choice = v;
    if (!platform.language.keep(v === 'auto' ? null : v)) toast(S.langUnsaved, 7000);
    lang = v === 'auto' ? pickLang(null, null, platform.language.prefers()) : v;
    help?.hide(); applyLang();
  }
  document.querySelectorAll('[name=lang]').forEach(r => { r.onchange = () => setLang(r.value); });
  $('rowLayout').hidden = phone;
  if (layout) $('setLayout').onclick = () => { layout.reset(); toast(S.layoutDone, 3000); };
  $('btnSettings').onclick = () => { paintSettings(); $('devNote').textContent = ''; paintDevices(); $('settingsDlg').showModal(); };

  // 錄音中不能換；給過麥克風權限才列得出裝置。
  async function paintDevices(list = null) {
    const d = list ?? await platform.audio.devices(), off = busyRec() || !!ui.calib;
    for (const [id, kind, items] of [['devIn', 'in', d.inputs], ['devOut', 'out', d.outputs]]) {
      const now = d.chosen[kind], known = !now || items.some(x => x.id === now);
      $(id).innerHTML = `<option value="">${esc(S.devDefault)}</option>${items.map((x, i) => `<option value="${esc(x.id)}">${esc(x.label || `${S[kind === 'in' ? 'devIn' : 'devOut']} ${i + 1}`)}</option>`).join('')}${known ? '' : `<option value="${esc(now)}">${esc(S.devAway)}</option>`}`;
      $(id).value = now;
      $(id).disabled = off || (kind === 'out' && !d.canOut);
    }
    $('devAsk').hidden = d.named || off || platform.audio.micMissing();
    $('devFixed').hidden = d.canOut;
  }
  const outText = (used, away) => used === null ? S.outSlow : used === 'kept' ? S.outKept : away;
  for (const [id, kind] of [['devIn', 'in'], ['devOut', 'out']]) $(id).onchange = async () => {
    const r = await platform.audio.choose(kind, $(id).value);
    if (r.late) return;
    $('monResult').textContent = ''; ui.monMs = null;
    $('devNote').textContent = r.used !== true ? outText(r.used, S.outFail) : `${S.devChanged}${r.saved ? '' : ` ${S.langUnsaved}`}`;
  };
  // 列裝置、錄音、量測共用麥克風，一次只能一個。
  $('devAsk').onclick = async () => { if (busyRec() || ui.calib || ui.listing) return; const mine = ui.listing = {}; $('devAsk').disabled = true; try { await paintDevices(await platform.audio.askDevices()); $('devIn').focus(); } catch (e) { if (e.code !== 'cancelled') $('devNote').textContent = S[e.code] ?? S.nomic; } finally { if (ui.listing === mine) { ui.listing = null; idleMic(); } $('devAsk').disabled = false; } };
  // 關視窗的當下就取消。close 事件晚一步，那時視窗可能又打開了，只當備援。
  function onShut(id, close, busy) {
    const d = $(id), cancel = () => { if (busy()) releaseMic(); };
    $(close).onclick = () => { d.close(); cancel(); };
    d.addEventListener('cancel', cancel); // Esc、手機的返回鍵
    d.addEventListener('close', () => { if (!d.open) cancel(); });
  }
  onShut('settingsDlg', 'settingsClose', () => ui.listing);
  platform.audio.onDevices(e => { $('monResult').textContent = ''; ui.monMs = null; if (ui.calib) releaseMic(S.latMoved); if (e.outLost) toast(S.outGone, 9000); if ($('settingsDlg').open) paintDevices(); });
  $('setRec').onclick = () => { $('settingsClose').click(); $('latChip').click(); };

  // ===== 音軌名稱 =====
  const vocals = () => P().tracks.filter(t => t.kind === 'vocal');
  const trackName = t => t.name || (t.kind === 'backing' ? S.backingName : fill(S.vocalName, vocals().indexOf(t) + 1));
  const trackTag = t => t.kind === 'backing' ? S.backing : vocals().indexOf(t) === 0 ? S.lead : S.harmony;
  const busyRec = () => !!(ui.rec || ui.arming);
  const locked = () => { if (busyRec()) { toast(S.recLocked); return true; } return false; };
  const sel = () => track(P(), ui.sel) ?? P().tracks[0];

  // ===== 畫面 =====
  const lenFrames = () => Math.max(projectFrames(P()) + 10 * RATE, ...P().tracks.flatMap(t => (t.takes ?? []).map(k => k.at + k.length)), 60 * RATE);
  const px = f => f / RATE * ui.zoom, fr = x => x / ui.zoom * RATE;
  function paintAll() { if (mob) return mob.paint(); paintTop(); paintHeaders(); paintLanes(); paintRuler(); paintRack(); paintUndo(); paintStorage(); paintSave(); paintTransport(); }
  function paintTop() {
    if (mob) return mob.paint();
    const p = P();
    if (document.activeElement !== $('projName')) $('projName').value = p.name || S.untitled;
    $('timeTot').textContent = fmtTime(projectFrames(p) / RATE);
    if (document.activeElement !== $('bpmNum')) $('bpmNum').value = p.bpm;
    $('btnMetro').setAttribute('aria-pressed', p.metronome);
    $('btnSnap').setAttribute('aria-pressed', p.snap);
    $('latChip').setAttribute('aria-label', fill(S.latency, Math.round(p.latencyMs)));
    $('btnExport').disabled = busyRec() || !hasClips();
    $('btnAddVocal').disabled = vocals().length >= MAX_VOCALS;
  }
  function paintUndo() { if (mob) return mob.paint(); $('btnUndo').disabled = !doc.canUndo || busyRec(); $('btnRedo').disabled = !doc.canRedo || busyRec(); }
  function paintTransport() {
    if (mob) return mob.paint();
    $('btnPlay').setAttribute('aria-pressed', ui.playing && !ui.rec);
    const going = ui.playing && !ui.rec;
    $('btnPlay').innerHTML = icon(going ? 'pause' : 'play'); $('btnPlay').setAttribute('aria-label', going ? S.pause : S.play);
    // 準備中和預備拍一定要有字；錄音中用停止方塊和紅框表示。
    const wait = ui.arming ? S.recArming : ui.rec?.counting ? S.recCountIn : '';
    $('btnRec').setAttribute('aria-pressed', !!ui.rec); $('btnRec').setAttribute('aria-label', ui.rec ? S.stopRec : S.rec);
    $('btnMon').setAttribute('aria-pressed', ui.mon); $('btnMon').classList.toggle('live', platform.audio.monitor.on);
    $('btnRec').innerHTML = icon(ui.rec ? 'stop' : 'rec'); $('recTxt').textContent = wait; $('recTxt').hidden = !wait;
    $('btnRec').disabled = ui.arming; $('btnExport').disabled = busyRec() || !hasClips();
    document.body.classList.toggle('playing', ui.playing); document.body.classList.toggle('recording', !!ui.rec);
    document.body.style.setProperty('--beat-ms', `${Math.round(60000 / P().bpm)}ms`);
    paintUndo();
    $('btnLoop').setAttribute('aria-pressed', ui.loop);
  }
  // 錄音警告和存檔警告都要看得到。ui.alert 存文字代號，換語言時才跟著換。
  const alerts = () => [ui.alert && S[ui.alert], {off: S.storageOff, full: S.storageFull, write: S.storageWrite, newer: S.storageNewer, read: S.storageRead}[ui.storage], ...fxDown().map(t => fill(engine.current.has(t.id) ? S.fxFail : S.fxNone, trackName(t)))].filter(Boolean);
  function paintStorage() {
    if (mob) return mob.paint();
    const msgs = alerts();
    let bar = document.querySelector('.storage-bar');
    if (!msgs.length) { bar?.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.className = 'storage-bar'; bar.setAttribute('role', 'alert'); document.querySelector('.pool').append(bar); }
    if (bar.dataset.msg !== msgs.join('\n')) { bar.dataset.msg = msgs.join('\n'); bar.replaceChildren(...msgs.map(m => Object.assign(document.createElement('p'), {textContent: m}))); if (fxDown().length) bar.append(Object.assign(document.createElement('button'), {type: 'button', className: 't-btn', textContent: S.fxRetry, onclick: () => sync()})); }
  }
  let toastTimer = 0;
  function toast(msg, ms = 4200) {
    if (mob) return mob.toast(msg, ms);
    const t = $('toast');
    t.textContent = msg; t.hidden = !msg;
    clearTimeout(toastTimer);
    if (msg) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  function paintHeaders() {
    if (mob) return mob.paint();
    const p = P(), anySolo = p.tracks.some(t => t.solo && !t.mute), at = document.activeElement?.closest?.('#trackHeaders .th-row [data-act]'), on = document.activeElement?.closest?.('[data-take-act]');
    const kept = on && [on.parentElement.dataset.take, on.dataset.takeAct];
    const back = at && [at.closest('.th-row').dataset.track, at.dataset.act];
    const btn = (t, act, ic, label, extra = '') => `<button type="button" class="trk-btn ${act}" data-act="${act}" data-help="${act}" aria-label="${esc(label)}"${extra}>${icon(ic)}</button>`;
    $('trackHeaders').innerHTML = p.tracks.map(t => {
      const isSel = t.id === ui.sel, name = esc(trackName(t)), press = v => ` aria-pressed="${!!v}"`;
      return `<div class="th-row${ui.auto ? ' autos' : ''}${isSel ? ' selected' : ''}${t.mute || (anySolo && !t.solo) ? ' silent' : ''}" data-track="${t.id}" data-help="track" style="--t-color:${t.color};height:${layout.height(t.id)}px">
        <div class="th-top"><span class="th-tag" role="img" aria-label="${esc(trackTag(t))}">${icon(t.kind === 'backing' ? 'note' : vocals().indexOf(t) === 0 ? 'mic' : 'mics')}</span><span class="th-name">${name}</span>
          ${t.takes ? `<button type="button" class="th-takes" data-act="takes" data-help="takes" aria-expanded="${ui.takes.has(t.id)}">${icon('takes')}<span>${t.takes.length}</span></button>` : ''}${ui.auto ? autoNow(t) : E.automated(t).length ? `<button type="button" class="trk-btn th-auto" data-act="auto-open" data-help="autoOpen" aria-label="${esc(fill(S.autoOpen, trackName(t)))}">${icon('auto')}</button>` : ''}<button type="button" class="th-fx-badge" data-act="fx"data-help="fx">${icon('fx')}<span data-busy="${t.id}"></span></button>
          ${t.kind === 'vocal' ? `<button type="button" class="th-x" data-act="remove" data-help="removeTrack" aria-label="${esc(S.removeTrack)}">${icon('close')}</button>` : ''}</div>
        <div class="th-bot">${btn(t, 'mute', 'mute', S.muteTip, press(t.mute))}${btn(t, 'solo', 'solo', S.soloTip, press(t.solo))}${t.kind === 'vocal' ? btn(t, 'arm', 'rec', S.armTip, press(t.arm)) : '<span class="trk-gap"></span>'}
          ${ui.auto ? autoHead(t) : `<input type="range" class="ss-range" data-act="vol" data-help="${t.auto?.vol ? 'fxAuto' : 'vol'}" min="-36" max="6" step="0.5" value="${t.vol}" aria-label="${esc(fill(S.vol, trackName(t)))}"${t.auto?.vol ? ` disabled data-ride="${t.id}"` : ''}>
          <input type="range" class="ss-range pan-range" data-act="pan" data-help="${t.auto?.pan ? 'fxAuto' : 'pan'}" min="-50" max="50" step="1" value="${Math.round(t.pan * 50)}" aria-label="${esc(fill(S.pan, trackName(t)))}"${t.auto?.pan ? ` disabled data-ride="${t.id}"` : ''}>
          <span class="th-db">${fmtDb(t.vol)}</span>`}
        </div>
        <div class="th-meter" aria-hidden="true"><i data-meter="${t.id}" style="--lvl:0%"></i></div>
        <div class="grip grip-y" role="separator" tabindex="0" aria-orientation="horizontal" data-act="size" data-help="sizeRow"></div></div>${takeRows(t).map((k, i) => `<div class="tk-head" data-track="${t.id}" data-take="${k.id}" role="group" style="height:${TAKE_H}px"><span class="tk-name">${esc(takeName(k, i))}</span>${[['hear', 'solo', S.takeHear], ['swap', 'swap', S.takeSwap], ['use', 'check', S.takeUse], ['drop', 'close', S.takeDrop]].map(([act, ic, label]) => `<button type="button" class="trk-btn tk-${act}" data-take-act="${act}" data-help="take-${act}" aria-label="${esc(label)}">${icon(ic)}</button>`).join('')}</div>`).join('')}`;
    }).join('');
    $('trackHeaders').querySelectorAll('input[type=range]').forEach(syncRange);
    layout.applyRows();
    for (const t of p.tracks) paintBusy(t.id);
    paintTakes(); paintRides();
    if (kept) document.querySelector(`.tk-head[data-take="${kept[0]}"] [data-take-act="${kept[1] === 'swap' ? 'use' : kept[1]}"]`)?.focus(); // 改用之後「改用這次」就停用了
    if (back) document.querySelector(`.th-row[data-track="${back[0]}"] [data-act="${back[1]}"]`)?.focus();
  }
  // ===== 多次錄音（take）：標頭按「N」展開，每次錄音一列；橫著刷一段就換進成品 =====
  const TAKE_H = 34;
  const takeRows = t => ui.takes.has(t?.id) ? t.takes ?? [] : [];
  const takeName = (k, i) => k.name || fill(S.clipName, i + 1);
  // 只更新狀態，不重畫，手勢中才不會斷
  function paintTakes() {
    const p = P(), picked = ui.clip && findClip(p, ui.clip);
    for (const t of p.tracks) {
      const open = ui.takes.has(t.id), btn = document.querySelector(`.th-row[data-track="${t.id}"] .th-takes`);
      btn?.setAttribute('aria-label', `${fill(S.takesCount, t.takes.length)}：${open ? S.takesClose : S.takesOpen}`);
      takeRows(t).forEach((k, i) => {
        const row = document.querySelector(`.tk-head[data-take="${k.id}"]`), lane = document.querySelector(`.tk-lane[data-take="${k.id}"]`), use = E.takeUse(t, k);
        if (lane) lane.querySelector('.tk-uses').innerHTML = use.map(u => `<i class="${u.moved ? 'moved' : ''}" style="left:${px(u.from)}px;width:${Math.max(2, px(u.to - u.from))}px"></i>`).join('');
        if (!row) return;
        const where = use.map(u => `${fmtTime(u.from / RATE)}–${fmtTime(u.to / RATE)}`).join(S.listSep);
        row.classList.toggle('used', use.length > 0);
        row.setAttribute('aria-label', `${takeName(k, i)}：${use.length ? fill(S.takeUsed, where) : S.takeUnused}`);
        const c = picked?.track.id === t.id && picked.clip;
        row.querySelector('.tk-swap').disabled = !(c && c.source !== k.source && c.at < k.at + k.length && c.at + c.length > k.at);
        row.querySelector('.tk-hear').setAttribute('aria-pressed', ui.hear === k.id);
      });
    }
  }
  function toggleTakes(id) {
    const t = track(P(), id);
    if (!t?.takes) return;
    if (!ui.takes.delete(id)) ui.takes.add(id); else if (t.takes.some(k => k.id === ui.hear)) unhear();
    paintHeaders(); paintLanes();
  }
  function useTake(id, from, to) {
    if (locked()) return;
    let clip = null, left = false;
    if (!change('take', p => { clip = E.useTake(p, id, from, to); if (!clip) return false; left = E.unsoloClips(p); })) return;
    unhear();
    const f = findClip(P(), clip.id);
    if (ui.sel !== f.track.id) { ui.sel = f.track.id; ui.more = false; paintRack(); }
    ui.clip = clip.id;
    // 播放線在換過的範圍裡，就從那裡先算
    const a = Math.max(0, Math.round(from ?? clip.at)), b = Math.round(to ?? clip.at + clip.length);
    ui.swap = {track: f.track.id, from: ui.pos > a && ui.pos < b ? Math.max(a, Math.round(ui.pos - .5 * RATE)) : a, to: b};
    clearTimeout(syncTimer); sync(); ui.swap = null;
    paintHeaders(); paintLanes(); paintTop();
    if (left) toast(S.soloOff, 7000);
  }
  // 試聽：另外放一軌乾聲進混音器，原本那軌先靜音。不進專案，也不影響匯出。
  const HEAR = 'take#dry';
  function unhear() {
    if (!ui.hear) return;
    ui.hear = null; platform.audio.toMixer({type: 'remove', id: HEAR}); sendParams(); paintTakes();
  }
  async function hearTake(id) {
    if (locked()) return;
    if (ui.hear === id) { if (ui.playing) stop(); return unhear(); }
    if (!await ensureAudio()) return;
    const f = E.findTake(P(), id);
    if (!f || busyRec()) return;
    const k = f.take, src = engine.sources.get(k.source);
    if (!src) return;
    const data = assemble([k], {[k.source]: src}, P().sources, k.at + k.length, src.length, RATE);
    if (ui.playing) stop();
    ui.hear = id;
    platform.audio.toMixer({type: 'audio', id: HEAR, data}, buffers(data));
    sendParams(); paintTakes();
    play(ui.pos >= k.at && ui.pos < k.at + k.length - RATE / 10 ? ui.pos : k.at);
  }
  // 聽到的不是最終版時，一定要看得到狀態。
  const busyText = st => st?.queued ? S.queued : st?.preview ? fill(S.busyPreview, Math.round((st.progress ?? 0) * 100)) : fill(S.busy, Math.round((st?.progress ?? 0) * 100));
  function paintBusy(id) {
    if (mob) return mob.paint();
    const el = document.querySelector(`[data-busy="${id}"]`), t = track(P(), id), st = ui.busy[id];
    if (el && t) {
      el.classList.toggle('busy', !!st?.busy);
      el.classList.toggle('preview', !!st?.preview);
      const n = t.chain.filter(s => s.on).length;
      // 全部旁通時不能只寫數量，會以為有在作用。
      el.textContent = st?.busy ? busyText(st) : t.bypassAll && t.chain.length ? S.off : n || '';
      el.parentElement.setAttribute('aria-label', `${S.rackName}：${st?.busy ? busyText(st) : t.bypassAll && t.chain.length ? S.bypassedAll : t.chain.length ? fill(S.tools, n) : S.noTools}`);
      el.parentElement.classList.toggle('off', !!(t.bypassAll && t.chain.length));
    }
    if (id === ui.sel) rackStatus();
    const chip = $('syncChip');
    if (chip) { const any = Object.values(ui.busy).some(s => s?.busy); chip.hidden = !any; chip.textContent = S.syncing; }
  }
  const syncRange = i => { i.style.setProperty('--attr-min', i.min || 0); i.style.setProperty('--attr-max', i.max || 100); i.style.setProperty('--control-value', i.value); };

  function paintRuler() {
    if (mob) return;
    const total = lenFrames(), width = px(total), bar = beatFrames(P().bpm, RATE) * P().beatsPerBar;
    let step = 1;
    while (px(bar * step) < 64) step *= 2;
    const cells = [];
    for (let k = 0; k * bar < total; k += step) {
      const s = k * bar / RATE;
      cells.push(`<div class="r-cell" style="left:${px(k * bar)}px;width:${px(bar * step)}px"><span>${k + 1}</span><span class="r-time">${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}</span></div>`);
    }
    $('rulerTicks').innerHTML = cells.join('') + '<div class="loop-range" id="loopRange" hidden></div>'; paintRange();
    $('rulerTicks').style.width = `${width}px`;
    $('lanesInner').style.width = `${width}px`;
    $('lanesWrap').style.setProperty('--bar', `${px(bar)}px`);
    $('lanesWrap').style.setProperty('--beat', `${px(bar / P().beatsPerBar)}px`);
    scrollRuler();
  }
  const scrollRuler = () => { $('rulerTicks').style.transform = `translateX(${-$('lanesWrap').scrollLeft}px)`; };

  function paintLanes() {
    if (mob) return mob.paint();
    endSwipe(false); // 列會整個換掉，手勢接不下去
    const p = P(), anySolo = p.tracks.some(t => t.solo && !t.mute), lone = soloing(p), empty = !p.tracks.some(t => t.clips.length);
    // 所有片段共用一個 Tab 停點；重畫後還原焦點
    const stop = (findClip(p, ui.clip) ?? {clip: p.tracks.flatMap(t => t.clips)[0]}).clip?.id, had = document.activeElement?.closest?.('#lanes .clip')?.dataset.clip;
    $('lanesInner').style.setProperty('--len', `${px(lenFrames())}px`);
    $('lanes').innerHTML = p.tracks.map(t => {
      const silent = t.mute || (anySolo && !t.solo);
      let inner = t.clips.map(c => `<div class="clip${c.id === ui.clip ? ' sel' : ''}${clipHeard(c, lone) ? '' : ' off'}" data-clip="${c.id}" tabindex="${c.id === stop ? 0 : -1}" role="button" aria-pressed="${c.id === ui.clip}" aria-label="${esc(fill(S.clipBar, c.name || p.sources[c.source]?.name || ''))}" data-help="clip" style="left:${px(c.at)}px;width:${Math.max(2, px(c.length))}px;--c-bg:${t.color}">
          <div class="clip-hdr">${c.mute ? '<em class="clip-tag m">M</em>' : ''}${c.solo ? '<em class="clip-tag s">S</em>' : ''}${c.gain ? `<em class="clip-tag">${fmtDb(c.gain)}</em>` : ''}<span>${p.sources[c.source]?.missing ? `<b class="clip-lost">${esc(S.clipLost)}</b> ` : ''}${esc(c.name || p.sources[c.source]?.name || '')}</span></div><canvas></canvas><i class="edge l"></i><i class="edge r"></i></div>`).join('');
      const drop = (ic, title, acts) => `<div class="drop-zone">${icon(ic)}<b>${esc(title)}</b>${acts}</div>`, pick = (act, ic, text) => `<button type="button" class="t-btn" data-act="${act}">${ic ? icon(ic) : ''}${esc(text)}</button>`;
      if (empty && t.kind === 'backing') inner = drop('note', S.dropBacking, pick('pick-backing', '', S.pickBacking));
      else if (empty && t.id === vocals()[0]?.id) inner = drop('mic', S.dropVocal, pick('rec', 'rec', S.startRec) + pick('pick-vocal', '', S.importVocal));
      return `<div class="lane${t.id === ui.sel ? ' selected' : ''}${silent ? ' muted' : ''}" data-track="${t.id}" data-help="lane" style="height:${layout.height(t.id)}px">${inner}${ui.auto ? autoLane.html(t) : ''}</div>${takeRows(t).map(k => `<div class="tk-lane" data-track="${t.id}" data-take="${k.id}" data-help="takeLane" style="height:${TAKE_H}px;--c-bg:${t.color}"><div class="tk-clip" data-take="${k.id}" style="left:${px(k.at)}px;width:${Math.max(2, px(k.length))}px"><canvas></canvas></div><div class="tk-uses"></div></div>`).join('')}`;
    }).join('');
    if (had) document.querySelector(`.clip[data-clip="${findClip(p, had) ? had : stop}"]`)?.focus({preventScroll: true});
    layout.applyRows(); paintPlayhead(); placeBar(); paintTakes();
    requestAnimationFrame(drawWaves);
  }
  // 只畫看得到的那一段，才不會超過畫布上限。
  function drawWaves() {
    const wrap = $('lanesWrap'), left = wrap.scrollLeft, right = left + wrap.clientWidth;
    for (const el of document.querySelectorAll('.clip,.tk-clip')) {
      const k = el.dataset.take && E.findTake(P(), el.dataset.take), f = k ? {track: k.track, clip: k.take} : findClip(P(), el.dataset.clip);
      if (!f) continue;
      const cv = el.querySelector('canvas'), cl = px(f.clip.at), cw = px(f.clip.length);
      const a = Math.max(0, left - cl - 50), b = Math.min(cw, right - cl + 50);
      if (b <= a) { cv.style.display = 'none'; continue; }
      cv.style.display = ''; cv.style.position = 'absolute'; cv.style.left = `${a}px`; cv.style.top = `${el.clientHeight < 44 ? 0 : 18}px`; cv.style.width = `${b - a}px`;
      const h = el.clientHeight - (el.clientHeight < 44 ? 0 : 18), dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = Math.round((b - a) * dpr); cv.height = Math.round(h * dpr); cv.style.height = `${h}px`;
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = 'rgba(25,63,70,.18)'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(b - a, h / 2); g.stroke();
      const pk = sourcePeaks.get(f.clip.source);
      if (!pk) continue;
      g.fillStyle = f.track.wave;
      const per = RATE / ui.zoom, up = 10 ** ((f.clip.gain ?? 0) / 20); // 每個像素幾個樣本
      for (let x = 0; x < b - a; ++x) {
        const s0 = f.clip.offset + (a + x) * per, s1 = s0 + per;
        let lo = 0, hi = 0;
        for (let k = Math.floor(s0 / PEAK_HOP); k <= Math.floor(s1 / PEAK_HOP) && k < pk.lo.length; ++k) { if (pk.lo[k] < lo) lo = pk.lo[k]; if (pk.hi[k] > hi) hi = pk.hi[k]; }
        const y0 = Math.max(0, h / 2 - hi * up * h * .46), y1 = Math.min(h, h / 2 - lo * up * h * .46);
        g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }
  }
  function paintPlayhead() {
    if (mob) return mob.tick();
    $('playhead').style.left = `${px(ui.pos)}px`;
    $('timeCur').textContent = fmtTime(Math.max(0, ui.pos) / RATE);
    paintRides();
  }

  // ===== 效果鏈 =====
  function paintRack() {
    const t = sel();
    // 換軌就回到平常的聲音，不會有哪一軌一直停在原音或只聽。收起來時看不到「只聽」，也要結束；「聽原音」的按鈕還在，留著。
    if (fx.monitor && (fx.monitor.track !== t.id || !mob && !ui.rackOpen)) fx.setMonitor(null);
    if (ui.compare && ui.compare !== t.id) { compare(false); return; }
    if (mob) { mob.paint(); if (mob.fxOpen()) fillRack(t); return; }
    $('rackTrackPill').textContent = trackName(t);
    $('rackTrackPill').style.setProperty('--t-color', t.color);
    $('btnBypassAll').setAttribute('aria-pressed', t.bypassAll || ui.compare === t.id); $('btnBypassAll').setAttribute('aria-label', S.bypassAll);
    $('bypassNote').textContent = t.bypassAll && t.chain.length ? S.bypassedAll : ui.compare === t.id ? S.comparing : '';
    $('btnBypassAll').hidden = !t.chain.length;
    $('presetsBar').innerHTML = icon('wand') + Object.keys(L.scenes).map(id => `<button type="button" class="preset-chip" data-preset="${id}" data-help="scene:${id}" aria-pressed="${t.preset === id}">${esc(L.scenes[id][0])}</button>`).join('');
    // 收合時的摘要。
    $('rackMini').innerHTML = t.chain.map(s => `<button type="button" class="mini-tool${s.on && !t.bypassAll ? '' : ' off'}" data-mini="${keyOf(s)}" data-help="tool:${s.id}" aria-label="${esc(fxName(t.chain, s, L.tools[s.id].fn))}：${s.on && !t.bypassAll ? S.on : S.off}"><img src="${art[s.id]}" alt=""></button>`).join('');
    fillRack(t);
    setRack(ui.rackOpen);
  }
  // 效果鏈和面板本身，桌機和手機共用。
  function fillRack(t) {
    const at = openSlot(t), open = at ? keyOf(at) : null, eq = at?.id === 'eq' ? at : null;
    if (eq && (mob || ui.rackOpen && ui.fxView === 'one')) wantEq();
    if (eq && eqProbe) {
      const key = JSON.stringify(eq.values);
      if (key !== ui.curveKey) { ui.curve = eqProbe.measure(eq.values); ui.curveKey = key; }
    }
    const st = ui.busy[t.id];
    rack.render({mode: mob ? null : t.chain.length ? ui.fxView : 'all', send: {value: t.send ?? MIX.send.min, auto: !!t.auto?.send}, chain: t.chain, open, bypassAll: t.bypassAll, band: ui.band, more: ui.more, busy: !!st?.busy, progress: st?.progress, preview: !!st?.preview, busyText: st?.busy ? busyText(st) : null, curve: eq ? ui.curve : null, focus: ui.focus,
      live: !!fx?.active(t.id), monitor: fx?.monitor, defaults: fresh, ab: ui.ab.get(`${t.id}:${open}`), input: inputText(t)});
    if (fx.monitor && fx.monitor.id !== open) { fx.setMonitor(null); rack.render({...rack.view, monitor: null}); }
    fx.setTap(open);
    ui.focus = null;
  }
  const rackTick = () => { if (!mob || mob.fxOpen()) rack.tick(live()); };
  const rackStatus = () => { const st = ui.busy[ui.sel]; rack.status({busy: !!st?.busy, progress: st?.progress, preview: !!st?.preview, text: st?.busy ? busyText(st) : ''}); };
  // 整軌換成新的聲音時，情境用的輸入增益要重量。先選情境再錄音也靠這個。
  function fitInput(p, id) {
    const t = track(p, id);
    if (!t.inputAuto || t.clips.length !== 1) return;
    const v = engine.loudGain(t, p); if (v !== null) t.input = v;
  }
  const inputText = t => { const g = engine.inputGain(t), d = g === undefined ? '—' : fmtDb(20 * Math.log10(g)); return t.input === undefined ? fill(S.inputAuto, d) : fill(S.inputManual, d); };
  function openInput() {
    const t = sel(), g = engine.inputGain(t), now = g === undefined ? 0 : Math.round(200 * Math.log10(g)) / 10, d = $('inputDlg');
    d.querySelector(`[value="${t.input === undefined ? 'follow' : 'manual'}"]`).checked = true;
    $('inputDb').value = (t.input ?? now).toFixed(1); d.showModal();
  }
  $('inputDb').oninput = () => { $('inputDlg').querySelector('[value="manual"]').checked = true; };
  $('inputOk').onclick = () => {
    const auto = $('inputDlg').querySelector('[value="follow"]').checked, v = Number($('inputDb').value.replace(',', '.').replace('−', '-'));
    if (!auto && !Number.isFinite(v)) return $('inputDb').select();
    change('input', p => { const t = track(p, ui.sel); const fader = d => E.shiftVol(p, ui.sel, d);
      delete t.inputAuto;
      if (auto) { if (t.input && t.chain.length) { fader(t.input); toast(S.inputKept, 7000); } delete t.input; delete t.inputSet; } else {
      // 固定的不除回，推桿補回來，音量才不會突然變
      if (t.input === undefined && t.chain.length) { fader(-v); toast(S.inputKept, 7000); }
      t.input = Math.max(-40, Math.min(60, v)); t.inputSet = true; } });
    $('inputDlg').close(); paintHeaders(); paintLanes(); paintRack(); sendParams();
  };
  $('inputMeasure').onclick = () => { const v = engine.loudGain(sel(), P()); if (v === null) return; $('inputDb').value = v.toFixed(1); $('inputDb').oninput(); };
  $('inputCancel').onclick = () => $('inputDlg').close();
  const loudness = data => { const m = new Loudness(RATE, data.length); for (let i = 0; i < data[0].length; i += 65536) m.add(data.map(x => x.subarray(i, i + 65536))); return m.value; };
  // 原音要乘多少才和處理後一樣大聲。
  const matchGain = (id, raw) => { const out = engine.result(id)?.loud; return out > -70 && raw > -70 ? Math.max(.05, Math.min(20, 10 ** ((out - raw) / 20))) : 1; };
  // 前後對照：只換監聽，不進專案、不占復原、不影響匯出；兩邊音量對齊。
  async function compare(on) {
    const old = ui.compare;
    if (old) { platform.audio.toMixer({type: 'raw', id: old, raw: null}); ui.compare = null; }
    const t = sel(), clips = heard(t, P()).clips;
    if (on && old !== t.id && clips.length && await ensureAudio()) {
      const ch = trackChannels(t, P().sources), data = assemble(clips, Object.fromEntries(clips.map(c => [c.source, engine.sources.get(c.source)])), P().sources, Math.max(...clips.map(c => c.at + c.length)), ch, RATE);
      ui.compareLoud = loudness(data); ui.compareKey = inputKey(t, P());
      platform.audio.toMixer({type: 'raw', id: t.id, raw: {data, gain: matchGain(t.id, ui.compareLoud)}}, buffers(data)); ui.compare = t.id;
    }
    paintRack();
  }
  // 這軌最近一次處理時記下的錶頭。
  function live() {
    const r = engine.result(ui.sel);
    return {frame: ui.pos, rate: RATE, active: ui.playing && !!fx?.active(ui.sel), playing: ui.playing, scope, series: (toolId, k) => {
      // 即時跑出來的錶頭優先，那才是現在聽到的。
      const h = fx?.active(ui.sel) && ui.playing ? history.get(toolId) : null;
      if (h?.length) return f => { if (f < h[0].at - 2048 || f > h.at(-1).at + 2048) return null; let a = 0, b = h.length - 1; while (a < b) { const c = (a + b) >> 1; if (h[c].at < f) a = c + 1; else b = c; } return h[a].v[k] ?? null; };
      const m = r?.meters?.[toolId];
      if (!m) return null;
      const blocks = m.data.length / m.count;
      return f => { const b = Math.floor((f + m.offset) / m.hop); return b < 0 || b >= blocks ? null : m.data[b * m.count + k]; };
    }};
  }
  // 視窗太矮放不下時先收著，變高了再打開
  function showRack() {
    const on = ui.rackOpen && !layout.tight();
    if (!on && ['rackBody', 'presetsBar', 'gripRack'].some(i => $(i).contains(document.activeElement))) $('btnRack').focus(); // 藏起來的按鈕不能留著焦點
    $('rack').classList.toggle('closed', !on);
    $('btnRack').setAttribute('aria-expanded', on); $('btnRack').setAttribute('aria-label', `${on ? S.rackClose : S.rackOpen}：${trackName(sel())}`);
  }
  function setRack(open, tool = null) {
    if (tool) rackAction({type: 'open', id: tool});
    ui.rackOpen = open;
    if (!open && fx.monitor) fx.setMonitor(null);
    layout.apply();
    if (open) rack.tick(live()); // 收合時圖的大小是 0，要補畫
  }
  const toggleRack = (open = $('rack').classList.contains('closed'), tool) => { setRack(open, tool); if (open) paintRack(); if (open && layout.tight()) toast(S.rackTight, 5000); store.kv.put('rack', open ? 'open' : 'closed').catch(() => {}); };
  $('btnRack').onclick = () => toggleRack();
  $('rackMini').onclick = e => { const b = e.target.closest('[data-mini]'); if (b) { toggleRack(true, b.dataset.mini); document.querySelector(`.tool-sticker[data-tool="${b.dataset.mini}"]`)?.focus(); } };
  // 一鍵調聲：每次套用都量一次輸入增益，存成固定值；之後補錄不會讓門檻跑掉。
  const applyPreset = (id, name) => { const t = track(P(), id), input = engine.loudGain({...t, chain: presetChain(name)}, P()) ?? 0, lost = t.chain.some(s => s.auto); change('preset', p => E.applyPreset(p, id, name, input)); ui.fxView = 'all'; if (lost) toast(S.presetAuto, 7000); };
  function rackAction(a) {
    const id = ui.sel, t = sel();
    if (a.type !== 'params' && a.type !== 'commit' && a.type !== 'listen' && fx.monitor) fx.setMonitor(null);
    if (a.type === 'listen') {
      if (fx.monitor?.id === a.id) fx.setMonitor(null);
      else if (!fx.active(id)) toast(ui.playing ? S.liveOff : S.listenNeedsPlay, 5000);
      else fx.setMonitor({id: a.id, track: id, values: openSlot(t).id === 'eq' ? {solo: ui.band} : {listen: 1}});
      paintRack(); return;
    }
    if (a.type === 'input') return openInput();
    if (a.type === 'ab') {
      // 兩組設定只留在這次開啟期間；換邊就是一步可復原的修改。
      const key = `${id}:${a.id}`, values = {...t.chain.find(s => keyOf(s) === a.id).values}, first = !ui.ab.has(key), ab = ui.ab.get(key) ?? {side: 'A', other: values};
      if (first) toast(S.abCopied, 6000);
      ui.ab.set(key, {side: ab.side === 'A' ? 'B' : 'A', other: values});
      change('ab', p => { track(p, id).chain.find(s => keyOf(s) === a.id).values = {...ab.other}; track(p, id).preset = null; }); paintRack(); return;
    }
    if (a.type === 'overview') { ui.fxView = 'all'; paintRack(); $('toolRack').querySelector(`[data-tune="${t.open}"]`)?.focus({preventScroll: true}); return; }
    if (a.type === 'auto') return openAuto(id, a.key);
    if (a.type === 'reverb') return openReverb();
    if (a.type === 'send') { setSend(id, a.value, a.merge); if (!a.merge) paintRack(); return; }
    if (a.type === 'open') { ui.fxView = 'one'; doc.quiet(p => { track(p, id).open = a.id; }); ui.more = false; paintRack(); return; }
    if (a.type === 'band') { ui.band = a.band; paintRack(); return; }
    if (a.type === 'more') { ui.more = !ui.more; paintRack(); return; }
    if (a.type === 'add') return openPicker();
    if (a.type === 'commit') { doc.settle(); return; }
    if (a.type === 'toggle') change('tool', p => E.toggleTool(p, id, a.id));
    else if (a.type === 'move') { ui.focus = a.focus; change('tool', p => E.moveTool(p, id, a.from, a.to)); }
    else if (a.type === 'reset') change('tool', p => E.resetTool(p, id, a.id));
    else if (a.type === 'remove') { ui.ab.delete(`${id}:${a.id}`); change('tool', p => E.removeTool(p, id, a.id)); }
    else if (a.type === 'params') {
      change('param', p => { for (const [k, v] of Object.entries(a.values)) E.setParam(p, id, a.id, k, v); }, a.merge);
      // 拖拉中只更新圖與數字，重畫會打斷拖拉。
      const eq = track(P(), id).chain.find(s => keyOf(s) === a.id), isEq = eq.id === 'eq';
      if (isEq && eqProbe) { ui.curve = eqProbe.measure(eq.values); ui.curveKey = JSON.stringify(eq.values); }
      const v = {...rack.view, chain: track(P(), id).chain, curve: isEq ? ui.curve : rack.view.curve};
      if (a.merge) rack.update(v); else paintRack();
      paintBusy(id);
      return;
    }
    paintHeaders(); paintRack();
    void t;
  }
  $('presetsBar').addEventListener('click', e => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    applyPreset(ui.sel, b.dataset.preset);
    sweep();
    paintHeaders(); paintRack();
  });
  // 套用情境時雲氣拂過一次；減少動態時只有文字。
  function sweep() { const el = $('sweep'); el.textContent = S.sweep; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); }
  // 舊專案可能存著整軌關閉，按一下先打開。
  $('btnBypassAll').onclick = () => { if (sel().bypassAll) { change('bypass', p => { track(p, ui.sel).bypassAll = false; }); paintRack(); } else compare(!ui.compare); };
  // 加效果器：左邊分類、右邊清單，點一列就加入並打開。
  let kind0 = 'all';
  const KIND = Object.entries(KINDS).flatMap(([k, ids]) => ids.map(id => [id, k]));
  const findText = id => [id, L.tools[id].fn, L.tools[id].nick, L.tools[id].role, TOOLS[id].name, ...LANG_ORDER.map(k => HELP[k].fn[id])].join(' ').toLowerCase();
  function paintPicker() {
    const t = sel(), full = t.chain.length >= MAX_FX, at = openSlot(t), word = $('pickerFind').value.trim().toLowerCase();
    $('pickerKinds').innerHTML = ['all', ...Object.keys(KINDS)].map(k => `<button type="button" data-kind="${k}" aria-pressed="${!word && k === kind0}">${esc(S[`kind-${k}`])}</button>`).join('');
    // 搜尋時找全部的分類。
    const list = KIND.filter(([id, k]) => word ? findText(id).includes(word) : kind0 === 'all' || k === kind0);
    $('pickerGrid').innerHTML = full ? `<p class="picker-all">${esc(fill(S.pickerFull, MAX_FX))}</p>` : list.map(([id, k]) => `<button type="button" class="pick-row" data-add="${id}"><img src="${art[id]}" alt="" width="40" height="40"><span><b>${esc(L.tools[id].fn)}</b><i>${esc(L.tools[id].nick)}</i></span><small>${esc(L.tools[id].role)}</small>${word || kind0 === 'all' ? `<em>${esc(S[`kind-${k}`])}</em>` : ''}</button>`).join('') || `<p class="picker-all">${esc(S.searchNone)}</p>`;
    $('pickerCopy').hidden = full || !at; if (at) $('pickerCopy').textContent = fill(S.copyTool, fxName(t.chain, at, L.tools[at.id].fn));
  }
  function openPicker() {
    kind0 = 'all'; $('pickerFind').value = ''; paintPicker();
    $('pickerFind').placeholder = S.searchFx; $('pickerDlg').showModal(); $('pickerGrid').scrollTop = 0; $('pickerKinds').querySelector('button').focus(); // 手機不要一打開就跳出鍵盤
  }
  $('pickerFind').oninput = paintPicker;
  $('pickerKinds').onclick = e => { const b = e.target.closest('[data-kind]'); if (!b) return; kind0 = b.dataset.kind; $('pickerFind').value = ''; paintPicker(); $('pickerKinds').querySelector(`[data-kind="${kind0}"]`).focus(); $('pickerGrid').scrollTop = 0; };
  const added = () => { ui.ab.delete(`${ui.sel}:${sel().open}`); ui.fxView = 'one'; $('pickerDlg').close(); paintHeaders(); paintRack(); }; // 編號可能是之前用過的
  $('pickerGrid').onclick = e => { const b = e.target.closest('[data-add]'); if (b && change('tool', p => E.addTool(p, ui.sel, b.dataset.add))) added(); };
  $('pickerCopy').onclick = () => { const at = openSlot(sel()); if (at && change('tool', p => E.copyTool(p, ui.sel, keyOf(at)))) added(); };
  $('pickerClose').onclick = () => $('pickerDlg').close();

  // ===== 殘響回送：整首一個空間，各軌自己送 =====
  const roomName = r => r.room ? S[`room-${r.room}`] : S.roomOwn;
  const sendAt = u => u <= 2 ? MIX.send.min : Math.round(level(MIX.send, u / 1000) * 10) / 10, sendPos = v => Math.round(height(MIX.send, v) * 1000), sendText = v => v <= MIX.send.min ? S.sendOff : fmtDb(v);
  function setSend(id, v, merge) {
    const t = track(P(), id), first = !sends(t) && v > MIX.send.min;
    change('send', p => E.setSend(p, id, v), merge); sendParams();
    if (first && !ui.twiceTold && t.chain.some(s => s.id === 'space' && s.on)) { ui.twiceTold = true; toast(S.reverbTwice, 8000); }
  }
  const verbParams = () => TOOLS.space.params.filter(q => ROOM_PARAMS.includes(q.id));
  function paintReverb() {
    const p = P(), r = p.reverb ?? freshReverb(), names = paramNames('space', lang), act = document.activeElement?.closest?.('#reverbBody') && document.activeElement.dataset.rv;
    const row = (key, name, pos, text, extra = '') => `<div class="rv-row"><span>${extra}${esc(name)}</span>${pos === null ? `<button type="button" class="fx-auto" data-rv="${key}" data-rv-auto>${esc(S.autoBtn)}</button>` : `<input type="range" class="ss-range" data-rv="${key}" min="0" max="1000" step="1" value="${pos}" aria-label="${esc(name)}" aria-valuetext="${esc(text)}"><output>${esc(text)}</output>`}</div>`;
    const open = $('reverbBody').querySelector('details')?.open;
    $('reverbBody').innerHTML = `<label class="dlg-check"><input type="checkbox" data-rv="on"${r.on ? ' checked' : ''}> <span>${esc(S.reverbOn)}</span></label>
      <div class="rv-rooms" role="group" aria-label="${esc(S.reverbTitle)}">${ROOM_ORDER.map(k => `<button type="button" data-rv="room:${k}" aria-pressed="${r.room === k}">${esc(S[`room-${k}`])}</button>`).join('')}</div>
      ${row('vol', S.reverbVol, sendPos(r.vol), fmtDb(r.vol))}
      <h3 class="dlg-sub">${esc(S.reverbSends)}</h3>${p.tracks.map(t => row(`send:${t.id}`, trackName(t), t.auto?.send ? null : sendPos(t.send ?? MIX.send.min), sendText(t.send ?? MIX.send.min), `<i class="rv-dot" style="background:${t.color}"></i>`)).join('')}
      <details${open ? ' open' : ''}><summary>${esc(S.reverbShape)}</summary>${verbParams().map(q => row(`set:${q.id}`, names[q.id] ?? q.id, Math.round(toPos(q, r.values[q.id])), formatValue(q, r.values[q.id]))).join('')}</details>`;
    $('reverbBody').querySelectorAll('input[type=range]').forEach(syncRange);
    if (act) $('reverbBody').querySelector(`[data-rv="${act}"]`)?.focus();
  }
  function openReverb() { if (locked()) return; paintReverb(); $('reverbDlg').showModal(); }
  let rvTurn = 0;
  $('reverbBody').addEventListener('pointerdown', () => { ++rvTurn; });
  $('reverbBody').addEventListener('input', e => {
    const i = e.target, [what, id] = (i.dataset.rv ?? '').split(':'), u = Number(i.value), merge = `rv:${i.dataset.rv}:${rvTurn}`;
    if (i.type !== 'range') return;
    let text;
    if (what === 'vol') { const v = sendAt(u); change('reverb', p => E.setReverb(p, {vol: v}), merge); text = fmtDb(v); }
    else if (what === 'send') { const v = sendAt(u); setSend(id, v, merge); text = sendText(v); }
    else { const q = TOOLS.space.params.find(x => x.id === id), v = fromPos(q, u); change('reverb', p => E.setReverb(p, {[id]: v}), merge); text = formatValue(q, v); $('reverbBody').querySelectorAll('.rv-rooms button').forEach(b => b.setAttribute('aria-pressed', false)); }
    syncRange(i); i.setAttribute('aria-valuetext', text); i.parentElement.querySelector('output').textContent = text; sendParams();
  });
  $('reverbBody').addEventListener('change', e => { if (e.target.dataset.rv === 'on') { change('reverb', p => E.setReverb(p, {on: e.target.checked})); sendParams(); } else doc.settle(); });
  $('reverbBody').addEventListener('click', e => {
    const b = e.target.closest('button[data-rv]'); if (!b) return;
    const [what, id] = b.dataset.rv.split(':');
    if (what === 'room') { change('reverb', p => E.setRoom(p, id)); sendParams(); paintReverb(); }
    else if (what === 'send') { $('reverbDlg').close(); openAuto(id, 'send'); }
  });
  $('reverbClose').onclick = () => $('reverbDlg').close();
  $('reverbDlg').addEventListener('close', () => { paintRack(); if (mob) mob.paint(); });
  $('btnReverb').onclick = openReverb;

  // ===== 自動化：打開後曲線疊在片段上，標頭的推桿換成參數選單 =====
  const autoNames = t => ({text: S, toolName: s => fxName(t.chain, s, L.tools[s.id].fn), paramName: (tool, pid) => { const n = paramNames(tool, lang), band = tool === 'eq' && /\d$/.test(pid) ? pid.at(-1) : ''; return band ? `${fill(S.band, band)} ${n[pid.replace(/\d+$/, '')] ?? pid}` : n[pid] ?? pid; }});
  const autoKeyOf = t => { const k = ui.autoKey.get(t.id); return k && E.autoOf(t, k) ? k : E.automated(t)[0] ?? 'vol'; };
  function autoName(t, key) { const a = E.autoOf(t, key), n = autoNames(t); return a.slot ? `${n.toolName(a.slot)} ${n.paramName(a.slot.id, a.param)}` : {vol: S.autoVol, pan: S.autoPan, send: S.send}[key]; }
  const valueNow = (t, key) => { const a = E.autoOf(t, key); return a.points.length ? valueAt(a.points, a.q, Math.max(0, ui.pos)) : a.base; };
  const autoHost = (root, total, more = {}) => createAutoLane({root, project: P, total, keyOf: autoKeyOf, name: (t, key) => `${trackName(t)} ${autoName(t, key)}`, locked, change, settle: () => doc.settle(), revert: k => doc.revert(k),
    full: () => toast(S.autoFull, 6000), snap: (f, e) => snap(f, P().bpm, RATE, P().snap && !e.ctrlKey && !e.metaKey), onPick: () => {}, onEdit: () => sendParams(), ...more});
  const autoLane = phone ? null : autoHost($('lanes'), () => lenFrames(), {onPick: id => {
    ui.clip = null; markClip(); placeBar(); // 不然按刪除會刪到看不見的片段
    if (ui.sel === id) return;
    ui.sel = id; ui.more = false; focus(); paintHeaders(); paintRack(); document.querySelectorAll('.lane').forEach(l => l.classList.toggle('selected', l.dataset.track === id));
  }, onEdit: (id, key) => { sendParams(); paintAutoHead(id); if (key?.includes('/') || key === 'send') paintRack(); }});
  const autoNow = t => `<output class="th-db" data-ride="${t.id}">${esc(formatAuto(autoKeyOf(t), E.autoOf(t, autoKeyOf(t)).q, valueNow(t, autoKeyOf(t))))}</output>`;
  const autoHead = t => { const key = autoKeyOf(t), on = !!E.autoOf(t, key).points.length; return `<select class="auto-pick" data-act="auto-key" data-help="autoPick" aria-label="${esc(fill(S.autoPick, trackName(t)))}">${autoOptions(t, key, autoNames(t))}</select>
    <button type="button" class="trk-btn" data-act="auto-add" data-help="autoAdd" aria-label="${esc(S.autoAdd)}">${icon('plus')}</button><button type="button" class="trk-btn" data-act="auto-clear" data-help="autoClear" aria-label="${esc(S.autoClear)}"${on ? '' : ' disabled'}>${icon('trash')}</button>`; };
  function paintAutoHead(id) {
    const t = track(P(), id), row = document.querySelector(`.th-row[data-track="${id}"]`), pick = row?.querySelector('.auto-pick');
    if (!t || !pick) return;
    if (document.activeElement !== pick) pick.innerHTML = autoOptions(t, autoKeyOf(t), autoNames(t));
    row.querySelector('[data-act="auto-clear"]').disabled = !E.autoOf(t, autoKeyOf(t)).points.length;
    paintRides();
  }
  // 播放線走到哪，標頭就顯示那裡的值。
  function paintRides() {
    for (const el of document.querySelectorAll('#trackHeaders [data-ride]')) {
      const t = track(P(), el.dataset.ride); if (!t) continue;
      if (el.tagName === 'OUTPUT') { const key = autoKeyOf(t), s = formatAuto(key, E.autoOf(t, key).q, valueNow(t, key)); if (el.textContent !== s) el.textContent = s; continue; }
      const v = valueNow(t, el.dataset.act); el.value = el.dataset.act === 'pan' ? Math.round(v * 50) : v; syncRange(el);
      if (el.dataset.act === 'vol') el.closest('.th-row').querySelector('.th-db').textContent = formatAuto('vol', null, v);
    }
  }
  function setAutoMode(on) {
    if (mob) return mob.setAuto(on);
    ui.auto = on; $('btnAuto').setAttribute('aria-pressed', on); document.body.classList.toggle('automating', on);
    autoLane.clear(); paintHeaders(); paintLanes();
    if (on && !ui.autoTold) { ui.autoTold = true; toast(S.autoTold, 6000); }
  }
  function openAuto(id, key = null) { ui.sel = id; if (key) ui.autoKey.set(id, key); setAutoMode(true); paintRack(); }
  const addAuto = (lane, id) => { const t = track(P(), id); if (locked()) return; lane.clear(); if (!lane.add(id, Math.round(Math.max(0, ui.pos)), valueNow(t, autoKeyOf(t)))) return; lane.repaint(id, true); };
  function clearAuto(id) { const t = track(P(), id), key = autoKeyOf(t), v = valueNow(t, key); if (locked()) return; change('auto', p => E.setAuto(p, id, key, [], v)); ui.autoKey.set(id, key); sendParams(); }
  $('btnAuto').onclick = () => setAutoMode(!ui.auto);
  $('trackHeaders').addEventListener('change', e => {
    if (e.target.dataset.act !== 'auto-key') return;
    const id = e.target.closest('.th-row').dataset.track; ui.autoKey.set(id, e.target.value); autoLane.clear(); autoLane.repaint(id); paintAutoHead(id);
  });

  // ===== 音軌標頭 =====
  $('trackHeaders').addEventListener('click', e => {
    const tk = e.target.closest('[data-take-act]');
    if (tk) {
      const id = tk.parentElement.dataset.take, act = tk.dataset.takeAct, c = ui.clip && findClip(P(), ui.clip)?.clip;
      if (act === 'hear') return hearTake(id);
      if (act === 'use') return useTake(id);
      if (act === 'swap') { if (c) useTake(id, c.at, c.at + c.length); return; }
      if (locked()) return;
      if (ui.hear === id) { if (ui.playing) stop(); unhear(); }
      const tid = tk.parentElement.dataset.track, next = [tk.parentElement.nextElementSibling, tk.parentElement.previousElementSibling].find(x => x?.matches('.tk-head') && x.dataset.track === tid)?.dataset.take;
      change('takeDrop', p => E.removeTake(p, id)); paintHeaders(); paintLanes(); toast(S.takeDropped, 7000);
      document.querySelector(next ? `.tk-head[data-take="${next}"] .tk-drop` : `.th-row[data-track="${tid}"] .th-fx-badge`)?.focus();
      return;
    }
    const row = e.target.closest('.th-row');
    if (!row || e.target.closest('.grip')) return;
    const id = row.dataset.track, b = e.target.closest('[data-act]');
    if (b?.tagName === 'BUTTON') {
      const act = b.dataset.act;
      if (act === 'remove') { if (locked()) return; if (ui.hear && E.findTake(P(), ui.hear)?.track.id === id) { if (ui.playing) stop(); unhear(); } change('track', p => E.removeTrack(p, id)); if (ui.sel === id) ui.sel = P().tracks[0].id; paintAll(); return; }
      // 不改專案。
      if (act === 'takes') return toggleTakes(id);
      if (act === 'auto-open') return openAuto(id, E.automated(track(P(), id))[0]);
      if (act === 'auto-add') return addAuto(autoLane, id);
      if (act === 'auto-clear') { clearAuto(id); paintHeaders(); paintLanes(); paintRack(); return; }
      if (act === 'fx') { ui.sel = id; ui.more = false; focus(); paintHeaders(); paintLanes(); paintRack(); toggleRack(true); return; }
      if (act === 'arm') change('arm', p => { for (const t of p.tracks) t.arm = t.id === id ? !t.arm : false; });
      else change(act, p => { const t = track(p, id); t[act] = !t[act]; });
      paintHeaders(); paintLanes(); sendParams(); return;
    }
    if (e.target.tagName === 'INPUT' || e.target.closest('select')) return;
    if (ui.sel !== id) { ui.sel = id; ui.more = false; focus(); paintHeaders(); paintLanes(); paintRack(); }
  });
  $('trackHeaders').addEventListener('dblclick', e => {
    const n = e.target.closest('.th-name');
    if (!n) return;
    const id = n.closest('.th-row').dataset.track, input = Object.assign(document.createElement('input'), {value: trackName(track(P(), id)), className: 'th-rename', maxLength: 24});
    n.replaceWith(input); input.focus(); input.select();
    const done = ok => { if (ok && input.value.trim()) change('name', p => { track(p, id).name = input.value.trim(); }); paintHeaders(); paintRack(); };
    input.onkeydown = k => { if (k.key === 'Enter') input.blur(); if (k.key === 'Escape') { input.onblur = null; done(false); } };
    input.onblur = () => done(true);
  });
  $('trackHeaders').addEventListener('input', e => {
    const i = e.target;
    if (i.tagName !== 'INPUT' || !i.dataset.act) return;
    syncRange(i);
    const row = i.closest('.th-row'), id = row.dataset.track;
    if (i.dataset.act === 'vol') { change('vol', p => { track(p, id).vol = Number(i.value); }, 'vol:' + id); row.querySelector('.th-db').textContent = fmtDb(Number(i.value)); }
    else { change('pan', p => { track(p, id).pan = Number(i.value) / 50; }, 'pan:' + id); row.querySelector('.th-db').textContent = fmtPan(Number(i.value) / 50); }
    sendParams();
  });
  $('trackHeaders').addEventListener('change', e => { if (e.target.dataset.act === 'pan') { const row = e.target.closest('.th-row'); row.querySelector('.th-db').textContent = fmtDb(track(P(), row.dataset.track).vol); } });
  function deskTracks(p) {
    const h = ui.hear && E.findTake(p, ui.hear), list = p.tracks.map(t => ({id: t.id, ...mixOf(t), mute: t.mute || h?.track === t || ui.rec?.track === t.id && platform.audio.monitor.on, solo: t.solo, gates: engine.gates(t, p)}));
    return h ? [...list, {id: HEAR, ...mixOf(h.track), mute: false, solo: p.tracks.some(t => t.solo)}] : list;
  }
  // 殘響核心第一次用到才下載，只送一次。
  const verb = {module: null, sent: false, failed: false, after: 0};
  function wantVerb() {
    if (verb.module || verb.asked || verb.failed && performance.now() < verb.after) return;
    verb.asked = true;
    platform.renderer.core('space').then(m => { Object.assign(verb, {module: m, failed: false}); sendParams(); }, verbLost).finally(() => { verb.asked = false; });
  }
  function verbLost() { Object.assign(verb, {module: null, sent: false, after: performance.now() + 15000}); if (!verb.failed) toast(S.reverbFail, 9000); verb.failed = true; }
  addEventListener('online', () => { if (verb.failed) { verb.after = 0; sendParams(); } });
  function sendParams() {
    if (!audioOn) return;
    followMon();
    const p = P(), reverb = reverbUsed(p), reverbModule = reverb && verb.module && !verb.sent ? verb.module : undefined;
    if (reverb) wantVerb();
    if (reverbModule) verb.sent = true;
    platform.audio.toMixer({type: 'params', reverb, ...(reverbModule ? {reverbModule} : {}), tracks: mob ? mob.mixTracks(p) : deskTracks(p), limiter: p.limiter,
      metro: {on: p.metronome || !!ui.rec, bpm: p.bpm, perBar: p.beatsPerBar, level: .25, kind: p.click === 'chime' ? 'chime' : 'tick'}});
  }

  // ===== 聲卡 =====
  let opening = null;
  async function ensureAudio() {
    if (ui.dead) { setAlert('engineLost'); return false; } // 處理器壞了，不要讓人錄到空的
    if (audioOn) { try { await platform.audio.start(); if (ui.alert === 'engineLost' && !ui.dead) setAlert(''); return true; } catch { setAlert('engineLost'); return false; } } // 聲卡已經被關掉
    // 連點兩下時共用同一次開啟。
    try { await (opening ??= platform.audio.start()); } catch (e) { opening = null; toast(e?.code === 'stuck' ? S.engineLost : e?.code === 'old' ? S.oldBrowser : e?.code === 'rate' ? S.rateFail : String(e?.message ?? e), 9000); return false; }
    if (audioOn) return true;
    audioOn = true;
    sink.flush();
    for (const [id, patch] of patches) platform.audio.toMixer({type: 'patch', id, patch});
    sendParams();
    return true;
  }
  platform.audio.onMixer(m => {
    if (m.type === 'meter') {
      if (m.pos !== null && ui.playing) { ui.pos = m.pos; }
      if (ui.rec && !ui.rec.stopping && m.pos > MAX_END - RATE) { toast(S.recMax, 12000); stopRecording(); }
      ui.meters = m;
      paintMeters();
    } else if (m.type === 'live-meter') liveMeter(m);
    else if (m.type.startsWith('live-')) fx.handle(m);
    else if (m.type === 'monitor-level') { ui.monNow = m; if (m.mic > 0) ui.monHeard = performance.now(); }
    else if (m.type === 'reverb-failed') verbLost();
    else if (m.type === 'started') { if (ui.rec && m.id === 'rec') { ui.rec.ctx0 = m.ctx0; ui.rec.journal?.update({ctx0: m.ctx0}); } if (ui.calib && m.id === 'probe') ui.calib.ctx0 = m.ctx0; }
    else if (m.type === 'ended') { if (ui.rec) stopRecording(); else { ui.playing = false; paintTransport(); unhear(); } }
    else if (m.type === 'probe-start' && ui.calib?.id === m.id) ui.calib.ctx0 = m.ctx0;
    else if (m.type === 'probe-end' && ui.calib?.id === m.id) setTimeout(() => { if (ui.calib?.id === m.id) ui.calib.finish(); }, 700);
  });
  const setAlert = key => { if (ui.alert !== key) { ui.alert = key; paintStorage(); } };
  platform.audio.onLost(why => {
    if (why === 'mute') { if (ui.rec) setAlert('micMuted'); return; }
    if (why === 'unmute') { if (ui.alert === 'micMuted') setAlert(''); return; }
    if (!ui.rec && why === 'mic') releaseMic(S.micCut);
    if (ui.rec) { ui.rec.why = why === 'mic' ? S.micLost : S.audioLost; toast(ui.rec.why, 12000); stopRecording(); }
    else if (ui.playing) stop();
    if (why === 'engine') { ui.dead = true; save(); setAlert('engineLost'); }
  });
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function paintMeters() {
    if (mob) return;
    const m = ui.meters, w = v => `${Math.max(0, Math.min(100, (20 * Math.log10(Math.max(v, 1e-6)) + 60) / 60 * 100))}%`;
    // 監聽中，耳機裡是伴奏加自己，電表要看相加之後的。
    followMon(); // 沒有紅點時，點別軌就換成那一軌
    const now = platform.audio.monitor.on ? ui.monNow : null, {L = 0, R = 0} = now ?? m, pk = Math.max(L, R);
    $('mBarL').style.width = w(L); $('mBarR').style.width = w(R);
    $('btnMon').style.setProperty('--lvl', w(now?.voice ?? 0));
    $('masterDb').textContent = pk > 1e-6 ? (20 * Math.log10(pk)).toFixed(1) : '–';
    for (const el of document.querySelectorAll('[data-meter]')) el.style.setProperty('--lvl', w(m.tracks?.[el.dataset.meter] ?? 0));
    // 水位＝主輸出音量；減少動態時不動。
    if (!calm.matches) $('water').style.setProperty('--water', ui.playing ? Math.max(0, Math.min(1, (20 * Math.log10(Math.max(pk, 1e-6)) + 48) / 48)).toFixed(2) : 0);
    const lim = $('limChip'), acted = (m.acted ?? 0) > (ui.limBase ?? 0);
    lim.hidden = !acted; lim.textContent = S.limiterLive;
    if (acted) ui.limBase = m.acted;
    // 顯示麥克風收到多大聲。
    const input = ui.rec?.level ?? now?.mic ?? 0, tid = ui.rec?.track ?? (now && ui.monTrack);
    if (tid) document.querySelector(`[data-meter="${tid}"]`)?.style.setProperty('--lvl', w(input));
    if (acted || pk >= .999 || input >= .99) { ui.floodAt = performance.now(); $('flood').hidden = false; $('flood').textContent = input >= .99 ? S.floodMic : S.flood; }
    else if (ui.floodAt && performance.now() - ui.floodAt > 2500) { ui.floodAt = 0; $('flood').hidden = true; }
  }

  // ===== 播放 =====
  // 循環中記住是哪個片段：復原會取消選取，點別的片段也只是要編輯，都不該打斷循環。
  const loopRange = () => { if (ui.range) return ui.range; const find = id => id && findClip(P(), id), f = ui.playing ? find(ui.loopClip) ?? find(ui.clip) : find(ui.clip) ?? find(ui.loopClip); return f ? [f.clip.at, f.clip.at + f.clip.length] : null; };
  // 太短的片段不循環（20 ms 以下）。拖拉範圍時先不動，放開才換。
  const loopNow = () => { const r = ui.loop && loopRange(); return r && r[1] - r[0] >= RATE / 50 ? [...r] : null; };
  const playEnd = () => { const h = ui.hear && E.findTake(P(), ui.hear)?.take; return Math.max(engine.exportFrames(P()), h ? h.at + h.length : 0); };
  let loopSent = '';
  function syncLoop() {
    if (!ui.playing || ui.rec || span) return;
    if (ui.loop && !ui.range && ui.clip && !(ui.loopClip && findClip(P(), ui.loopClip))) ui.loopClip = ui.clip;
    const loop = loopNow(), key = JSON.stringify(loop);
    if (key !== loopSent) { loopSent = key; platform.audio.toMixer({type: 'loop', loop, end: playEnd()}); }
  }
  async function play(from = ui.pos) {
    if (!await ensureAudio()) return;
    if (!ui.playing && ui.clip) ui.loopClip = ui.clip;
    const end = playEnd(), loop = loopNow();
    ui.pos = loop && from >= loop[1] ? loop[0] : Math.max(0, Math.min(from, end));
    platform.audio.toMixer({type: 'play', start: ui.pos, end, loop, id: 'play', metroFrom: P().metronome ? -Infinity : Infinity});
    loopSent = JSON.stringify(loop); ui.playing = true; ui.limBase = ui.meters.acted ?? 0; paintTransport(); fx.update();
  }
  function stop() { platform.audio.toMixer({type: 'stop'}); ui.playing = false; if (fx.monitor) { fx.setMonitor(null); paintRack(); } paintTransport(); paintPlayhead(); paintMeters(); fx.update(); }
  $('btnPlay').onclick = () => { if (ui.rec) return stopRecording(); if (ui.playing) { stop(); unhear(); } else play(); };
  $('btnRewind').onclick = () => { const was = ui.playing && !ui.rec; if (was) stop(); ui.pos = 0; paintPlayhead(); $('lanesWrap').scrollLeft = 0; rackTick(); if (was) play(0); };
  $('btnLoop').onclick = () => { ui.loop = !ui.loop; ui.loopClip = ui.clip; paintTransport(); paintRange(); syncLoop(); };
  $('btnMetro').onclick = () => { change('metro', p => { p.metronome = !p.metronome; }); paintTop(); sendParams(); };
  $('bpmNum').onchange = e => { const v = Math.round(Number(e.target.value)); if (v >= 30 && v <= 300) change('bpm', p => { p.bpm = v; }); paintTop(); paintRuler(); sendParams(); };
  $('projName').onchange = e => change('name', p => { p.name = e.target.value.trim(); });
  function seek(f) { const was = ui.playing && !ui.rec; if (was) stop(); ui.pos = Math.max(0, Math.round(f)); paintPlayhead(); rackTick(); if (was) play(ui.pos); }
  // 尺規：點一下移動播放線，橫著拖選循環區間，點兩下取消區間。
  const rulerAt = e => { const r = $('ruler').getBoundingClientRect(); return Math.max(0, fr(e.clientX - r.left + $('lanesWrap').scrollLeft)); };
  let span = null;
  function paintRange() { const el = $('loopRange'), v = ui.range; el.hidden = !v; if (v) { el.style.left = `${px(v[0])}px`; el.style.width = `${px(v[1] - v[0])}px`; } el.classList.toggle('off', !ui.loop); }
  $('ruler').addEventListener('pointerdown', e => { if (e.button) return; span = {x: e.clientX, at: rulerAt(e), was: ui.range}; $('ruler').setPointerCapture(e.pointerId); });
  $('ruler').addEventListener('pointermove', e => {
    if (!span || !span.on && Math.abs(e.clientX - span.x) < 5) return;
    span.on = true; const snap = f => P().snap && !e.ctrlKey && !e.metaKey ? Math.round(f / beatFrames(P().bpm, RATE)) * beatFrames(P().bpm, RATE) : f, a = snap(span.at), b = snap(rulerAt(e));
    ui.range = Math.abs(b - a) > RATE / 10 ? [Math.round(Math.min(a, b)), Math.round(Math.max(a, b))] : span.was; paintRange();
  });
  $('ruler').addEventListener('pointerup', e => { const s = span; span = null; if (!s) return; if (!s.on) return seek(s.at); if (ui.range !== s.was) { ui.loop = true; paintTransport(); paintRange(); seek(ui.range[0]); } });
  $('ruler').addEventListener('pointercancel', () => { if (span) { ui.range = span.was; span = null; paintRange(); } });
  $('ruler').addEventListener('dblclick', () => { if (ui.range) { ui.range = null; ui.loopClip = ui.clip; paintRange(); paintTransport(); syncLoop(); } });

  // ===== 錄音 =====
  function armed() { const v = vocals(); return v.find(t => t.arm) ?? (sel().kind === 'vocal' ? sel() : null); }
  // 選好的麥克風沒接上：答應改用別支才錄。
  const useOther = async got => { ui.asking = true; try { return await ask({title: S.micGone, body: fill(S.micOther, got.label || S.devDefault), yes: S.micUse}); } finally { ui.asking = false; } };
  // 馬上關掉麥克風，還在問的視窗也收起來。why：要說的原因。
  function releaseMic(why = '') {
    if (ui.arming) ui.armCut ||= why || ' ';
    if (ui.calib) ui.calib.cut ||= why || ' ';
    ui.listing = null;
    if (ui.mon) { ui.mon = false; paintTransport(); } // 麥克風關了就沒有監聽
    platform.audio.closeMic();
    if (ui.asking) reply(false);
    ui.calib?.got?.();
  }
  // 手機切走或鎖螢幕：準備中的取消，正在錄的收好。
  function interrupt() {
    if (ui.arming || ui.calib || ui.listing) releaseMic(S.recHidden);
    else if (ui.rec && !ui.rec.stopping) { ui.rec.why = S.recHidden; stopRecording(); }
  }
  async function record({again = false} = {}) {
    if (busyRec() || ui.calib || ui.listing || ui.exporting) return;
    const t = armed();
    if (!t) return toast(S.noVocalArmed);
    // 等授權時再按一次會開出兩個錄音，從這裡擋住。
    endTurn(); endSwipe(false); unhear(); ++monRun; ui.arming = true; ui.armCut = ''; paintTransport(); placeBar();
    // 瀏覽器一直沒回應時要說一聲，也要能取消；不自動取消，可能正在看詢問視窗。
    let slow, got;
    const first = again || phone; // 手機一按就要先問麥克風
    const waiting = () => { clearTimeout(slow); slow = setTimeout(() => mob ? mob.micSlow(true) : toast(S.micSlow, 9000), 10000); };
    try {
      if (ui.playing) stop();
      try {
        if (first) { waiting(); await platform.audio.askFirst({processing: ui.processing}); clearTimeout(slow); mob?.micSlow(false); }
        if (!await ensureAudio()) return;
        if (ui.armCut) return toast(ui.armCut.trim(), 9000);
        if (!first) toast(S.micAsk, 4000);
        waiting(); got = await platform.audio.openMic({processing: ui.processing});
      } catch (e) { if (['cancelled', 'micCut', 'audioBusy'].includes(e.code)) return toast(ui.armCut ? ui.armCut.trim() : S[e.code] ?? S.micCut, 9000); return mob ? mob.micFail(e.code, e.why) : toast(S[e.code] ?? S.nomic, 7000); } finally { clearTimeout(slow); mob?.micSlow(false); }
      toast('');
      if (got.outOk === null) return toast(S.outSlow, 9000); // 播放裝置還在換，錄下去位置會不準
      const yes = !got.gone || await useOther(got);
      if (ui.armCut) return toast(ui.armCut.trim(), 9000); // 不要在背景偷偷開始
      if (!yes) return;
      await platform.audio.settle();
      const bad = await platform.audio.micReady(); // 不要錄一段靜音
      if (bad || ui.armCut) return toast(ui.armCut.trim() || S[bad], 9000);
      if (got.outOk !== true) toast(outText(got.outOk, S.outGone), 9000);
      // 專案記的是選好那組裝置的延遲。臨時改用別的，就用瀏覽器回報的，也不寫進專案。
      const own = !got.gone && got.outOk === true;
      if (own) mob?.micReady();
      // 沒確定是選好的裝置就不開監聽，可能會從喇叭放出來。
      if (ui.mon && !phone) {
        const moves = ui.monMoves;
        // 已經在監聽就接著用，不要斷一下。
        if (!own) { ui.mon = false; platform.audio.monitor.close(); toast(S.monAway, 9000); } else if (!platform.audio.monitor.on) await openMonitor(t);
        // 開監聽要等一下，這段時間聲卡或麥克風可能停了。
        const late = ui.dead ? 'engineLost' : await platform.audio.micReady();
        if (late || ui.armCut) return toast(ui.armCut.trim() || S[late], 9000);
        if (moves !== ui.monMoves) return toast(S.recMoved, 9000); // 換了裝置，對齊值不一定還對
        if (ui.mon && own && !platform.audio.monitor.on) { ui.mon = false; toast(S.monFail, 9000); } // 聲卡停過又回來：照錄，但要說監聽沒開
      }
      const late = own ? P().latencyMs : Math.max(0, Math.min(300, platform.audio.guessMs())) || P().latencyMs;
      const p = P(), tid = track(p, t.id) ? t.id : vocals()[0]?.id;
      if (!tid) return toast(S.noVocalArmed);
      const countIn = Math.round(p.countIn * p.beatsPerBar * beatFrames(p.bpm, RATE)), from = Math.max(0, Math.round(ui.pos));
      // 日誌和專案用同一個編號，才認得出「已經存好了」。
      const rec = ui.rec = {id: newId('s'), track: tid, from, start: from - countIn, own, latency: Math.round(late * RATE / 1000), ctx0: null, chunks: [], counting: countIn > 0, level: 0, heard: performance.now()};
      const meta = {track: tid, name: trackName(track(p, tid)), start: rec.start, from, latency: rec.latency, ctx0: null, rate: RATE, at: Date.now()};
      if (ui.storage !== 'off') rec.journal = new TakeJournal(store.kv, rec.id, meta, {onFail: () => setAlert('journalFail')});
      rec.off = platform.audio.onRecorder(m => {
        if (m.type === 'chunk') { rec.chunks.push(m); rec.journal?.add(m); }
        else if (m.type === 'level') hear(rec, m.peak);
        else if (m.type === 'stopped') rec.done?.();
      });
      sendParams();
      platform.audio.toRecorder({type: 'start'});
      platform.audio.toMixer({type: 'play', start: rec.start, id: 'rec', metroFrom: -Infinity, metroTo: p.metronome ? Infinity : from});
      ui.playing = true;
      if (countIn) setTimeout(() => { if (ui.rec === rec) { rec.counting = false; paintTransport(); } }, countIn / RATE * 1000);
    } finally {
      ui.arming = false;
      if (!ui.rec) idleMic();
      else if (ui.mon && ui.rec.own && !phone && !platform.audio.monitor.on) openMonitor(t); // 準備中途才按監聽
      paintTransport();
    }
  }
  // 連續 3 秒完全是 0：多半是靜音或接錯，馬上提醒。
  function hear(rec, peak) {
    if (ui.rec !== rec) return;
    rec.level = peak;
    if (peak > 0) { rec.heard = performance.now(); if (ui.alert === 'noInput') setAlert(''); }
  }
  // 用計時器看，錄音器沒回應時也會提醒。
  setInterval(() => { if (ui.rec && !ui.rec.stopping && !ui.alert && performance.now() - ui.rec.heard > 3000) setAlert('noInput');
    if (platform.audio.monitor.on && !ui.rec && performance.now() - ui.monHeard > 3000) { ui.monHeard = Infinity; toast(S.noInput, 9000); } // 只說一次，有聲音後才重新算
  }, 1000);
  async function stopRecording() {
    const rec = ui.rec;
    if (!rec || rec.stopping) return;
    rec.stopping = true;
    platform.audio.toMixer({type: 'stop'});
    const whole = await new Promise(r => { rec.done = () => r(true); platform.audio.toRecorder({type: 'stop'}); setTimeout(() => r(false), 1500); });
    rec.off();
    ui.rec = null; // 監聽開著就繼續聽得到自己；收尾時才按監聽的，現在接通
    if (ui.mon && !phone && !platform.audio.monitor.on) standby(); else idleMic();
    ui.playing = false; ui.pos = rec.from;
    mob?.recEnded(false);
    if (['noInput', 'micMuted', 'journalFail'].includes(ui.alert)) setAlert('');
    document.querySelectorAll('.rec-live').forEach(x => x.remove());
    sendParams(); paintTransport(); paintPlayhead();
    const {data, first, gaps} = joinChunks(rec.chunks);
    rec.chunks = [];
    // 先放進專案，存檔成功才刪日誌。
    if (rec.journal) journals.set(rec.id, rec.journal);
    rec.journal?.finish();
    if (!data.length) { discard(rec.id); return toast(S.recEmpty, 7000); }
    const placed = placeRecording({...rec, first, data, name: nextName()});
    if (placed === 'early') { discard(rec.id); return; }
    if (!placed) { await rec.journal?.finish(); journals.delete(rec.id); return; } // 「本機資料」馬上列得到
    // 手機：回到開頭，按播放就聽得到剛唱的。
    if (mob) { ui.pos = rec.from; mob.recEnded(true, ui.sel, rec.own); }
    const say = [rec.why, gaps && fill(S.recGaps, gaps), !whole && S.recTail].filter(Boolean).join(' ');
    if (say) toast(say, 12000);
    await save();
  }
  // 接著目前最大的號碼，剪開或刪除後才不會重複。
  function nextName() {
    const [a, b] = Object.values(STUDIO).map(s => s.clipName.replace('{a}', '')), re = new RegExp(`^(?:${a}|${b})(\\d+)$`);
    const all = P().tracks.flatMap(t => [...t.clips, ...t.takes ?? []]).map(c => Number(re.exec(c.name)?.[1] ?? 0));
    return fill(S.clipName, Math.max(0, ...all) + 1);
  }
  async function discard(id) { const j = journals.get(id); journals.delete(id); await j?.remove().catch(() => {}); }
  // 回傳 true、'early'（預備拍還沒數完就停）或 false。
  // 放不進去就馬上下載成 WAV，日誌也留著。
  let waveRaf = 0;
  function placeRecording({keepOld = false, id, track: tid, start, ctx0, first, latency, from, data, name}) {
    const take = ctx0 === null || ctx0 === undefined || first === null ? {at: Math.max(0, from ?? 0), offset: 0, length: data.length}
      : placeTake({start, ctx0, first, latency, from, frames: data.length});
    if (!take) return 'early';
    engine.addSource(id, [data]); sourcePeaks.set(id, peaks([data]));
    let left = false, first1 = false;
    const ok = change('rec', p => {
      left = E.unsoloClips(p);
      let t = track(p, tid);
      if (t?.kind !== 'vocal') t = p.tracks.find(x => x.kind === 'vocal' && !x.clips.length) || E.addVocal(p);
      // 原位置已經有新唱的就放別軌。
      const free = x => x?.kind === 'vocal' && !x.clips.some(c => c.at < take.at + take.length && take.at < c.at + c.length);
      if (keepOld && !free(t)) t = p.tracks.find(free) || E.addVocal(p);
      if (!t) return false;
      tid = t.id;
      E.addSource(p, id, {frames: data.length, channels: 1, name});
      const had = !!t.takes;
      E.placeTake(p, tid, {id: newId('c'), source: id, name, ...take}, !phone); // 手機不收，錄音都佔記憶體
      fitInput(p, tid);
      first1 = !had && !!t.takes;
    });
    if (!ok) { platform.files.save(`${safeName(name)}.wav`, wav24([data], RATE).bytes); toast(S.recNoPlace, 15000); return false; }
    ui.pos = take.at + take.length; ui.sel = tid;
    paintAll();
    if (left) toast(S.soloOff, 7000); else if (first1 && !mob) toast(S.takesTold, 9000);
    if (!phone && !ui.toldHeavy && heldBytes() > 1e9) { ui.toldHeavy = true; toast(fill(S.takesHeavy, fmtBytes(heldBytes())), 12000); }
    return true;
  }
  $('btnRec').onclick = () => ui.arming ? undefined : ui.rec ? stopRecording() : record();

  // ===== 監聽 =====
  // 一按就接通，不用等錄音，才知道真的有聲音。錄音前後接著用，不中斷。
  const monLevel = () => 10 ** (ui.monDb / 20);
  let monRun = 0, monTimer = 0, monSent = '';
  // 沒有人要用麥克風就關掉。
  function idleMic() { if (busyRec() || ui.calib || ui.listing || platform.audio.monitor.on) return; ui.mon = false; platform.audio.closeMic(); paintTransport(); }
  // 監聽中改了效果器、換了要錄的軌，馬上跟著變。
  function followMon() {
    if (!platform.audio.monitor.on || monTimer) return;
    monTimer = setTimeout(() => {
      monTimer = 0;
      const t = ui.rec ? track(P(), ui.rec.track) : armed();
      if (!t || !platform.audio.monitor.on) return;
      const plan = monitorPlan(t, engine.inputGain(t) ?? 1), key = JSON.stringify(plan);
      ui.monTrack = t.id;
      if (key !== monSent) { monSent = key; platform.audio.monitor.update(plan, coresFor(plan)); }
    }, 30);
  }
  async function standby() {
    const run = ++monRun, late = () => run !== monRun || busyRec() || !!ui.calib;
    const no = text => { if (late()) return; ui.mon = false; idleMic(); paintTransport(); if (text) toast(text, 9000); };
    const t = armed();
    if (!t) return no(S.noVocalArmed);
    let got;
    try {
      if (!await ensureAudio()) return no('');
      if (late() || !ui.mon) return;
      got = await platform.audio.openMic({processing: ui.processing});
    } catch (e) { return no(e.code === 'cancelled' ? '' : S[e.code] ?? S.nomic); }
    if (late() || !ui.mon) return;
    if (got.gone || got.outOk !== true) return no(S.monAway); // 可能會從喇叭放出來
    await openMonitor(t);
    if (late()) return;
    if (platform.audio.monitor.on) toast(S.monOn, 7000); else idleMic();
  }
  async function openMonitor(t) {
    const no = text => { ui.mon = false; paintTransport(); toast(text, 9000); };
    if (!platform.audio.onChosen()) return no(S.monAway);
    if (ui.processing) return no(S.monProcessing); // 瀏覽器的降噪和回音消除會多等，也會把監聽當回音吃掉
    const plan = monitorPlan(t, engine.inputGain(t) ?? 1);
    try { await platform.audio.monitor.open(plan, {ids: coresFor(plan), level: monLevel()}); monSent = JSON.stringify(plan); ui.monTrack = t.id; ui.monNow = null; ui.monHeard = performance.now(); followMon(); }
    catch (e) { if (e.code !== 'cancelled') no(S.monFail); }
  }
  async function setMonitor(on) {
    if (on && !ui.monTold) {
      const at = ui.monMoves;
      if (!await ask({title: S.monTitle, body: S.monBody, yes: S.monYes})) return;
      if (at !== ui.monMoves) return toast(S.monDevice, 9000); // 問的時候又換了裝置
      ui.monTold = true;
    }
    ui.mon = on; paintTransport();
    if (!on) { ++monRun; platform.audio.monitor.close(); return idleMic(); }
    for (const id of ['eq', 'glue']) platform.renderer.core(id).catch(() => {}); // 先下載，按錄音時才不用等
    if (!ui.rec) return ui.arming ? undefined : standby();
    if (ui.rec.stopping) return;
    if (ui.rec.own) await openMonitor(track(P(), ui.rec.track)); else { ui.mon = false; paintTransport(); toast(S.monAway, 9000); }
  }
  $('btnMon').onclick = () => setMonitor(!ui.mon);
  platform.audio.monitor.onState(e => {
    if (e.why === 'moved') { ++ui.monMoves; ui.monTold = false; }
    if (e.why && (e.was || ui.mon)) { ui.mon = false; toast(e.why === 'failed' ? S.monFail : S.monDevice, 12000); setTimeout(idleMic); } // 換裝置的流程跑完再關
    sendParams(); paintTransport();
  });

  // ===== 延遲補償 =====
  $('latChip').onclick = () => { paintLat(); $('latDlg').showModal(); };
  onShut('latDlg', 'latClose', () => ui.calib);
  function paintLat() {
    const p = P();
    $('latRange').value = Math.round(p.latencyMs); syncRange($('latRange'));
    $('latVal').textContent = `${Math.round(p.latencyMs)} ms`;
    $('countRange').value = p.countIn; syncRange($('countRange'));
    $('countVal').textContent = p.countIn;
    $('procOn').checked = ui.processing; $('chimeOn').checked = p.click === 'chime';
    $('monBox').hidden = phone; $('monRange').value = ui.monDb; syncRange($('monRange')); $('monVal').textContent = fmtDb(ui.monDb);
    $('lowOn').checked = platform.audio.wantLow; $('lowNote').textContent = platform.audio.low !== null && platform.audio.low !== platform.audio.wantLow ? S.lowLater : platform.audio.wantLow ? S.lowAlign : '';
    $('latGuess').textContent = audioOn ? fill(S.latGuess, platform.audio.guessMs()) : '';
  }
  $('latRange').oninput = e => { change('lat', p => { p.latencyMs = Number(e.target.value); }, 'lat'); paintLat(); paintTop(); };
  $('countRange').oninput = e => { change('count', p => { p.countIn = Number(e.target.value); }, 'count'); paintLat(); };
  $('chimeOn').onchange = e => { change('click', p => { p.click = e.target.checked ? 'chime' : 'tick'; }); sendParams(); };
  $('procOn').onchange = e => { ui.processing = e.target.checked; };
  $('monRange').oninput = e => { ui.monDb = Number(e.target.value); platform.audio.monitor.level(monLevel()); paintLat(); };
  $('lowOn').onchange = e => { platform.audio.setLow(e.target.checked); paintLat(); };
  // 量測共用：開麥克風、跑 run、收乾淨。out 是寫結果的地方，run 回傳要顯示的字。
  async function measure(out, run) {
    if (busyRec() || ui.calib || ui.listing || ui.exporting) return;
    // 一開始就占住：量測和錄音共用同一個錄音器。
    ui.calib = {id: newId('p'), ctx0: null};
    // 量測時耳機貼著麥克風，監聽開著會嘯叫。量完也不自動打開。
    ++monRun; ui.mon = false; platform.audio.monitor.close(); paintTransport();
    const lock = on => { $('latMeasure').disabled = $('monMeasure').disabled = on; };
    lock(true);
    const quit = t => { const why = ui.calib.cut?.trim() ?? t; platform.audio.closeMic(); ui.calib = null; lock(false); out.textContent = why; };
    if (ui.playing) stop();
    if (!await ensureAudio() || ui.calib.cut) return quit('');
    try {
      const got = await platform.audio.openMic({processing: false});
      // 只量選好的那組裝置，不然之後的錄音會錯位。
      if (got.outOk !== true) return quit(outText(got.outOk, S.outAway));
      if (got.gone) return quit(S.micAway);
    } catch (e) { return quit(S[e.code] ?? S.nomic); }
    await platform.audio.settle();
    const bad = await platform.audio.micReady();
    if (bad || ui.calib.cut) return quit(S[bad] ?? ''); // 等的時候拔掉、關了視窗或切走
    out.textContent = S.latMeasuring;
    let say;
    try { say = await run(); } catch (e) { say = e.code === 'cancelled' ? '' : S.monFail; }
    quit(say);
  }
  // 放一次測試音，回傳 assess() 的結果。send：測試音從哪裡放出去。
  // 聲卡剛打開時可能卡一下，斷掉就自動再量一次。
  async function listen(send, echo) { const r = await hearTone(send, echo); return !r.ok && ['gap', 'unsteady'].includes(r.why) && !ui.calib.cut ? hearTone(send, echo) : r; }
  async function hearTone(send, echo) {
    const id = ui.calib.id = ui.calib.used ? newId('p') : ui.calib.id, signal = probe(RATE), chunks = []; // 上一次的測試音和計時器不能動到這一次
    ui.calib.used = true; ui.calib.ctx0 = null;
    const off = platform.audio.onRecorder(m => { if (m.type === 'chunk') chunks.push(m); else if (m.type === 'stopped' && ui.calib?.id === id) ui.calib.got(true); });
    const done = await new Promise(resolve => {
      ui.calib.finish = () => platform.audio.toRecorder({type: 'stop'});
      ui.calib.got = resolve;
      setTimeout(() => resolve(false), 8000);
      platform.audio.toRecorder({type: 'start'});
      setTimeout(() => { if (ui.calib?.id === id && !ui.calib.cut) send(id, signal); }, 150);
    });
    off();
    // 測試音和錄音器都要停，不然會播進下一次錄音。
    if (!done || ui.calib.cut) { platform.audio.toRecorder({type: 'stop'}); platform.audio.toMixer({type: 'stop'}); return {ok: false, why: 'quiet'}; }
    return assess(signal, chunks, ui.calib.ctx0, RATE, {echo});
  }
  const heardWrong = r => ({echo: S.latEcho, clip: S.latClip, gap: S.latGap, unsteady: S.latGap}[r.why] ?? S.latFail);
  $('latMeasure').onclick = () => measure($('latResult'), async () => {
    const r = await listen((id, data) => platform.audio.toMixer({type: 'probe', id, data}), .34);
    if (!r.ok) return heardWrong(r);
    change('lat', p => { p.latencyMs = Math.round(r.ms * 10) / 10; });
    paintLat(); paintTop();
    return fill(S.latDone, r.ms.toFixed(1), Math.min(99, r.confidence).toFixed(1));
  });
  // 監聽延遲：測試音從麥克風的位置進去，走過 EQ、壓縮、限幅，從耳機出來，再由麥克風收回。
  // 先量沒有效果器的，才知道是裝置慢還是效果器慢。只顯示，不改錄音的對齊。
  $('monMeasure').onclick = () => measure($('monResult'), async () => {
    ui.monMs = null;
    const t = armed() ?? vocals()[0], full = fullPlan(monitorPlan({...t, input: 0})), got = [];
    for (const plan of [{...full, slots: []}, full]) {
      await platform.audio.monitor.open(plan, {ids: coresFor(plan), measure: true});
      const r = await listen((id, data) => platform.audio.monitor.probe(id, data), .15);
      if (!r.ok) return heardWrong(r);
      got.push(r);
    }
    if (Math.abs(got[0].ms - got[1].ms) > 1) return S.latGap; // 效果器不花時間，兩次差太多就是量得不穩
    const [bare, all] = got, v = verdict(all.ms, all.error);
    ui.monMs = {ms: all.ms, bare: bare.ms, verdict: v};
    return `${platform.audio.simulated ? S.monSim : ''}${fill(S.monDone, all.ms.toFixed(1), bare.ms.toFixed(1))} ${{good: S.monGood, fair: S.monFair, bad: S.monBad}[v]}`;
  });

  // ===== 匯入 =====
  async function importFiles(files, target, at = 0) {
    if (!files.length || locked()) return;
    for (const file of files) {
      toast(fill(S.reading, file.name), 60000);
      let ch;
      try { ch = await platform.files.decode(file); } catch { toast(fill(S.badFile, file.name), 7000); continue; }
      if (!ch.length || !ch[0].length) { toast(fill(S.badFile, file.name), 7000); continue; }
      if (ch[0].length > MAX_FILE_FRAMES) { toast(fill(S.tooLong, file.name), 7000); continue; }
      const id = newId('s'), name = file.name.replace(/\.[^.]+$/, '');
      engine.addSource(id, ch); sourcePeaks.set(id, peaks(ch));
      let tid = target, left = false;
      const before = $('toast').textContent, ok = change('import', p => {
        left = E.unsoloClips(p);
        E.addSource(p, id, {frames: ch[0].length, channels: ch.length, name});
        if (tid === 'backing') { track(p, 'backing').clips = []; E.addClip(p, 'backing', id, 0, name); return; }
        let t = track(p, tid);
        if (!t || t.kind !== 'vocal') { t = p.tracks.find(x => x.kind === 'vocal' && !x.clips.length) ?? E.addVocal(p); if (!t) return false; }
        tid = t.id;
        const c = E.addClip(p, t.id, id, at, name);
        track(p, t.id).clips.pop(); E.placeTake(p, t.id, c, !phone); fitInput(p, t.id);
      });
      if (!ok) { if ($('toast').textContent === before) toast(S.addVocalFull, 7000); continue; }
      if (tid !== 'backing') ui.sel = tid;
      toast(left ? S.soloOff : '', 7000);
      paintAll();
    }
    await save();
  }
  $('btnImportBacking').onclick = async () => importFiles(await platform.files.pick(), 'backing');
  $('btnAddVocal').onclick = () => { let id; change('track', p => { const t = E.addVocal(p); if (!t) return false; id = t.id; }); if (id) ui.sel = id; paintAll(); };
  const wrapEl = $('lanesWrap');
  wrapEl.addEventListener('dragover', e => { e.preventDefault(); });
  wrapEl.addEventListener('drop', e => {
    e.preventDefault();
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    const lane = e.target.closest('.lane,.tk-lane'), r = $('lanesInner').getBoundingClientRect();
    const p = P(), at = snap(fr(e.clientX - r.left), p.bpm, RATE, p.snap);
    const target = lane?.dataset.track ?? (p.tracks.find(t => t.kind === 'backing').clips.length ? sel().id : 'backing');
    importFiles(files, target, target === 'backing' ? 0 : at);
  });

  // ===== 時間軸：選取、拖拉移動、修邊、剪開、刪除 =====
  let drag = null, swipe = null;
  // 兩次錄音的接點：兩邊一起動。同一次錄音剪開的照舊各自修，按住 Alt 也是。
  function seamOf(d, alt) {
    const p = P(), f = !alt && findClip(p, d.id), s = f && E.seamAt(f.track, f.clip, d.mode);
    const kept = x => f.track.takes?.some(k => k.source === x.source);
    return s && s.left.source !== s.right.source && kept(s.left) && kept(s.right) ? s : null;
  }
  $('lanes').addEventListener('click', async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'pick-backing') return importFiles(await platform.files.pick(), 'backing');
    if (act === 'pick-vocal') return importFiles(await platform.files.pick(), vocals()[0]?.id, 0);
    if (act === 'rec') return record();
  });
  $('lanes').addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const lane = e.target.closest('.lane');
    if (!lane) return;
    const clipEl = e.target.closest('.clip'), r = $('lanesInner').getBoundingClientRect(), x = e.clientX - r.left;
    if (ui.sel !== lane.dataset.track) { ui.sel = lane.dataset.track; ui.more = false; focus(); paintHeaders(); paintRack(); document.querySelectorAll('.lane').forEach(l => l.classList.toggle('selected', l === lane)); }
    if (!clipEl) { ui.clip = ui.loopClip = null; document.querySelectorAll('.clip.sel').forEach(c => c.classList.remove('sel')); paintTakes(); seek(fr(x)); return; }
    const f = findClip(P(), clipEl.dataset.clip), cr = clipEl.getBoundingClientRect();
    ui.clip = f.clip.id;
    markClip(); placeBar();
    const mode = e.clientX - cr.left < 8 ? 'start' : cr.right - e.clientX < 8 ? 'end' : 'move';
    drag = {el: clipEl, id: f.clip.id, mode, x0: x, clip: {...f.clip}, track: f.track.id, kind: f.track.kind, moved: false, pointer: e.pointerId};
    clipEl.setPointerCapture(e.pointerId);
  });
  $('lanes').addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const r = $('lanesInner').getBoundingClientRect(), dx = fr(e.clientX - r.left - drag.x0), p = P(), c = drag.clip;
    if (!drag.moved && Math.abs(e.clientX - r.left - drag.x0) < 3) return;
    if (!drag.moved) { drag.moved = true; placeBar(); }
    if (drag.mode === 'move') {
      drag.at = snap(c.at + dx, p.bpm, RATE, p.snap);
      drag.el.style.left = `${px(drag.at)}px`;
      const over = document.elementsFromPoint(e.clientX, e.clientY).find(el => el.classList?.contains('lane'));
      const to = over && track(p, over.dataset.track);
      drag.to = to && to.kind === drag.kind ? to.id : drag.track;
      const home = document.querySelector(`.lane[data-track="${drag.track}"]`), dest = document.querySelector(`.lane[data-track="${drag.to}"]`);
      drag.el.style.transform = `translateY(${dest.offsetTop - home.offsetTop}px)`;
    } else if (drag.seam ??= seamOf(drag, e.altKey) ?? false) {
      const {left, right} = drag.seam, q = structuredClone(p);
      drag.trim = Math.round((drag.mode === 'start' ? c.at : c.at + c.length) + dx);
      E.moveSeam(q, left.id, right.id, drag.trim);
      for (const {id} of [left, right]) { const n = findClip(q, id).clip, el = document.querySelector(`.clip[data-clip="${id}"]`); el.style.left = `${px(n.at)}px`; el.style.width = `${Math.max(2, px(n.length))}px`; }
    } else {
      const edge = snap((drag.mode === 'start' ? c.at : c.at + c.length) + dx, p.bpm, RATE, p.snap);
      const q = structuredClone(p);
      E.trimClip(q, c.id, drag.mode, edge);
      const n = findClip(q, c.id).clip;
      drag.trim = edge;
      drag.el.style.left = `${px(n.at)}px`; drag.el.style.width = `${Math.max(2, px(n.length))}px`;
    }
  });
  const endDrag = e => {
    if (!drag) return;
    const d = drag;
    drag = null;
    // 點一下：播放線跟過去，接著按 S 就從這裡剪
    if (!d.moved) { if (e?.type === 'pointerup' && !ui.playing && !busyRec()) seek(fr(d.x0)); return; }
    if (d.mode === 'move') change('move', p => { E.moveClip(p, d.id, d.at ?? d.clip.at, d.to); });
    else if (d.seam) change('seam', p => E.moveSeam(p, d.seam.left.id, d.seam.right.id, d.trim));
    else change('trim', p => { E.trimClip(p, d.id, d.mode, d.trim); });
    paintLanes(); paintTop();
  };
  // 在錄音列上橫著刷。放開才換；Esc、開始錄音或被系統取消都不算。
  const swipeAt = e => fr(e.clientX - $('lanesInner').getBoundingClientRect().left);
  function drawSwipe() {
    const {take: k, x0, x1} = swipe, a = Math.max(k.at, Math.min(x0, x1)), b = Math.min(k.at + k.length, Math.max(x0, x1));
    swipe.range = b > a ? [a, b] : null;
    const el = swipe.mark; el.hidden = !swipe.range;
    if (swipe.range) { el.style.left = `${px(a)}px`; el.style.width = `${px(b - a)}px`; }
  }
  function endSwipe(ok) {
    if (!swipe) return;
    const s = swipe; swipe = null;
    clearInterval(s.timer); s.mark?.remove();
    if (!ok) return;
    if (!s.moved) { if (!busyRec()) seek(s.x0); return; }
    if (s.range) useTake(s.take.id, ...s.range);
  }
  $('lanes').addEventListener('pointerdown', e => {
    const lane = e.target.closest('.tk-lane'), f = lane && E.findTake(P(), lane.dataset.take);
    if (!f || e.button !== 0 || swipe) return;
    ui.clip = null; markClip(); placeBar(); // 不然按刪除會刪到看不見的那段
    const x = swipeAt(e);
    swipe = {lane, take: f.take, x0: x, x1: x, px0: e.clientX, pointer: e.pointerId};
    lane.setPointerCapture(e.pointerId);
  });
  $('lanes').addEventListener('pointermove', e => {
    if (!swipe || e.pointerId !== swipe.pointer) return;
    if (!swipe.moved) {
      if (Math.abs(e.clientX - swipe.px0) < 3) return;
      if (locked()) return endSwipe(false);
      swipe.moved = true;
      swipe.lane.append(swipe.mark = Object.assign(document.createElement('i'), {className: 'tk-swipe'}));
      // 靠近左右邊緣時自動捲動
      swipe.timer = setInterval(() => {
        const wrap = $('lanesWrap'), r = wrap.getBoundingClientRect(), by = swipe.at.clientX > r.right - 30 ? 14 : swipe.at.clientX < r.left + 30 ? -14 : 0;
        if (by) { wrap.scrollLeft += by; swipe.x1 = swipeAt(swipe.at); drawSwipe(); }
      }, 30);
    }
    const p = P(), x = swipeAt(e);
    swipe.at = {clientX: e.clientX}; swipe.x1 = e.ctrlKey || e.metaKey ? snap(x, p.bpm, RATE, true) : x;
    drawSwipe();
  });
  // 掛在 document：可能在別處放開
  document.addEventListener('pointerup', e => { if (swipe?.pointer === e.pointerId) endSwipe(true); });
  document.addEventListener('pointercancel', e => { if (swipe?.pointer === e.pointerId) endSwipe(false); });
  document.addEventListener('lostpointercapture', e => { if (swipe?.pointer === e.pointerId) endSwipe(false); });
  addEventListener('keydown', e => { if (swipe && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endSwipe(false); } }, true);
  // ===== 片段左上角的小列：增益旋鈕、靜音、獨奏（操作方式參考 REAPER） =====
  // 全部片段共用一個，放在會重畫的區塊外面，轉到一半才不會被換掉。
  const bar = $('clipBar'), knob = $('clipGain');
  let turns = 0;
  function placeBar() {
    if (mob) return;
    const held = turn?.id ?? (bar.querySelector(':focus-visible') ? bar.dataset.clip : null), p = P();
    // 矮軌放不下：滑鼠要拖片段，只有用鍵盤時才出現
    const keys = !ui.hot && !!document.querySelector('#lanes .clip:focus-visible');
    const f = ui.auto || drag?.moved || busyRec() ? null : [held, ui.hot, ui.clip].reduce((a, id) => { const g = a || !id ? null : findClip(p, id); return a ?? (g && (id === held || keys || !layout.short(g.track.id)) ? g : null); }, null);
    document.querySelectorAll('.clip').forEach(el => el.classList.toggle('at', el.dataset.clip === f?.clip.id));
    const wrap = $('lanesWrap'), c = f?.clip;
    // 捲到畫面外就收起來；正在調的不收，不然焦點會不見
    const lane = f && document.querySelector(`.lane[data-track="${f.track.id}"]`);
    bar.hidden = !f || (!held && (lane.offsetTop + lane.offsetHeight < wrap.scrollTop + 12 || lane.offsetTop > wrap.scrollTop + wrap.clientHeight - 12 || px(c.at + c.length) < wrap.scrollLeft || px(c.at) > wrap.scrollLeft + wrap.clientWidth));
    if (bar.hidden) return;
    const gain = c.gain ?? 0;
    bar.dataset.clip = c.id;
    bar.style.left = `${Math.max(wrap.scrollLeft, Math.min(Math.max(px(c.at), wrap.scrollLeft) + 9, wrap.scrollLeft + wrap.clientWidth - bar.offsetWidth - 4))}px`; // 讓開左邊 8 px 的修剪區
    bar.style.top = `${lane.offsetTop + Math.min(6, (lane.offsetHeight - 26) / 2)}px`;
    bar.setAttribute('aria-label', fill(S.clipBar, c.name || p.sources[c.source]?.name || ''));
    knob.style.setProperty('--turn', `${gain < 0 ? gain / -GAIN_MIN * 135 : gain / GAIN_MAX * 135}deg`);
    knob.setAttribute('aria-label', S.clipGainOf); knob.setAttribute('aria-valuenow', gain); knob.setAttribute('aria-valuetext', fmtDb(gain));
    $('clipDb').textContent = fmtDb(gain);
    for (const [id, on, tip] of [['clipMute', c.mute, S.clipMuteTip], ['clipSolo', c.solo, S.clipSoloTip]]) { $(id).setAttribute('aria-pressed', !!on); $(id).setAttribute('aria-label', tip); }
  }
  const markClip = () => {
    const all = [...document.querySelectorAll('.clip')], stop = all.find(c => c.dataset.clip === ui.clip) ?? all[0]; // 至少留一個 Tab 停點
    for (const c of all) { const on = c.dataset.clip === ui.clip; c.classList.toggle('sel', on); c.setAttribute('aria-pressed', on); c.tabIndex = c === stop ? 0 : -1; }
    paintTakes();
  };

  // 鍵盤：左右換片段，上下換軌，Tab 到旋鈕。
  $('lanes').addEventListener('focusin', e => {
    const el = e.target.closest('.clip');
    if (!el || !el.matches(':focus-visible') || el.dataset.clip === ui.clip) return;
    pickClip(el.dataset.clip); placeBar();
  });
  $('lanes').addEventListener('keydown', e => {
    const f = findClip(P(), e.target.closest('.clip')?.dataset.clip);
    // 滑鼠可能停在別段上，用鍵盤時以焦點為準
    if (f) { ui.hot = null; if (ui.clip !== f.clip.id) pickClip(f.clip.id); placeBar(); }
    const way = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[e.key];
    if (!f || !way || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const list = P().tracks.filter(t => t.clips.length), k = list.findIndex(t => t.id === f.track.id), row = [...f.track.clips].sort((a, b) => a.at - b.at);
    const to = way[0] ? row[row.findIndex(c => c.id === f.clip.id) + way[0]] : list[k + way[1]]?.clips.reduce((a, c) => Math.abs(c.at - f.clip.at) < Math.abs(a.at - f.clip.at) ? c : a);
    if (!to) return;
    pickClip(to.id);
    const wrap = $('lanesWrap'), a = px(to.at), b = px(to.at + to.length);
    if (b < wrap.scrollLeft + 40 || a > wrap.scrollLeft + wrap.clientWidth - 140) wrap.scrollLeft = a - 40;
    const el = document.querySelector(`.clip[data-clip="${to.id}"]`), lane = el.parentElement;
    if (lane.offsetTop < wrap.scrollTop || lane.offsetTop + lane.offsetHeight > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = lane.offsetTop;
    el.focus({preventScroll: true}); placeBar();
  });
  function pickClip(id) {
    const f = findClip(P(), id);
    if (!f) return null;
    ui.clip = id;
    markClip();
    if (ui.sel !== f.track.id) { ui.sel = f.track.id; ui.more = false; focus(); paintHeaders(); paintRack(); document.querySelectorAll('.lane').forEach(l => l.classList.toggle('selected', l.dataset.track === ui.sel)); }
    return f.clip;
  }
  // 一次手勢共用一個 key，復原只算一步。
  function setGain(id, v, key) {
    const to = Math.round(Math.max(GAIN_MIN, Math.min(GAIN_MAX, v)) * 10) / 10;
    if (change('gain', p => E.setClip(p, id, 'gain', to), key)) { placeBar(); cancelAnimationFrame(waveRaf); waveRaf = requestAnimationFrame(drawWaves); }
  }
  const gainKey = id => `gain:${id}:${++turns}`;
  $('lanesInner').addEventListener('pointerover', e => { if (e.target.closest('#clipBar')) return; const id = e.target.closest('.clip')?.dataset.clip ?? null; if (id !== ui.hot) { ui.hot = id; placeBar(); } });
  // 矮軌上用鍵盤叫出的小列會蓋住片段：滑鼠一碰就讓開
  $('lanesInner').addEventListener('pointermove', e => {
    const f = !turn && e.target.closest('#clipBar') && findClip(P(), bar.dataset.clip);
    if (!f || !layout.short(f.track.id)) return;
    if (bar.contains(document.activeElement)) document.querySelector(`.clip[data-clip="${f.clip.id}"]`)?.focus({preventScroll: true});
    ui.hot = f.clip.id; placeBar();
  });
  $('lanesInner').addEventListener('pointerleave', () => { ui.hot = null; placeBar(); });
  bar.addEventListener('focusin', placeBar); bar.addEventListener('focusout', () => setTimeout(placeBar));
  knob.addEventListener('pointerdown', e => {
    if (e.button !== 0 || locked()) return;
    const c = pickClip(bar.dataset.clip);
    if (!c) return;
    turn = {id: c.id, y: e.clientY, v: c.gain ?? 0, set: c.gain ?? 0, key: gainKey(c.id), pointer: e.pointerId};
    knob.setPointerCapture(e.pointerId); knob.classList.add('turning');
  });
  knob.addEventListener('pointermove', e => {
    if (!turn || e.pointerId !== turn.pointer) return;
    // 轉到一半開始錄音，或增益被別處改過：到此為止
    if (busyRec() || (findClip(P(), turn.id)?.clip.gain ?? 0) !== turn.set || !findClip(P(), turn.id)) return endTurn();
    turn.v = Math.max(GAIN_MIN, Math.min(GAIN_MAX, turn.v + (turn.y - e.clientY) * (e.shiftKey || e.ctrlKey || e.metaKey ? .05 : .25))); turn.y = e.clientY;
    setGain(turn.id, turn.v, turn.key); turn.set = findClip(P(), turn.id)?.clip.gain ?? 0;
  });
  // cancel：被系統取消，退回轉之前。
  function endTurn(cancel = false) {
    if (!turn) return;
    const t = turn; turn = null;
    knob.classList.remove('turning');
    if (cancel && !busyRec() && (findClip(P(), t.id)?.clip.gain ?? 0) === t.set) doc.revert(t.key);
    paintLanes();
  }
  knob.addEventListener('pointerup', () => endTurn());
  for (const ev of ['pointercancel', 'lostpointercapture']) knob.addEventListener(ev, () => endTurn(true));
  knob.addEventListener('dblclick', () => { if (locked()) return; const id = bar.dataset.clip; setGain(id, 0, gainKey(id)); paintLanes(); });
  // 滾輪和按鍵：停手半秒就算下一步。
  let nudge = null;
  function nudgeGain(by) {
    const id = bar.dataset.clip, c = findClip(P(), id)?.clip;
    if (!c || locked()) return;
    if (nudge?.id !== id || performance.now() - nudge.at > 500 || Math.abs(nudge.v - (c.gain ?? 0)) > .06) nudge = {id, v: c.gain ?? 0, key: gainKey(id)};
    nudge.v = Math.max(GAIN_MIN, Math.min(GAIN_MAX, nudge.v + by)); nudge.at = performance.now();
    setGain(id, nudge.v, nudge.key); paintLanes();
  }
  knob.addEventListener('wheel', e => { if (e.ctrlKey) return; e.preventDefault(); const d = -(e.deltaY || e.deltaX) * (e.deltaMode ? .5 : .01); nudgeGain(Math.max(-1, Math.min(1, d)) * (e.shiftKey ? .2 : 1)); }, {passive: false});
  knob.addEventListener('keydown', e => {
    const by = {ArrowUp: .5, ArrowRight: .5, ArrowDown: -.5, ArrowLeft: -.5, PageUp: 3, PageDown: -3}[e.key];
    if (by === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation(); nudgeGain(e.shiftKey ? by / 5 : by);
  });
  // 馬上重剪，不等 120 ms。
  function flip(label, fn) {
    if (locked()) return;
    const c = pickClip(bar.dataset.clip);
    if (!c || !change(label, p => fn(p, c.id))) return;
    sync(); paintLanes(); paintHeaders();
    const p = P(), f = findClip(p, c.id);
    if (f.clip.solo && (f.track.mute || (p.tracks.some(t => t.solo && !t.mute) && !f.track.solo))) toast(S.clipHidden, 7000);
  }
  $('clipMute').onclick = () => flip('clipMute', E.toggleClipMute);
  $('clipSolo').onclick = () => flip('clipSolo', (p, id) => E.setClip(p, id, 'solo', !findClip(p, id).clip.solo));

  $('lanes').addEventListener('pointerup', endDrag);
  $('lanes').addEventListener('pointercancel', endDrag);
  function split() {
    const p = P(), f = ui.clip && findClip(p, ui.clip);
    const targets = f && ui.pos > f.clip.at && ui.pos < f.clip.at + f.clip.length ? [f.clip] : sel().clips.filter(c => ui.pos > c.at && ui.pos < c.at + c.length);
    if (!targets.length) return toast(S.cutNone, 5000);
    change('split', q => { for (const c of targets) E.splitClip(q, c.id, ui.pos); });
    paintLanes();
  }
  function del() { if (!ui.clip) return; const id = ui.clip; ui.clip = null; change('delete', p => E.deleteClip(p, id)); paintLanes(); paintTop(); }
  $('btnCut').onclick = split;
  $('btnUndo').onclick = () => { endTurn(); autoLane?.drop(); if (!busyRec() && doc.undo()) { ui.clip = null; afterHistory(); } };
  $('btnRedo').onclick = () => { endTurn(); autoLane?.drop(); if (!busyRec() && doc.redo()) { ui.clip = null; afterHistory(); } };
  function afterHistory() {
    endSwipe(false);
    if (ui.hear && !E.findTake(P(), ui.hear)) { if (ui.playing) stop(); unhear(); }
    if (!track(P(), ui.sel)) ui.sel = P().tracks[0].id;
    paintAll();
  }
  $('btnSnap').onclick = () => { change('snap', p => { p.snap = !p.snap; }); paintTop(); };
  const zoom = k => { const wrap = $('lanesWrap'), center = fr(wrap.scrollLeft + wrap.clientWidth / 2); ui.zoom = Math.max(4, Math.min(800, ui.zoom * k)); paintRuler(); paintLanes(); wrap.scrollLeft = px(center) - wrap.clientWidth / 2; scrollRuler(); };
  $('btnZoomIn').onclick = () => zoom(1.5); $('btnZoomOut').onclick = () => zoom(1 / 1.5);
  $('trackHeaders').addEventListener('scroll', () => { $('lanesWrap').scrollTop = $('trackHeaders').scrollTop; });
  $('lanesWrap').addEventListener('scroll', () => { $('trackHeaders').scrollTop = $('lanesWrap').scrollTop; scrollRuler(); placeBar(); cancelAnimationFrame(waveRaf); waveRaf = requestAnimationFrame(drawWaves); });
  $('lanesWrap').addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : .8); } }, {passive: false});

  document.addEventListener('keydown', e => {
    // 剛拉過滑桿也能按字母鍵；方向鍵留給滑桿，刪除鍵不管，免得誤刪片段
    const slider = e.target.matches?.('input[type=range]') && !e.target.closest('dialog[open]');
    if (mob || (!slider && e.target.closest?.('input,select,textarea,dialog[open]')) || (slider && /^(Home|End|Page|Arrow|Delete|Backspace)/.test(e.key))) return;
    // 開著注音之類的輸入法時，key 不是英文字母，改看按的是哪一顆
    const k = (!e.altKey && (!/^[ -~]+$/.test(e.key) || e.key === 'Process') ? /^Key(.)$/.exec(e.code)?.[1] ?? e.key : e.key).toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); (e.shiftKey ? $('btnRedo') : $('btnUndo')).click(); }
    else if (mod && k === 'y') { e.preventDefault(); $('btnRedo').click(); }
    else if (mod) return;
    else if (e.key === ' ' && !e.target.closest?.('button,.tool-sticker')) { e.preventDefault(); $('btnPlay').click(); }
    else if (k === 's' && !e.repeat && !e.target.closest?.('.tool-sticker')) split();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && ui.clip && !e.target.closest?.('.tk-head')) { e.preventDefault(); del(); }
    else if (k === 'r' && !e.target.closest?.('.tool-sticker')) $('btnRec').click();
    else if (k === 'e') toggleRack();
    else if (k === 'a' && !e.repeat) $('btnAuto').click();
    else if (k === 't' && !e.repeat) toggleTakes(ui.sel);
    else if ((e.key === 'PageUp' || e.key === 'PageDown') && !e.target.closest?.('#rack')) { e.preventDefault(); layout.zoom(e.key === 'PageUp' ? .2 : -.2); }
    else if (e.key === '?') $('btnHelp').click();
    else if (e.key === 'Home') $('btnRewind').click();
    else if (e.key === '+' || e.key === '=') zoom(1.5);
    else if (e.key === '-') zoom(1 / 1.5);
  });

  // ===== 匯出 =====
  // 記得上次選的，到關掉網頁為止。
  let kind = 'mix', tap = 'post-fader';
  const tapPick = name => TAPS.map(id => `<label><input type="radio" name="${name}" value="${id}"${id === tap ? ' checked' : ''}><span>${esc(S[`tap-${id}`])}</span><small>${esc(S[`tapNote-${id}`])}</small></label>`).join('');
  function paintExport() {
    const p = P(), stems = kind === 'stems', list = stemTracks(p);
    document.querySelectorAll('[name=expKind]').forEach(r => { r.checked = r.value === kind; });
    $('expTaps').hidden = !stems; $('limiterRow').hidden = stems;
    $('expTaps').querySelectorAll('label').forEach(x => x.remove()); $('expTaps').insertAdjacentHTML('beforeend', tapPick('expTap'));
    $('exportMeta').textContent = stems ? fill(S.stemMeta, RATE, fmtBytes(stemBytes(p, tap))) : fill(S.exportMeta, RATE, fmtTime(projectFrames(p) / RATE));
    $('exportGo').textContent = stems ? S.stemGo : S.exportGo;
    $('exportList').innerHTML = list.map(({track: t, skip}) => { const fx = fill(S.tools, t.bypassAll ? 0 : t.chain.filter(s => s.on).length), lv = `${t.auto?.vol ? S.autoBtn : fmtDb(t.vol)}・${t.auto?.pan ? S.autoBtn : fmtPan(t.pan)}`;
      return `<li><span>${esc(trackName(t))}</span><span>${stems ? skip ? S[`skip-${skip}`] : tap === 'pre-fx' ? S['tap-pre-fx'] : tap === 'pre-fader' ? fx : `${lv}・${fx}` : t.mute ? S.muted : skip === 'clips' ? S.clipsSilent : `${lv}・${fx}`}</span></li>`; }).join('') + (reverbUsed(p) && (!stems || tap === 'post-fader') ? `<li><span>${esc(S.reverbFile)}</span><span>${esc(roomName(p.reverb))}・${fmtDb(p.reverb.vol)}</span></li>` : '');
  }
  $('exportDlg').addEventListener('change', e => { if (e.target.name === 'expKind') kind = e.target.value; else if (e.target.name === 'expTap') tap = e.target.value; else return; const at = e.target.value, name = e.target.name; paintExport(); $('exportStatus').textContent = ''; $('seal').hidden = true; $('exportDlg').querySelector(`[name=${name}][value=${at}]`).focus(); });
  // 邊寫邊收成 Blob，省記憶體。
  // only：只要這一軌，給 WAV 不包 ZIP。
  async function renderStems(job, at, progress, only = null) {
    if (ui.playing) stop();
    const live = P(), p = structuredClone(live), files = [], names = new Map(P().tracks.map(t => [t.id, safeName(trackName(t))]));
    ui.exporting = job; placeLoad();
    if (loading.total) job.onLoad?.(loadText(loading), loading.done / loading.total);
    try {
      let now = null;
      const work = exportStems(engine, p, {tap: at, only, stale: () => job.cancelled, progress: v => { if (!job.cancelled) progress(v); },
        onStem: ({track: t, frames, channels}) => { const head = floatHead(frames, channels, RATE); now = {fresh: 0, name: `${String(files.length + 1).padStart(2, '0')}_${t ? names.get(t.id) : safeName(S.reverbFile)}_${at}.wav`, parts: [head], size: head.length, crc: crc32(head)}; },
        onChunk: ch => { const b = floatBody(ch); now.parts.push(b); now.size += b.length; if ((now.fresh += b.length) > 8e6) { now.parts = [new Blob(now.parts)]; now.fresh = 0; } now.crc = crc32(b, now.crc); },
        onEnd: () => { now.parts = [new Blob(now.parts)]; files.push(now); now = null; }});
      const quit = new Promise(done => { const t = setInterval(() => { if (job.cancelled) { clearInterval(t); done(null); } }, 100); work.catch(() => {}).finally(() => clearInterval(t)); });
      const r = await Promise.race([work, quit]);
      if (job.cancelled || !r) return null;
      if (!files.length) return {count: 0};
      if (only) return {bytes: files[0].parts[0], size: files[0].size, type: 'audio/wav', count: 1, seconds: r.frames / RATE, name: `${safeName(p.name || S.untitled)}_${files[0].name.slice(3)}`, note: at === 'post-fader' && sends(track(p, only) ?? {}) && p.reverb?.on ? `${S.stemNote} ${S.stemDry}` : S.stemNote};
      const z = zip(files), blob = new Blob(z.parts, {type: 'application/zip'});
      window.__lastExport = {frames: r.frames, bytes: blob.size, stems: files.map(f => f.name)};
      return {bytes: blob, size: blob.size, type: 'application/zip', count: r.count, seconds: r.frames / RATE, name: `${safeName(p.name || S.untitled)}_stems_${at}.zip`, note: S.stemNote};
    } finally { ui.exporting = null; placeLoad(); if (job.cancelled || P() !== live) sync(); } // 回到目前這版
  }
  $('btnExport').onclick = () => {
    if (busyRec() || ui.exporting) return;
    $('seal').classList.remove('go'); $('seal').hidden = true;
    const p = P();
    paintExport();
    $('exportStatus').textContent = '';
    $('limiterOn').checked = p.limiter;
    $('exportGo').disabled = false;
    $('exportDlg').showModal();
  };
  $('limiterOn').onchange = e => { change('limiter', p => { p.limiter = e.target.checked; }); sendParams(); };
  $('exportClose').onclick = () => { if (ui.exporting) ui.exporting.cancelled = true; $('exportDlg').close(); };
  $('exportDlg').addEventListener('cancel', () => { if (ui.exporting) ui.exporting.cancelled = true; });
  // 沒有聲音或中途取消時回傳 null；job.cancelled 設成 true 就會停。
  async function renderWav(job, progress) {
    if (ui.playing) stop(); // 聲卡執行緒要忙著混音，邊播會斷
    const p = P();
    ui.exporting = job; placeLoad();
    if (loading.total) job.onLoad?.(loadText(loading), loading.done / loading.total);
    try {
      // 分段混、分段寫，4 分鐘可以少用約 90 MB。
      let w = null;
      const mix = engine.exportMix(p, {progress: v => { if (!job.cancelled) progress(v); }, stale: () => job.cancelled,
        onChunk: (l, rr, at, total) => { if (!w) w = wav24Writer(total, 2, RATE); w.write([l, rr], at); }});
      const quit = new Promise(done => { const t = setInterval(() => { if (job.cancelled) { clearInterval(t); done(null); } }, 100); mix.catch(() => {}).finally(() => clearInterval(t)); });
      const r = await Promise.race([mix, quit]);
      if (job.cancelled || !r?.frames || !w) return null;
      window.__lastExport = {frames: r.frames, limiter: r.limiter, bytes: w.bytes.length}; // 給自動測試看
      return {bytes: w.bytes, seconds: r.frames / RATE, name: `${safeName(p.name || S.untitled)}_${S.fileTag}.wav`,
        note: !p.limiter ? S.limiterOff : r.limiter.acted ? fill(S.limiterActed, Math.abs(r.limiter.maxReductionDb).toFixed(1)) : S.limiterNone};
    } finally { ui.exporting = null; placeLoad(); if (job.cancelled || P() !== p) sync(); } // 回到目前這版
  }
  function exportError(e) {
    if (e?.code === 'fx') return S.fxExport;
    const t = e?.track && track(P(), e.track);
    return t ? fill(S.exportFailTrack, trackName(t)) : e?.message === 'audio' || e?.message === 'mixer' ? S.exportFailAudio : S.exportFail;
  }
  $('exportGo').onclick = async () => {
    if (ui.exporting) return;
    const job = {cancelled: false}, say = t => { $('exportStatus').textContent = t; };
    $('exportGo').disabled = true; $('seal').hidden = true; for (const r of $('exportDlg').querySelectorAll('[type=radio]')) r.disabled = true;
    try {
      say(S.exportPreparing);
      const stems = kind === 'stems', w = stems ? await renderStems(job, tap, v => say(fill(S.stemMaking, Math.round(v * 100)))) : await renderWav(job, v => say(fill(S.exporting, Math.round(v * 100))));
      if (job.cancelled) return;
      if (!w) return say(S.nothing);
      if (stems && !w.count) return say(hasSound() ? S.stemNone : S.nothing);
      platform.files.save(w.name, w.bytes, w.type);
      say(`${stems ? fill(S.stemDone, w.count) : S.exported} ${w.note}`);
      $('seal').hidden = false; $('seal').classList.add('go');
    } catch (e) { say(exportError(e)); console.error(e); } finally { $('exportGo').disabled = false; for (const r of $('exportDlg').querySelectorAll('[type=radio]')) r.disabled = false; }
  };

  // ===== 本機資料：備份、救回錄音、刪除 =====
  let answer = null;
  function ask({title, body, yes, no = S.cancel, extra = null}) {
    $('askTitle').textContent = title; $('askBody').textContent = body; $('askYes').textContent = yes; $('askNo').textContent = no;
    $('askExtra').hidden = !extra; $('askExtra').textContent = extra?.text ?? ''; $('askExtra').onclick = () => extra?.run();
    answer?.(false);
    $('askDlg').showModal(); $('askNo').focus();
    return new Promise(done => { answer = done; });
  }
  const reply = v => { const f = answer; answer = null; $('askDlg').close(); f?.(v); };
  $('askYes').onclick = () => reply(true);
  $('askNo').onclick = () => reply(false);
  // close 事件晚一步才來，不能把新開的詢問當成取消。
  $('askDlg').addEventListener('close', () => { if ($('askDlg').open) return; const f = answer; answer = null; f?.(false); });

  function backup() {
    try { platform.files.save(`${safeName(P().name || S.untitled)}.mujiu`, packBundle(P(), id => engine.sources.get(id)), 'application/octet-stream'); } catch (e) { toast(S.backupFail, 9000); console.error(e); return; }
    ui.backedRev = ui.rev; paintSave();
  }
  const replaceProject = (label, next) => change(label, p => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, next); });
  function afterReplace() { ui.range = ui.loopClip = null; if (ui.compare) compare(false); ui.autoKey.clear(); endTurn(); endSwipe(false); unhear(); ui.takes.clear(); layout?.forget(); ui.sel = vocals()[0]?.id ?? 'backing'; ui.clip = null; ui.pos = 0; paintAll(); }
  async function openBackup(file) {
    if (!file || locked()) return false;
    let got;
    // 讀完、檢查過才動目前的專案。
    try { got = await readBundle(file); } catch (e) { toast(e.code === 'newer' ? S.openNewer : e.code === 'format' ? S.openFormat : S.openDamaged, 9000); return false; }
    if (hasSound() && !await ask({title: S.openTitle, body: fill(S.openBody, got.project.name || S.untitled, got.project.tracks.reduce((n, t) => n + t.clips.length, 0)), yes: S.openYes, extra: {text: S.backupFirst, run: backup}})) return false;
    if (locked()) return false;
    for (const [id, a] of got.audio) { engine.addSource(id, a); sourcePeaks.set(id, peaks(a)); }
    if (!replaceProject('open', got.project)) return false;
    if (ui.playing) stop();
    afterReplace();
    const ok = await save();
    toast(got.missing.length ? fill(S.draftMissing, got.missing.length) : ok ? S.openDone : S.openUnsaved, 8000);
    return true;
  }
  // 磁碟上的專案已經含有它才清掉。
  async function unfinished() {
    if (ui.storage === 'off') return [];
    const out = [];
    for (const e of await TakeJournal.list(store.kv)) {
      if (e.id === ui.rec?.id || journals.has(e.id)) continue;
      if (!e.blocks.length || store.safe.has(e.id)) await TakeJournal.remove(store.kv, e.id);
      else out.push(e);
    }
    return out;
  }
  async function recover(entry) {
    if (locked()) return false;
    const m = entry.meta, {data, first, gaps} = await TakeJournal.read(store.kv, entry);
    if (!data.length) return false;
    const n = v => Number.isFinite(v) ? v : null, name = fill(S.recoveredName, new Date(m.at || Date.now()).toLocaleString(document.documentElement.lang));
    // 存檔成功時才由 save() 刪日誌。
    journals.set(entry.id, {remove: () => TakeJournal.remove(store.kv, entry.id)});
    const ok = placeRecording({keepOld: true, id: entry.id, track: m.track, start: n(m.start) ?? 0, ctx0: n(m.ctx0), first, latency: n(m.latency) ?? 0, from: Math.max(0, n(m.from) ?? 0), data, name});
    if (ok === 'early') { discard(entry.id); return true; }
    if (!ok) { journals.delete(entry.id); return false; }
    await save();
    toast(gaps ? fill(S.recGaps, gaps) : S.recovered, 8000);
    return true;
  }
  const seconds = entry => { const a = entry.blocks[0], b = entry.blocks.at(-1); return Math.max(1, Math.round((b.first - a.first) / RATE) + 1); };
  const when = t => t ? new Date(t).toLocaleString(document.documentElement.lang) : '';
  async function askRecover() {
    const list = await unfinished();
    if (!list.length) return;
    for (const e of list) {
      const yes = await ask({title: S.recoverTitle, body: fill(S.recoverBody, when(e.meta.at), fmtTime(seconds(e))), yes: S.recoverYes, no: S.recoverLater});
      if (yes) await recover(e);
    }
  }
  let library = [];
  // 收著但成品沒用到的錄音：全部刪掉才會真的空出來，所以要先問。
  const bytesOf = ids => [...ids].reduce((n, id) => n + (P().sources[id]?.frames ?? 0) * (P().sources[id]?.channels ?? 0) * 4, 0), heldBytes = () => bytesOf(usedSources(P()));
  function paintSpare() {
    const list = E.spareTakes(P());
    $('spareRow').hidden = !list.length;
    $('spareTxt').textContent = fill(S.spareTxt, list.length, fmtBytes(bytesOf(new Set(list.map(k => k.source)))));
  }
  $('btnSpare').onclick = async () => {
    const list = E.spareTakes(P());
    if (locked() || !list.length || !await ask({title: S.spareTitle, body: fill(S.spareBody, list.length), yes: S.libDel})) return;
    if (locked()) return;
    if (ui.playing) stop();
    unhear();
    const ids = new Set(E.spareTakes(P()).map(k => k.source));
    doc.quiet(E.clearSpare); doc.forget(ids);
    // 還沒存進草稿的，日誌也要刪，不然下次又問要不要救回
    for (const id of ids) { sourcePeaks.delete(id); await discard(id); }
    paintAll(); sync(); await save(); paintData();
  };
  async function paintData() {
    const est = await platform.storage.estimate();
    $('dataUse').textContent = est?.usage !== undefined ? fill(S.dataUse, fmtBytes(est.usage), fmtBytes(Math.max(0, est.quota - est.usage))) : '';
    $('dataKeep').textContent = platform.shortLived ? S.keepSafari : persisted ? S.keepYes : S.keepNo;
    paintSpare();
    const jobs = await unfinished().catch(() => []), loose = ui.storage === 'off' ? [] : await store.orphans(new Set(engine.sources.keys())).catch(() => []);
    library = [...jobs.map(entry => ({entry, text: fill(S.libTake, when(entry.meta.at), fmtTime(seconds(entry)))})), ...loose.map(o => ({orphan: o, text: `${o.name || S.libUnnamed}${o.frames ? `・${fmtTime(o.frames / RATE)}` : ''}`}))];
    $('libList').innerHTML = library.map((x, i) => `<li><span>${esc(x.text)}</span><span class="lib-acts">${x.entry ? `<button type="button" class="mini-btn" data-lib="place" data-i="${i}">${esc(S.recoverYes)}</button>` : ''}<button type="button" class="mini-btn" data-lib="wav" data-i="${i}">${esc(S.libWav)}</button>${x.entry || canSave() ? `<button type="button" class="mini-btn danger" data-lib="del" data-i="${i}">${esc(S.libDel)}</button>` : ''}</span></li>`).join('') || `<li class="lib-none">${esc(S.libNone)}</li>`;
  }
  $('libList').onclick = async e => {
    const b = e.target.closest('[data-lib]'), x = b && library[Number(b.dataset.i)];
    if (!x) return;
    b.disabled = true;
    try {
      if (b.dataset.lib === 'place') { if (await recover(x.entry)) $('dataDlg').close(); }
      else if (b.dataset.lib === 'wav') {
        const ch = x.entry ? [(await TakeJournal.read(store.kv, x.entry)).data] : await store.readOrphan(x.orphan);
        if (ch?.[0]?.length) { platform.files.save(`${safeName(x.text)}.wav`, wav24(ch, RATE).bytes); } else toast(S.libUnreadable, 7000);
      } else if (await ask({title: S.libDelTitle, body: x.text, yes: S.libDel})) {
        if (x.entry) await TakeJournal.remove(store.kv, x.entry.id); else await store.dropOrphan(x.orphan.id);
      }
    } catch { toast(S.storageWrite, 7000); }
    await paintData();
  };
  $('saveChip').onclick = () => { paintData(); $('dataDlg').showModal(); };
  $('dataClose').onclick = () => $('dataDlg').close();
  $('btnBackup').onclick = backup;
  $('btnOpen').onclick = async () => { const [f] = await platform.files.pick({accept: '.mujiu'}); if (await openBackup(f)) $('dataDlg').close(); };
  $('btnNew').onclick = async () => {
    if (locked()) return;
    if (hasSound() && !await ask({title: S.newTitle, body: S.newBody, yes: S.newYes, extra: {text: S.backupFirst, run: backup}})) return;
    if (ui.playing) stop();
    replaceProject('new', blank()); afterReplace(); await save(); $('dataDlg').close();
  };
  $('btnWipe').onclick = async () => {
    if (locked() || !await ask({title: S.wipeTitle, body: S.wipeBody, yes: S.wipeYes, extra: hasSound() ? {text: S.backupFirst, run: backup} : null})) return;
    clearTimeout(saveTimer); ui.wiping = true;
    try { await store.clear(); platform.forget(); platform.reload(); } catch { ui.wiping = false; toast(S.storageWrite, 7000); }
  };

  // ===== 說明模式 =====
  const help = phone ? null : createHelp({
    onMode: on => document.querySelectorAll('.help-btn').forEach(b => b.setAttribute('aria-pressed', on)),
    find: el => {
      const [key, id] = el.dataset.help.split(':'), H = HELP[lang];
      if (key === 'tool') return {title: L.tools[id].fn, sub: L.tools[id].nick, desc: `${L.tools[id].role}${el.matches('.tool-sticker') ? ` ${H.move}` : ''}`, key: el.matches('.tool-sticker') ? 'Alt ← →' : ''};
      if (key === 'scene') return {title: L.scenes[id][0], desc: L.scenes[id][1]};
      if (key === 'say') return {title: el.querySelector('[data-t]')?.textContent || el.textContent, desc: S[id]};
      const [desc, k, title] = H[key] ?? [];
      return {title: title || el.getAttribute('aria-label') || el.textContent.trim(), desc, key: key === 'help' && !help.on ? '?' : k};
    }
  });
  if (help) document.querySelectorAll('.help-btn').forEach(b => { b.onclick = () => help.set(!help.on); });

  // ===== 每一格畫面 =====
  function frameLoop() {
    if (ui.playing) {
      paintPlayhead();
      const wrap = $('lanesWrap'), x = px(ui.pos);
      if (x > wrap.scrollLeft + wrap.clientWidth - 40 || x < wrap.scrollLeft) wrap.scrollLeft = x - 80;
      rack.tick(live());
      if (ui.rec && !ui.rec.counting) {
        const lane = document.querySelector(`.lane[data-track="${ui.rec.track}"]`);
        let box = lane?.querySelector('.rec-live');
        if (lane && !box) { box = document.createElement('div'); box.className = 'rec-live'; lane.append(box); }
        if (box) { box.style.left = `${px(ui.rec.from)}px`; box.style.width = `${Math.max(0, px(ui.pos - ui.rec.from))}px`; }
      }
    }
    syncLoop();
    requestAnimationFrame(frameLoop);
  }

  if (phone) mob = createMobile({platform, engine, ui, art, sourcePeaks, logo: document.querySelector('.brand img').src, project: P, doc: () => doc, get S() { return S; }, get L() { return L; }, get lang() { return lang; }, get audioOn() { return audioOn; },
    vocals, trackName, busyText, saveText, alerts, fxDown, interrupt, locked, change, applyPreset, autoHost, autoKeyOf, autoOptions: t => autoOptions(t, autoKeyOf(t), autoNames(t)), autoValue: t => formatAuto(autoKeyOf(t), E.autoOf(t, autoKeyOf(t)).q, valueNow(t, autoKeyOf(t))), valueNow, addAuto, clearAuto, openReverb, setSend, sendAt, sendPos, sendText, importFiles, ensureAudio, sendParams, sync, play, stop, seek, record, releaseMic, stopRecording, paintRack, rackTick, rackStatus, endListen: () => { if (fx.monitor) fx.setMonitor(null); }, fitInput, loudness, matchGain, setMetro: () => $('btnMetro').click(), liveFx: () => fx.update(), split: id => { const c = findClip(P(), id)?.clip, at = Math.round(ui.pos); if (!c || at <= c.at || at >= c.at + c.length) return false; change('split', q => { E.splitClip(q, id, at); }); return true; }, renderWav, renderStems, stemList: at => [...stemTracks(P()).filter(x => !x.skip).map(x => ({id: x.track.id, name: trackName(x.track), bytes: stemBytes(P(), at, x.track.id)})), ...(at === 'post-fader' && reverbUsed(P()) ? [{id: REVERB, name: S.reverbFile, bytes: stemBytes(P(), at, REVERB)}] : [])], getTap: () => tap, fmtBytes, tapPick, setTap: v => { tap = v; }, exportError, afterHistory, open: id => $(id).click()});
  applyLang();
  paintAll();
  layout?.load(sizes);
  // 連續兩次打開都沒算完：先不算，讓人有機會下載備份。
  if (loaded.project && canSave()) {
    const tries = (Number(await store.kv.get('boot').catch(() => 0)) || 0) + 1;
    ui.booting = true; ui.bootTry = tries;
    await store.kv.put('boot', tries).catch(() => {});
    if (tries > 2) { ui.held = true; await ask({title: S.heldTitle, body: S.heldBody, yes: S.heldYes, no: S.heldYes, extra: {text: S.backupBtn, run: backup}}); ui.held = false; }
  }
  sync();
  if (notice) toast(notice, 6000);
  else if (mineOnly === null) toast(S.noLock, 9000);
  if (ui.storage !== 'off') askRecover().catch(e => console.error(e));
  if (mob) mob.start(); else requestAnimationFrame(frameLoop);
  // 自動測試用。
  return {doc, engine, ui, store, fetchAudio: id => sink.fetch(id), get project() { return P(); }, addTool: (tid, id) => change('tool', p => E.addTool(p, tid, id)), play, stop, record, stopRecording, interrupt, useTake, hearTake, toggleTakes, importFiles, split, sync, save, sendParams, ensureAudio, backup, openBackup, unfinished, recover, platform, mob, get lang() { return lang; }};
}
