// SPDX-License-Identifier: AGPL-3.0-only
// 手機版畫面。改自上游 ScissorSound 的手機版（f0c4f14，蘇白，AGPL-3.0-only），換成沐玖的樣式與文字，拿掉示範歌曲。
// 引擎、草稿、錄音、匯出都和桌機版同一份（app.mjs 傳進來的 host），這裡只負責直式的畫面與手指操作。
import {fill} from './strings.mjs';
import {MOBILE} from './mobile-strings.mjs';
import {icon} from './help.mjs';
import {track, projectFrames, MAX_VOCALS} from '../core/project.mjs';
import * as E from '../core/edit.mjs';
import {activeSlots, trackKey} from '../core/engine.mjs';
import {assemble, beatFrames, PEAK_HOP} from '../core/timeline.mjs';

const RATE = 48000, HEAVY = 300e6, NUDGE_MS = 20;
export const isPhone = () => matchMedia('(max-width: 720px)').matches || (matchMedia('(pointer: coarse)').matches && matchMedia('(max-width: 1100px)').matches);
// 別的 App 裡面的瀏覽器：X、Instagram、Facebook、LINE……，或 iOS 上沒有 Safari 字樣的內嵌網頁。
export const isInApp = ua => /Twitter|Instagram|FBAN|FBAV|FB_IAB|Threads|Barcelona|\bLine\/|KAKAOTALK|NAVER\(|MicroMessenger|TikTok|musical_ly|Bytedance|Snapchat|Discord|; wv\)/i.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua));
// 核心都是 SIMD 版的 WASM；太舊的手機（iOS 16.4 以前）跑不動，先說清楚。
const canRun = () => {
  try { return !!window.AudioWorkletNode && !!window.OfflineAudioContext && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; }
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const clock = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const db = v => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;

export function createMobile(h) {
  const {platform, engine, ui, art} = h;
  const root = document.getElementById('mapp'), inApp = isInApp(navigator.userAgent), able = canRun();
  let M = MOBILE[h.lang], before = false, more = null, exporting = null, asked = false, dirty = true, ready = null, wasRec = false;
  const q = s => root.querySelector(s), P = h.project, dry = new Map();
  document.documentElement.classList.add('m-on');
  root.hidden = false;

  // ===== 狀態 =====
  const filled = () => P().tracks.some(t => t.clips.length);
  const mixed = () => P().tracks.filter(t => t.clips.length && activeSlots(t).length);
  const target = () => { const v = h.vocals(); return v.find(t => t.id === ui.sel) ?? v[0]; }; // 錄音與一鍵調聲的對象：選到的人聲軌
  const total = () => Math.max(engine.exportFrames(P()), ui.rec ? Math.ceil((Math.max(ui.rec.from, ui.pos) + 5 * RATE) / (20 * RATE)) * 20 * RATE : 0, RATE);
  const name = t => h.trackName(t);

  // ===== 原音／調聲後：原音另外放一份進混音器，切換只是換推子，馬上聽得到，也不會動到匯出 =====
  function mixTracks(p) {
    return p.tracks.flatMap(({id, vol, pan, mute, solo}) => {
      const raw = before && dry.has(id);
      return [{id, vol, pan, mute: mute || raw, solo}, ...(dry.has(id) ? [{id: `${id}#dry`, vol, pan, mute: mute || !raw, solo}] : [])];
    });
  }
  function syncDry() {
    if (!h.audioOn) return;
    const p = P(), want = new Map((before ? mixed() : []).map(t => [t.id, t]));
    // 用不到就還回去：每份原音都是一整軌的記憶體。
    for (const id of [...dry.keys()]) if (!want.has(id)) { dry.delete(id); platform.audio.toMixer({type: 'remove', id: `${id}#dry`}); }
    for (const [id, t] of want) {
      const key = trackKey({...t, chain: []}, p);
      if (dry.get(id) === key) continue;
      const {channels, frames} = JSON.parse(key), src = Object.fromEntries(t.clips.map(c => [c.source, engine.sources.get(c.source)]));
      const data = assemble(t.clips, src, p.sources, frames, channels, RATE);
      platform.audio.toMixer({type: 'audio', id: `${id}#dry`, data}, [...new Set(data.map(x => x.buffer))]);
      dry.set(id, key);
    }
  }
  async function setBefore(on) {
    if (on && !await h.ensureAudio()) return;
    before = on;
    syncDry(); h.sendParams(); paintNow();
  }

  // ===== 播放 =====
  async function play() {
    if (!await h.ensureAudio()) return;
    syncDry();
    if (ui.pos >= engine.exportFrames(P()) - RATE / 20) ui.pos = 0;
    await h.play(ui.pos);
    h.sendParams();
  }

  // ===== 匯入 =====
  async function bring(id) {
    const files = await platform.files.pick();
    if (!files.length) return;
    if (ui.playing) h.stop();
    const to = id === 'backing' ? 'backing' : track(P(), id)?.id ?? h.vocals()[0].id;
    const old = track(P(), to).clips.at(-1)?.id;
    await h.importFiles(files.slice(0, 1), to, 0);
    const now = track(P(), to)?.clips.at(-1);
    if (!now || now.id === old) return; // 檔案打不開：原本的聲音留著
    ui.pos = 0;
    if (to !== 'backing') h.doc().quiet(p => { const t = track(p, to); t.clips = [t.clips.at(-1)]; t.nudge = 0; t.recorded = false; }); // 換檔案＝整軌換掉，復原一次就回來
    if (Object.values(P().sources).reduce((n, s) => n + s.frames * s.channels * 4, 0) > HEAVY) toast(M.long, 9000); // 音檔、混音器、預覽各要一份：先提醒，不擋
    paintNow();
  }

  // ===== 錄音 =====
  async function askRecord() {
    if (ui.arming) return;
    if (ui.rec) return h.stopRecording();
    if (platform.audio.micMissing()) return micFail('nosecure');
    if (ui.playing) h.stop();
    if (ui.pos >= projectFrames(P()) - RATE / 20) ui.pos = 0;
    if (asked) return record();
    sheet(`<h2>${esc(M.recTitle)}</h2><p>${esc(M.recHead)}</p><p class="m-soft">${esc(fill(M.recInto, name(target()), clock(ui.pos / RATE)))}</p>
      <label class="m-check"><input type="checkbox" id="mOpen"${ui.processing ? ' checked' : ''}><span>${esc(M.recOpen)}</span></label>
      <button type="button" class="m-btn red big" data-act="rec-go">${icon('rec')}<span>${esc(h.S.startRec)}</span></button>`);
  }
  async function record() {
    asked = true;
    const id = target().id;
    if (!track(P(), id).arm) h.change('arm', p => { for (const t of p.tracks) t.arm = t.id === id; });
    ui.sel = id; before = false; syncDry();
    platform.audio.keepAwake(true);
    await h.record();
    if (!ui.rec) platform.audio.keepAwake(false);
    paintNow();
  }
  // 麥克風開好、還沒開始錄：第一次先用瀏覽器回報的延遲當起點（常偏小，之後可用「對拍」微調）。
  // 只有用選好的那組裝置時才會叫到這裡。
  function micReady() {
    const g = platform.audio.guessMs();
    if (!P().latencyMs && g > 0) h.doc().quiet(p => { p.latencyMs = Math.min(300, g); });
  }
  // 不管怎麼停的（自己按、鎖螢幕、麥克風斷線）都會走到這裡；ok 表示錄音已經放進專案。
  function recEnded(ok, id, own) {
    platform.audio.keepAwake(false);
    if (ok) { h.doc().quiet(p => { track(p, id).nudge = 0; track(p, id).recorded = own; }); toast(M.took, 7000, true); }
    paint();
  }
  function micFail(code) {
    toast('');
    const away = inApp || code === 'nosecure';
    sheet(`<h2>${esc(M.micTitle)}</h2><p id="mMicTip">${esc(away ? M.micApp : code === 'denied' ? M.micDenied : M.micNone)}</p>
      ${away ? `<button type="button" class="m-btn primary big" data-act="copy">${esc(M.copy)}</button>` : ''}
      <button type="button" class="m-btn big" data-act="sheet-vocal">${icon('micAdd')}<span>${esc(M.vocal)}</span></button>`);
  }
  async function copyLink() {
    let ok = false;
    try { await navigator.clipboard.writeText(location.href); ok = true; } catch {
      const t = Object.assign(document.createElement('textarea'), {value: location.href}); q('dialog').append(t); t.select();
      try { ok = document.execCommand('copy'); } catch { /* 都不行就算了 */ } t.remove();
    }
    if (ok) { q('dialog').close(); toast(M.copied, 6000); }
  }

  // ===== 匯出 =====
  async function runExport() {
    if (exporting || ui.exporting) return;
    if (ui.playing) h.stop();
    const bar = (text, v, load = false) => { const e = q('#mExp'); if (e) { e.textContent = text; q('#mExpBar').classList.toggle('one', load && !v); q('#mExpBar').style.width = `${v * 100}%`; } };
    const job = exporting = {cancelled: false, onLoad: (text, v) => bar(text, v, true)};
    // close 事件會晚一步才來，所以也直接看紙條還開不開著：剛取消就完成時，不要又彈出來
    const gone = () => job.cancelled || !q('dialog').open;
    ready = null; platform.audio.keepAwake(true);
    sheet(`<h2>${esc(h.S.exportTitle)}</h2><p id="mExp" role="status">${esc(h.S.exportPreparing)}</p><div class="m-prog"><i id="mExpBar"></i></div>`, h.S.cancel);
    try {
      const w = await h.renderWav(job, v => bar(fill(h.S.exporting, Math.round(v * 100)), v));
      if (gone()) return;
      if (!w) return sheet(`<h2>${esc(h.S.exportTitle)}</h2><p>${esc(h.S.nothing)}</p>`);
      ready = {...w, share: platform.files.shareable(w.name, w.bytes)};
      sheet(`<h2>${esc(M.ready)}</h2><p class="m-meta">${esc(fill(M.readyMeta, clock(w.seconds), (w.bytes.length / 1e6).toFixed(1)))}</p>
        ${ready.share ? `<button type="button" class="m-btn primary big" data-act="share">${esc(M.share)}</button>` : ''}
        <button type="button" class="m-btn big${ready.share ? '' : ' primary'}" data-act="download">${icon('export')}<span>${esc(M.download)}</span></button>
        <p id="mSaved" role="status"></p>${inApp ? `<p class="m-soft">${esc(M.saveApp)}</p>` : ''}<p class="m-soft">${esc(w.note)}</p>`);
    } catch (e) { console.error(e); if (!gone()) sheet(`<h2>${esc(h.S.exportTitle)}</h2><p>${esc(h.exportError(e))}</p>`); }
    finally { exporting = null; platform.audio.keepAwake(false); paintNow(); }
  }

  // ===== 底部彈出的紙條與通知 =====
  function sheet(html, close = h.S.close) {
    const d = q('dialog');
    d.innerHTML = `<div class="m-sheet">${html}<button type="button" class="m-btn plain" data-act="sheet-close">${esc(close)}</button></div>`;
    if (!d.open) d.showModal();
  }
  let toastTimer = 0;
  function toast(msg, ms = 4200, undo = false) {
    const t = q('.m-toast');
    clearTimeout(toastTimer);
    t.hidden = !msg;
    t.innerHTML = msg ? `<span>${esc(msg)}</span>${undo ? `<button type="button" data-act="undo">${esc(h.S.undo)}</button>` : ''}` : '';
    if (msg) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ===== 畫面 =====
  root.innerHTML = `<header class="m-top"><img src="${h.logo}" alt="沐玖 mujiu" width="68" height="28"><input class="m-name" id="mName" spellcheck="false" maxlength="60">
      <button type="button" class="m-ico" id="mSave" data-act="data" aria-haspopup="dialog">${icon('saved')}</button>
      <button type="button" class="m-ico" id="mSet" data-act="settings" aria-haspopup="dialog">${icon('gear')}</button></header>
    <div class="m-warn" role="alert" hidden></div><main class="m-main"></main><footer class="m-dock"></footer><div class="m-toast" role="status" aria-live="polite" hidden></div><dialog class="m-dlg"></dialog>`;

  function start(S) {
    const way = (act, ic, text, cls = '') => `<button type="button" class="m-btn big ${cls}" data-act="${act}"${able ? '' : ' disabled'}>${icon(ic)}<span>${esc(text)}</span></button>`;
    return `<h1>${esc(M.head)}</h1>${way('rec', 'mic', M.record, 'red')}${way('backing', 'noteAdd', M.backing)}${way('vocal', 'micAdd', M.vocal)}
      ${able && platform.audio.micMissing() ? `<p class="m-note" id="mMicBar">${esc(M.micApp)}</p>` : ''}
      <p class="m-soft m-fine">${esc(M.local)} <button type="button" class="link-btn" data-act="privacy">${esc(S.privacyBtn)}</button></p>`;
  }
  function card(t, S) {
    const isV = t.kind === 'vocal', has = t.clips.length || ui.rec?.track === t.id, on = isV && t.id === target()?.id, n = esc(name(t)), open = more === t.id;
    const btn = (act, text) => `<button type="button" class="m-btn" data-act="${act}">${esc(text)}</button>`;
    return `<section class="m-track${on ? ' on' : ''}${t.mute ? ' off' : ''}" data-track="${t.id}" style="--t-color:${t.color}">
      <div class="m-tr-top"><button type="button" class="m-tr-name" data-act="pick"${isV ? ` aria-pressed="${on}"` : ' disabled'}><span class="m-tag">${icon(isV ? 'mic' : 'note')}</span><b>${n}</b><small></small></button>
        <button type="button" class="m-ico" data-act="more" aria-expanded="${open}" aria-label="${esc(`${M.more}：${name(t)}`)}">${icon('more')}</button></div>
      ${has ? `<div class="m-wave" data-act="seek"><canvas aria-hidden="true"></canvas><i class="m-live" hidden></i><i class="m-ph"></i></div>
      <div class="m-tr-bot"><button type="button" class="m-ico toggle" data-act="mute" aria-pressed="${t.mute}" aria-label="${esc(S.muteTip)}">${icon('mute')}</button>
        <button type="button" class="m-ico toggle" data-act="solo" aria-pressed="${t.solo}" aria-label="${esc(S.soloTip)}">${icon('solo')}</button>
        <input type="range" class="ss-range" data-act="vol" min="-36" max="6" step="0.5" value="${t.vol}" aria-label="${esc(fill(S.vol, name(t)))}"><output>${db(t.vol)}</output></div>`
      : `<div class="m-pair">${isV ? `<button type="button" class="m-btn" data-act="rec-here">${icon('rec')}<span>${esc(S.rec)}</span></button>` : ''}<button type="button" class="m-btn" data-act="load">${icon(isV ? 'micAdd' : 'noteAdd')}<span>${esc(isV ? M.vocal : M.backing)}</span></button></div>`}
      ${open ? `<div class="m-tr-more"><label class="m-pan"><span>${esc(M.pan)}</span><input type="range" class="ss-range" data-act="pan" min="-50" max="50" step="1" value="${Math.round(t.pan * 50)}" aria-label="${esc(fill(S.pan, name(t)))}"></label>
        ${isV && t.clips.length ? `<div class="m-nudge"><span>${esc(M.timing)}</span>${btn('early', M.earlier)}<output>${(t.nudge ?? 0) > 0 ? '+' : ''}${Number(t.nudge ?? 0)} ms</output>${btn('late', M.later)}</div>` : ''}
        <div class="m-pair">${has ? btn('load', M.replace) + btn('wipe', M.clear) : ''}${isV && h.vocals().length > 1 ? btn('remove', S.removeTrack) : ''}</div></div>` : ''}</section>`;
  }
  function mixPanel() {
    const vs = h.vocals().filter(t => t.clips.length), t = target(), sc = h.L.scenes;
    if (!vs.length) return `<section class="m-mix"><h2>${esc(M.mix)}</h2><p class="m-soft">${esc(M.mixNone)}</p></section>`;
    return `<section class="m-mix"><h2>${esc(M.mix)}</h2>
      ${vs.length > 1 ? `<div class="m-who" role="group" aria-label="${esc(M.mixWho)}">${vs.map(v => `<button type="button" data-act="who" data-id="${v.id}" aria-pressed="${v.id === t.id}">${esc(name(v))}</button>`).join('')}</div>` : ''}
      <div class="m-chips" role="group" aria-label="${esc(M.mix)}">${Object.keys(sc).map(id => `<button type="button" data-act="preset" data-id="${id}" aria-pressed="${t.preset === id}"${t.clips.length ? '' : ' disabled'}>${esc(sc[id][0])}</button>`).join('')}</div>
      ${sc[t.preset] ? `<p class="m-soft">${esc(sc[t.preset][1])}</p>` : ''}
      ${t.chain.length ? `<div class="m-chain" role="group" aria-label="${esc(M.chain)}">${t.chain.map(s => `<button type="button" data-act="tool" data-id="${s.id}" aria-pressed="${s.on && !t.bypassAll}"><img src="${art[s.id]}" alt=""><span>${esc(h.L.tools[s.id].fn)}</span></button>`).join('')}</div>` : ''}</section>`;
  }
  function work(S) {
    const p = P(), full = h.vocals().length >= MAX_VOCALS, busy = ui.rec || ui.arming;
    return `${p.tracks.map(t => card(t, S)).join('')}
      <div class="m-pair"><button type="button" class="m-btn" data-act="add"${full || busy ? ' disabled' : ''}>${icon('micAdd')}<span>${esc(full ? S.addVocalFull : S.addVocal)}</span></button>
        <button type="button" class="m-btn slim" data-act="undo" aria-label="${esc(S.undo)}"${h.doc().canUndo && !busy ? '' : ' disabled'}>${icon('undo')}</button></div>
      ${mixPanel()}
      <button type="button" class="m-btn primary big" data-act="export"${filled() && !busy && !exporting ? '' : ' disabled'}>${icon('export')}<span>${esc(S.export)}</span></button>`;
  }
  function dock(S) {
    if (ui.rec) return `<div class="m-recbar"><b class="m-count" role="timer"></b><span class="m-level" aria-hidden="true"><i></i></span><button type="button" class="m-btn red big" data-act="rec">${icon('stop')}<span>${esc(M.recStop)}</span></button></div>`;
    return `${mixed().length ? `<div class="m-ab" role="group" aria-label="${esc(M.ab)}"><button type="button" data-act="before" aria-pressed="${before}">${esc(M.before)}</button><button type="button" data-act="after" aria-pressed="${!before}">${esc(M.after)}</button></div>` : ''}
      <div class="m-trans"><button type="button" class="m-play" data-act="play" aria-label="${esc(ui.playing ? S.pause : S.play)}">${icon(ui.playing ? 'pause' : 'play')}</button>
        <b class="m-cur"></b><input type="range" class="ss-range" data-act="seekbar" min="0" max="1000" step="1" value="0" aria-label="${esc(M.seek)}"><span class="m-tot"></span>
        <button type="button" class="m-recbtn" data-act="rec" aria-label="${esc(ui.arming ? S.recArming : S.rec)}"${ui.arming ? ' disabled' : ''}>${icon('rec')}</button></div>`;
  }
  const paint = () => { dirty = true; }; // 一格畫面最多重畫一次
  let hold = false; // 手指正在拉推桿：先不重畫，免得拉到一半被換掉
  const letGo = new Map(), press = new Set(); // 按著的每一根手指； 手指正按著：按到一半換掉按鈕，那一下就沒反應
  root.addEventListener('pointerdown', e => { clearTimeout(letGo.get(e.pointerId)); letGo.delete(e.pointerId); press.add(e.pointerId); }, true);
  root.addEventListener('click', e => { if (e.pointerId >= 0) press.delete(e.pointerId); else press.clear(); }, true);
  const cache = new Map();
  function swap(sel, html) {
    if (cache.get(sel) === html) return false;
    const el = q(sel), keep = [...el.querySelectorAll('.m-chips,.m-chain,.m-who')].map(x => [x.className, x.scrollLeft]), act = document.activeElement?.closest?.('[data-act]'), id = act && el.contains(act) ? [act.dataset.act, act.dataset.id, act.closest('[data-track]')?.dataset.track] : null;
    cache.set(sel, html); el.innerHTML = html;
    for (const [c, x] of keep) { const n = el.getElementsByClassName(c)[0]; if (n) n.scrollLeft = x; }
    if (id) [...el.querySelectorAll(`[data-act="${id[0]}"]`)].find(x => x.dataset.id === id[1] && x.closest('[data-track]')?.dataset.track === id[2])?.focus({preventScroll: true});
    el.querySelectorAll('input[type=range]').forEach(range);
    return true;
  }
  const range = i => { i.style.setProperty('--attr-min', i.min); i.style.setProperty('--attr-max', i.max); i.style.setProperty('--control-value', i.value); };
  function paintNow() {
    if (hold || press.size) { dirty = true; return; } // 放開後下一格會補畫
    dirty = false;
    const S = h.S, home = !filled() && !ui.rec && h.vocals().length === 1 && !h.vocals().some(t => t.chain.length);
    syncDry(); h.sendParams();
    root.classList.toggle('home', home); root.classList.toggle('rec', !!ui.rec);
    if (swap('.m-main', home ? start(S) : work(S))) waves();
    swap('.m-dock', home ? '' : dock(S));
    // 處理進度一直在變：只改這幾個字，不重畫卡片，不然手指按到一半按鈕會被換掉。
    for (const el of root.querySelectorAll('.m-track')) { const t = track(P(), el.dataset.track), st = ui.busy[el.dataset.track]; el.querySelector('small').textContent = st?.busy && t?.clips.length ? h.busyText(st) : ''; }
    if (document.activeElement !== q('#mName')) q('#mName').value = P().name || S.untitled;
    q('#mSave').setAttribute('aria-label', `${S.dataBtn}：${h.saveText().text}`); Object.assign(q('#mSave').dataset, h.saveText().data);
    const msgs = [...(able ? [] : [M.old]), ...h.alerts()], warn = q('.m-warn');
    warn.hidden = !msgs.length;
    if (warn.dataset.msg !== msgs.join('\n')) { warn.dataset.msg = msgs.join('\n'); warn.replaceChildren(...msgs.map(m => Object.assign(document.createElement('p'), {textContent: m}))); if (h.fxDown().length) warn.insertAdjacentHTML('beforeend', `<button type="button" class="m-btn" data-act="fx-retry">${esc(S.fxRetry)}</button>`); }
    tick();
  }
  // 波形：解析度壓在 1.5 倍以內，一張畫布約 100 KB，iOS 不會因為畫布吃光記憶體。
  function draw(cv, color, value) {
    const w = cv.clientWidth, hh = cv.clientHeight, dpr = Math.min(1.5, devicePixelRatio || 1);
    if (!w || !hh) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d');
    g.scale(dpr, dpr); g.fillStyle = color;
    for (let x = 0; x < w; x += 3) { const v = Math.max(.02, Math.min(1, value(x / w, 3 / w))) * hh * .92; g.fillRect(x, (hh - v) / 2, 2, v); }
  }
  const loud = (pk, a, b) => { let m = 0; for (let k = Math.max(0, Math.floor(a / PEAK_HOP)); k <= b / PEAK_HOP && k < pk.hi.length; ++k) m = Math.max(m, pk.hi[k], -pk.lo[k]); return m; };
  let drawn = 0;
  function waves() {
    const all = drawn = total();
    for (const el of root.querySelectorAll('.m-wave')) {
      const t = track(P(), el.closest('[data-track]').dataset.track);
      if (t) draw(el.querySelector('canvas'), t.wave, (x, w) => { let m = 0; for (const c of t.clips) { const a = x * all - c.at, pk = h.sourcePeaks.get(c.source); if (pk && a + w * all > 0 && a < c.length) m = Math.max(m, loud(pk, c.offset + Math.max(0, a), c.offset + Math.min(c.length, a + w * all))); } return m * 1.6; });
    }
  }
  function tick() {
    const all = total(), at = Math.max(0, Math.min(1, ui.pos / all));
    if (ui.rec) {
      const r = ui.rec, left = r.from - ui.pos, c = q('.m-count');
      if (c) c.textContent = left > 0 ? String(Math.max(1, Math.ceil(left / beatFrames(P().bpm, RATE)))) : clock((ui.pos - r.from) / RATE);
      q('.m-recbar')?.classList.toggle('counting', left > 0);
      const lv = q('.m-level i'); if (lv) { lv.style.width = `${Math.max(0, Math.min(100, (20 * Math.log10(Math.max(r.level, 1e-4)) + 60) / .6))}%`; lv.classList.toggle('hot', r.level >= .99); }
      const live = q(`[data-track="${r.track}"] .m-live`);
      if (live) { live.hidden = left > 0; live.style.left = `${r.from / all * 100}%`; live.style.width = `${Math.max(0, ui.pos - r.from) / all * 100}%`; }
      if (all !== drawn) waves();
    } else {
      const c = q('.m-cur'); if (c && !hold) { c.textContent = clock(ui.pos / RATE); q('.m-tot').textContent = clock(all / RATE); }
      const s = q('[data-act="seekbar"]'); if (s && !hold) { s.value = Math.round(at * 1000); range(s); }
    }
    for (const el of root.querySelectorAll('.m-ph')) el.style.left = `${at * 100}%`;
  }
  function frame() {
    if (!!ui.rec !== wasRec) { wasRec = !!ui.rec; dirty = true; }
    if (dirty) paintNow(); else if (ui.playing) tick();
    requestAnimationFrame(frame);
  }

  // ===== 手指 =====
  const edit = (label, fn) => { if (!h.locked()) { h.change(label, fn); paintNow(); return true; } return false; };
  const acts = {
    backing: () => bring('backing'), vocal: () => bring(target().id), rec: askRecord, export: runExport, data: () => h.open('saveChip'), settings: () => h.open('btnSettings'), privacy: () => h.open('btnPrivacy'),
    play: () => ui.playing ? h.stop() : play(), before: () => setBefore(true), after: () => setBefore(false),
    undo: () => { toast(''); if (h.locked() || !h.doc().undo()) return; if (ui.playing) h.stop(); h.afterHistory(); },
    add: () => { let id; edit('track', p => { const t = E.addVocal(p); if (!t) return false; id = t.id; }); if (id) ui.sel = id; paintNow(); q(`[data-track="${id}"]`)?.scrollIntoView({block: 'center'}); },
    pick: (b, id) => { ui.sel = id; paintNow(); }, who: b => { ui.sel = b.dataset.id; paintNow(); },
    more: (b, id) => { more = more === id ? null : id; paintNow(); },
    mute: (b, id) => { h.change('mute', p => { track(p, id).mute = !track(p, id).mute; }); paintNow(); },
    solo: (b, id) => { h.change('solo', p => { track(p, id).solo = !track(p, id).solo; }); paintNow(); },
    'rec-here': (b, id) => { ui.sel = id; askRecord(); }, load: (b, id) => { if (!h.locked()) bring(id); },
    wipe: (b, id) => { if (edit('clear', p => { const t = track(p, id); t.clips = []; t.nudge = 0; t.recorded = false; })) { more = null; paintNow(); toast(M.removed, 7000, true); } },
    remove: (b, id) => { if (edit('track', p => E.removeTrack(p, id))) { more = null; ui.sel = h.vocals()[0].id; paintNow(); toast(M.removed, 7000, true); } },
    early: (b, id) => nudge(id, -NUDGE_MS), late: (b, id) => nudge(id, NUDGE_MS),
    preset: b => { const id = target().id; before = false; h.change('preset', p => E.applyPreset(p, id, b.dataset.id)); h.sync(); paintNow(); },
    tool: b => { const id = target().id; h.change('tool', p => { track(p, id).bypassAll = false; E.toggleTool(p, id, b.dataset.id); }); paintNow(); },
    'fx-retry': () => h.sync(),
    'rec-go': () => { ui.processing = q('#mOpen').checked; q('dialog').close(); record(); },
    'sheet-close': () => q('dialog').close(), 'sheet-vocal': () => { q('dialog').close(); bring(target().id); }, copy: copyLink,
    download: () => { platform.files.save(ready.name, ready.bytes); q('#mSaved').textContent = M.saved; },
    share: async () => { try { await ready.share(); } catch (e) { if (e?.name !== 'AbortError') q('#mSaved').textContent = M.shareFail; } }
  };
  // 錄過的軌挪了多少，下一次錄音也照這個補，不用每次重調。
  function nudge(id, ms) {
    if (h.locked()) return;
    h.change('nudge', p => { const t = track(p, id); E.nudgeTrack(p, id, ms / 1000 * RATE); t.nudge = (t.nudge ?? 0) + ms; if (t.recorded) p.latencyMs = Math.max(0, Math.min(400, p.latencyMs - ms)); }, `nudge:${id}`);
    paintNow();
  }
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (e.target === q('dialog')) return e.target.close();
    if (!b || b.disabled || b.tagName === 'INPUT') return;
    const id = b.closest('[data-track]')?.dataset.track, act = b.dataset.act;
    if (act === 'seek') { if (ui.rec) return; const r = b.getBoundingClientRect(); h.seek((e.clientX - r.left) / r.width * total()); return paintNow(); }
    acts[act]?.(b, id);
  });
  root.addEventListener('input', e => {
    const i = e.target, act = i.dataset.act, id = i.closest('[data-track]')?.dataset.track;
    if (i.type !== 'range') return;
    hold = true; range(i);
    if (act === 'vol') { h.change('vol', p => { track(p, id).vol = Number(i.value); }, `vol:${id}`); i.parentElement.querySelector('output').textContent = db(Number(i.value)); h.sendParams(); }
    else if (act === 'pan') { h.change('pan', p => { track(p, id).pan = Number(i.value) / 50; }, `pan:${id}`); h.sendParams(); }
    else if (act === 'seekbar') q('.m-cur').textContent = clock(i.value / 1000 * total() / RATE);
  });
  root.addEventListener('change', e => {
    hold = false;
    if (e.target.id === 'mName') h.change('name', p => { p.name = e.target.value.trim(); });
    if (e.target.dataset.act === 'seekbar') h.seek(e.target.value / 1000 * total());
    dirty = true;
  });
  // 拉回原位放開時不會有 change，靠手指離開來解除。
  for (const ev of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) document.addEventListener(ev, e => {
    setTimeout(() => { if (hold) { hold = false; dirty = true; } }, 60);
    if (e.pointerId !== undefined) { clearTimeout(letGo.get(e.pointerId)); letGo.set(e.pointerId, setTimeout(() => { press.delete(e.pointerId); letGo.delete(e.pointerId); }, 400)); } // click 在放開之後才來，手機忙的時候會慢一點；click 一到就解除
  });
  // 紙條怎麼關的都算取消匯出。sheet() 換內容時不會關，所以不會誤判。
  q('dialog').addEventListener('close', () => { if (exporting) exporting.cancelled = true; });
  // 切到別的 App 或鎖螢幕：iOS 會停掉聲卡和麥克風，先把錄到的收好，不要留下壞掉的狀態。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { press.clear(); letGo.forEach(clearTimeout); letGo.clear(); h.interrupt(); if (!ui.rec && ui.playing) h.stop(); }
    else if (exporting && h.audioOn) platform.audio.start().catch(() => {});
  });
  let width = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; waves(); } });

  return {
    paint, tick, toast, mixTracks, micFail, micReady, recEnded, dry,
    get M() { return M; }, get before() { return before; },
    speak() {
      M = MOBILE[h.lang];
      q('#mSet').setAttribute('aria-label', h.S.settings); q('#mName').setAttribute('aria-label', h.S.songName);
      if (!exporting && q('dialog').open) q('dialog').close();
      toast(''); paintNow();
    },
    start() { requestAnimationFrame(frame); }
  };
}
