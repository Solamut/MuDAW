// SPDX-License-Identifier: AGPL-3.0-only
// 手機版畫面。改自上游 ScissorSound 的手機版（f0c4f14，蘇白，AGPL-3.0-only），換成沐玖的樣式與文字。
// 引擎、草稿、錄音、匯出、效果器面板和桌機版同一份（h）。
// 版面參考 BandLab 手機版的操作方式：播放線固定在中間、內容捲動，底部一排走帶，效果器全螢幕編輯。
import {fill} from './strings.mjs';
import {MOBILE} from './mobile-strings.mjs';
import {icon} from './help.mjs';
import {track, projectFrames, MAX_VOCALS, heard, findClip, GAIN_MIN, GAIN_MAX} from '../core/project.mjs';
import * as E from '../core/edit.mjs';
import {keyOf} from '../core/tools.mjs';
import {MIX, mixOf} from '../core/automation.mjs';
import {fxName} from './fx-layout.mjs';
import {activeSlots, trackKey} from '../core/engine.mjs';
import {assemble, coverage, beatFrames, PEAK_HOP} from '../core/timeline.mjs';

const RATE = 48000, HEAVY = 300e6, ZIP_MAX = 400e6, NUDGE_MS = 20, HEAD = 104; // HEAD：時間軸左邊名字那欄的寬度
export const isPhone = () => matchMedia('(max-width: 720px)').matches || (matchMedia('(pointer: coarse)').matches && matchMedia('(max-width: 1100px)').matches);
// App 內建的瀏覽器：X、Instagram、LINE……，或 iOS 上沒有 Safari 字樣的內嵌網頁。
export const isInApp = ua => /Twitter|Instagram|FBAN|FBAV|FB_IAB|Threads|Barcelona|\bLine\/|KAKAOTALK|NAVER\(|MicroMessenger|TikTok|musical_ly|Bytedance|Snapchat|Discord|; wv\)/i.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua));
// 核心都是 SIMD 版，iOS 16.4 以前跑不動。
const canRun = () => {
  try { return !!window.AudioWorkletNode && !!window.OfflineAudioContext && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; }
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const clock = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const db = v => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;

export function createMobile(h) {
  const {platform, engine, ui, art} = h;
  const root = document.getElementById('mapp'), inApp = isInApp(navigator.userAgent), able = canRun();
  let M = MOBILE[h.lang], before = false, more = null, view = 'work', clip = null, exporting = null, asked = false, dirty = true, ready = null, wasRec = false;
  const q = s => root.querySelector(s), P = h.project, dryLoud = new Map(), dry = new Map();
  document.documentElement.classList.add('m-on');
  root.hidden = false;

  // ===== 狀態 =====
  const filled = () => P().tracks.some(t => t.clips.length);
  const mixed = () => P().tracks.filter(t => t.clips.length && activeSlots(t).length);
  const shown = () => P().tracks.find(t => t.id === ui.sel) ?? target(); // 時間軸上選到的，可能是伴奏
  const target = () => { const v = h.vocals(); return v.find(t => t.id === ui.sel) ?? v[0]; }; // 選到的人聲軌
  const total = () => Math.max(engine.exportFrames(P()), ui.rec ? Math.ceil((Math.max(ui.rec.from, ui.pos) + 5 * RATE) / (20 * RATE)) * 20 * RATE : 0, RATE);
  const name = t => h.trackName(t);

  // ===== 原音／調聲後：原音另外放一份進混音器，切換只是換推子，不影響匯出 =====
  function mixTracks(p) {
    return p.tracks.flatMap(t => {
      const {id, mute, solo} = t, raw = before && dry.has(id);
      return [{id, ...mixOf(t), mute: mute || raw, solo, gates: engine.gates(t, p)}, ...(dry.has(id) ? [{id: `${id}#dry`, ...mixOf(t), trim: 20 * Math.log10(h.matchGain(id, dryLoud.get(id))), mute: mute || !raw, solo}] : [])];
    });
  }
  function syncDry() {
    if (!h.audioOn) return;
    const p = P(), want = new Map((before ? mixed() : []).map(t => [t.id, t]));
    // 每份原音都是一整軌的記憶體，用不到就還回去。
    for (const id of [...dry.keys()]) if (!want.has(id)) { dry.delete(id); platform.audio.toMixer({type: 'remove', id: `${id}#dry`}); }
    for (const [id, t] of want) {
      const key = trackKey({...t, chain: []}, p);
      if (dry.get(id) === key) continue;
      const {channels, frames} = JSON.parse(key), clips = heard(t, p).clips, src = Object.fromEntries(clips.map(c => [c.source, engine.sources.get(c.source)]));
      const data = assemble(clips, src, p.sources, frames, channels, RATE);
      dryLoud.set(id, h.loudness(data)); // 對照時和處理後一樣大聲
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
    if (to !== 'backing') h.doc().quiet(p => { const t = track(p, to); t.clips = [t.clips.at(-1)]; delete t.takes; t.nudge = 0; t.recorded = false; h.fitInput(p, to); }); // 換檔案＝整軌換掉
    if (Object.values(P().sources).reduce((n, s) => n + s.frames * s.channels * 4, 0) > HEAVY) toast(M.long, 9000); // 太大時先提醒，不擋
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
    // 現在就問：等按了「開始」再問，iOS 可能不會跳出來。沒有錄就關掉。
    platform.audio.askFirst({processing: ui.processing}).catch(e => { if (e.code !== 'cancelled' && !ui.arming && q('dialog').querySelector('#mOpen')) micFail(e.code, e.why); });
    sheet(`<h2>${esc(M.recTitle)}</h2><p>${esc(M.recHead)}</p><p class="m-soft">${esc(fill(M.recInto, name(target()), clock(ui.pos / RATE)))}</p>
      <label class="m-check"><input type="checkbox" id="mOpen"${ui.processing ? ' checked' : ''}><span>${esc(M.recOpen)}</span></label>
      <button type="button" class="m-btn red big" data-act="rec-go">${icon('rec')}<span>${esc(h.S.startRec)}</span></button>`);
    const drop = () => { if (!ui.arming && !ui.rec) platform.audio.closeMic(); }, hide = () => { if (document.hidden) drop(); };
    document.addEventListener('visibilitychange', hide);
    q('dialog').addEventListener('close', () => { document.removeEventListener('visibilitychange', hide); drop(); }, {once: true});
  }
  async function record(again = false) {
    asked = true;
    const id = target().id;
    if (!track(P(), id).arm) h.change('arm', p => { for (const t of p.tracks) t.arm = t.id === id; });
    ui.sel = id; before = false; syncDry();
    platform.audio.keepAwake(true);
    await h.record({again});
    if (!ui.rec) platform.audio.keepAwake(false);
    paintNow();
  }
  // 第一次先用瀏覽器回報的延遲當起點，之後可用「對拍」微調。
  // 用選好的那組裝置時才會叫到這裡。
  function micReady() {
    const g = platform.audio.guessMs();
    if (!P().latencyMs && g > 0) h.doc().quiet(p => { p.latencyMs = Math.min(300, g); });
  }
  // 不管怎麼停的都會走到這裡；ok：錄音已經放進專案。
  function recEnded(ok, id, own) {
    platform.audio.keepAwake(false);
    if (ok) { h.doc().quiet(p => { track(p, id).nudge = 0; track(p, id).recorded = own; }); toast(M.took, 7000, true); }
    paint();
  }
  function micSlow(on) {
    const d = q('dialog');
    if (!on) { if (d.querySelector('#mMicSlow')) { d.innerHTML = ''; d.close(); } return; }
    sheet(`<h2>${esc(M.micStill)}</h2><p id="mMicSlow">${esc(h.S.micSlow)}</p>`, M.micStop);
    d.addEventListener('close', () => { if (ui.arming && d.querySelector('#mMicSlow')) h.releaseMic(' '); }, {once: true});
  }
  // 擋掉過一次，瀏覽器多半不會再跳出詢問：教人去哪裡打開。
  function micFail(code, why = '') {
    toast('');
    const away = inApp || code === 'nosecure', ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    const steps = code !== 'denied' || away ? [] : !ios ? M.micAndroid : navigator.brave || /CriOS|FxiOS|EdgiOS|Brave/.test(navigator.userAgent) ? M.micIosApp : M.micSafari;
    sheet(`<h2>${esc(M.micTitle)}</h2><p id="mMicTip">${esc(away ? M.micApp : code === 'denied' ? M.micDenied : M.micNone)}</p>${steps.length ? `<ol class="m-steps">${steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
      ${away ? '' : `<button type="button" class="m-btn primary big" data-act="rec-again">${icon('mic')}<span>${esc(M.micAgain)}</span></button>`}
      ${away ? `<button type="button" class="m-btn primary big" data-act="copy">${esc(M.copy)}</button>` : ''}
      <button type="button" class="m-btn big" data-act="sheet-vocal">${icon('micAdd')}<span>${esc(M.vocal)}</span></button>${why && code !== 'denied' ? `<p class="m-soft">${esc(why)}</p>` : ''}`);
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
  function askStems() {
    if (exporting || ui.exporting) return;
    sheet(`<h2>${esc(M.stems)}</h2><fieldset class="taps"><legend class="sr-only">${esc(h.S.expTap)}</legend>${h.tapPick('mTap')}</fieldset><label class="m-one"><span>${esc(M.stemsWhich)}</span><select id="mOne" class="set-pick"></select></label><p class="m-soft" id="mBig" role="status"></p><button type="button" class="m-btn primary big" data-act="stems-go">${icon('export')}<span>${esc(M.stemsGo)}</span></button>`);
    paintOne();
  }
  // 整包太大時手機可能存不下，改成一軌一軌匯出。
  function paintOne() {
    const list = h.stemList(q('[name=mTap]:checked').value), all = list.reduce((n, t) => n + t.bytes, 0), big = all > ZIP_MAX && list.length > 1, was = list.some(t => t.id === q('#mOne').value) ? q('#mOne').value : '';
    q('#mOne').innerHTML = `<option value=""${big ? ' disabled' : ''}>${esc(`${M.stemsAll}（${h.fmtBytes(all)}）`)}</option>${list.map(t => `<option value="${esc(t.id)}">${esc(`${t.name}（${h.fmtBytes(t.bytes)}）`)}</option>`).join('')}`;
    q('#mOne').value = was || !big ? was : list[0].id;
    q('#mBig').textContent = big ? M.stemsBig : '';
  }
  async function runExport(at = null, only = null) {
    if (exporting || ui.exporting) return;
    if (ui.playing) h.stop();
    const bar = (text, v, load = false) => { const e = q('#mExp'); if (e) { e.textContent = text; q('#mExpBar').classList.toggle('one', load && !v); q('#mExpBar').style.width = `${v * 100}%`; } };
    const job = exporting = {cancelled: false, onLoad: (text, v) => bar(text, v, true)};
    // close 事件晚一步才來，所以也看視窗還開不開著，剛取消就完成時才不會又彈出來
    const gone = () => job.cancelled || !q('dialog').open;
    ready = null; platform.audio.keepAwake(true);
    const title = at ? M.stems : h.S.exportTitle;
    sheet(`<h2>${esc(title)}</h2><p id="mExp" role="status">${esc(h.S.exportPreparing)}</p><div class="m-prog"><i id="mExpBar"></i></div>`, h.S.cancel);
    try {
      const w = at ? await h.renderStems(job, at, v => bar(fill(h.S.stemMaking, Math.round(v * 100)), v), only) : await h.renderWav(job, v => bar(fill(h.S.exporting, Math.round(v * 100)), v));
      if (gone()) return;
      if (!w || w.count === 0) return sheet(`<h2>${esc(title)}</h2><p>${esc(w ? h.S.stemNone : h.S.nothing)}</p>`);
      ready = {...w, share: platform.files.shareable(w.name, w.bytes, w.type)};
      sheet(`<h2>${esc(M.ready)}</h2><p class="m-meta">${esc(at && !only ? fill(M.stemsMeta, w.count, (w.size / 1e6).toFixed(1)) : fill(only ? M.stemMeta : M.readyMeta, clock(w.seconds), ((w.size ?? w.bytes.length) / 1e6).toFixed(1)))}</p>
        ${ready.share ? `<button type="button" class="m-btn primary big" data-act="share">${esc(M.share)}</button>` : ''}
        <button type="button" class="m-btn big${ready.share ? '' : ' primary'}" data-act="download">${icon('export')}<span>${esc(at && !only ? M.stemsSave : M.download)}</span></button>
        <p id="mSaved" role="status"></p>${inApp ? `<p class="m-soft">${esc(M.saveApp)}</p>` : ''}<p class="m-soft">${esc(w.note)}</p>`);
    } catch (e) { console.error(e); if (!gone()) sheet(`<h2>${esc(title)}</h2><p>${esc(h.exportError(e))}</p>`); }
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
      <button type="button" class="m-ico" id="mOut" data-act="export-menu" aria-haspopup="dialog">${icon('export')}</button>
      <button type="button" class="m-ico" id="mSet" data-act="settings" aria-haspopup="dialog">${icon('gear')}</button></header>
    <div class="m-warn" role="alert" hidden></div><main class="m-main"></main><section class="m-fx" hidden><div class="m-fx-top"></div></section><footer class="m-dock"></footer><div class="m-toast" role="status" aria-live="polite" hidden></div><dialog class="m-dlg"></dialog>`;

  q('.m-fx').append(document.getElementById('toolRack'), Object.assign(document.createElement('div'), {className: 'm-fx-foot'})); // 和桌機同一個面板，只有排法不同

  function start(S) {
    const way = (act, ic, text, cls = '') => `<button type="button" class="m-btn big ${cls}" data-act="${act}"${able ? '' : ' disabled'}>${icon(ic)}<span>${esc(text)}</span></button>`;
    return `<h1>${esc(M.head)}</h1>${way('rec', 'mic', M.record, 'red')}${way('backing', 'noteAdd', M.backing)}${way('vocal', 'micAdd', M.vocal)}
      ${able && platform.audio.micMissing() ? `<p class="m-note" id="mMicBar">${esc(M.micApp)}</p>` : ''}
      <p class="m-soft m-fine">${esc(M.local)} <button type="button" class="link-btn" data-act="privacy">${esc(S.privacyBtn)}</button></p>`;
  }
  const btn = (act, text, ic = '', extra = '') => `<button type="button" class="m-btn" data-act="${act}"${extra}>${ic ? icon(ic) : ''}<span>${esc(text)}</span></button>`;
  const ms = (t, S) => `<button type="button" class="m-ico toggle" data-act="mute" aria-pressed="${t.mute}" aria-label="${esc(S.muteTip)}">${icon('mute')}</button><button type="button" class="m-ico toggle" data-act="solo" aria-pressed="${t.solo}" aria-label="${esc(S.soloTip)}">${icon('solo')}</button>`;
  // 有自動化的推桿只顯示，旁邊的按鈕帶去曲線。
  const volume = (t, S) => `<input type="range" class="ss-range" data-act="vol" min="-36" max="6" step="0.5" value="${t.vol}" aria-label="${esc(fill(S.vol, name(t)))}"${t.auto?.vol ? ' disabled' : ''}>${t.auto?.vol ? byAuto('vol', S) : `<output>${db(t.vol)}</output>`}`;
  const byAuto = (key, S) => `<button type="button" class="m-btn m-auto-btn" data-act="auto-open" data-id="${key}">${esc(S.autoBtn)}</button>`;
  const sendRow = (t, S) => `<div class="m-line"><span>${esc(S.send)}</span>${t.auto?.send ? byAuto('send', S) : `<input type="range" class="ss-range" data-act="send" min="0" max="1000" step="1" value="${h.sendPos(t.send ?? MIX.send.min)}" aria-label="${esc(`${name(t)} ${S.send}`)}"><output>${esc(h.sendText(t.send ?? MIX.send.min))}</output>`}</div>`;
  // 時間軸上的一軌：左邊名字固定，右邊跟著捲。
  function row(t, S) {
    const isV = t.kind === 'vocal', has = t.clips.length || ui.rec?.track === t.id, on = t.id === shown().id, all = total();
    return `<section class="m-track${on ? ' on' : ''}${t.mute ? ' off' : ''}" data-track="${t.id}" style="--t-color:${t.color}">
      <button type="button" class="m-tr-name" data-act="pick" aria-pressed="${on}"><span class="m-tag">${icon(isV ? 'mic' : 'note')}</span><b>${esc(name(t))}</b><small></small></button>
      ${has ? `<div class="m-lane"><div class="m-wave" data-act="seek"><canvas aria-hidden="true"></canvas>${t.clips.map(c => `<i class="m-clip${c.id === clip ? ' on' : ''}${c.mute ? ' off' : ''}" style="left:${c.at / all * 100}%;width:${c.length / all * 100}%"></i>`).join('')}${autoing() ? lane.html(t) : ''}<i class="m-live" hidden></i></div></div>`
      : `<div class="m-empty">${isV ? btn('rec-here', S.rec, 'rec') : ''}${btn('load', isV ? M.vocal : M.backing, isV ? 'micAdd' : 'noteAdd')}</div>`}</section>`;
  }
  // 選到的片段。
  function clipPanel(c) {
    return `<section class="m-panel" aria-label="${esc(c.name || M.clipGain)}"><div class="m-line"><span>${esc(M.clipGain)}</span><input type="range" class="ss-range" data-act="clip-gain" min="${GAIN_MIN}" max="${GAIN_MAX}" step="0.5" value="${c.gain ?? 0}" aria-label="${esc(M.clipGain)}"><output>${db(c.gain ?? 0)}</output></div>
      <div class="m-pair">${btn('clip-split', M.split, 'cut')}${btn('clip-mute', M.clipMute, 'mute', ` aria-pressed="${!!c.mute}"`)}</div><div class="m-pair">${btn('clip-del', M.clipDel, 'trash')}${btn('clip-done', M.clipDone, 'check')}</div></section>`;
  }
  function trackPanel(t, S) {
    const isV = t.kind === 'vocal', has = t.clips.length;
    return `<section class="m-panel" data-track="${t.id}"><div class="m-line">${ms(t, S)}${volume(t, S)}</div>
      <label class="m-line"><span>${esc(M.pan)}</span><input type="range" class="ss-range" data-act="pan" min="-50" max="50" step="1" value="${Math.round(t.pan * 50)}" aria-label="${esc(fill(S.pan, name(t)))}"${t.auto?.pan ? ' disabled' : ''}>${t.auto?.pan ? byAuto('pan', S) : ''}</label>
      ${sendRow(t, S)}
      ${isV && has ? `<div class="m-line m-nudge"><span>${esc(M.timing)}</span>${btn('early', M.earlier)}<output>${(t.nudge ?? 0) > 0 ? '+' : ''}${Number(t.nudge ?? 0)} ms</output>${btn('late', M.later)}</div>` : ''}
      <div class="m-pair">${has ? btn('load', M.replace) + btn('wipe', M.clear) : ''}${isV && h.vocals().length > 1 ? btn('remove', S.removeTrack) : ''}</div></section>`;
  }
  const autoing = () => ui.auto && !ui.rec && !ui.arming;
  // 自動化：選中的軌畫哪個參數。
  function autoPanel(t, S) {
    return `<section class="m-panel m-autobar" data-track="${t.id}" aria-label="${esc(S.autoBtn)}"><div class="m-line"><b>${esc(name(t))}</b><select class="set-pick" id="mAuto" aria-label="${esc(fill(S.autoPick, name(t)))}">${h.autoOptions(t)}</select><output class="m-auto-now"></output></div>
      <div class="m-pair">${btn('auto-add', M.autoAdd, 'plus')}${btn('auto-clear', M.autoClear, 'trash')}${btn('auto', M.clipDone, 'check')}</div><p class="m-soft">${esc(M.autoTold)}</p></section>`;
  }
  const abSwitch = () => mixed().length ? `<div class="m-ab" role="group" aria-label="${esc(M.ab)}"><button type="button" data-act="before" aria-pressed="${before}">${esc(M.before)}</button><button type="button" data-act="after" aria-pressed="${!before}">${esc(M.after)}</button></div>` : '';
  // 一鍵調聲留在主畫面，下面是用到的效果器。
  function soundPanel(t, S) {
    const sc = h.L.scenes;
    if (!t.clips.length) return `<section class="m-mix"><h2>${esc(M.mix)}</h2><p class="m-soft">${esc(M.mixNone)}</p></section>`;
    return `<section class="m-mix"><h2>${esc(M.mix)}<small>${esc(name(t))}</small></h2>
      <div class="m-chips" role="group" aria-label="${esc(M.mix)}">${Object.keys(sc).map(id => `<button type="button" data-act="preset" data-id="${id}" aria-pressed="${t.preset === id}">${esc(sc[id][0])}</button>`).join('')}</div>
      ${sc[t.preset] ? `<p class="m-soft">${esc(sc[t.preset][1])}</p>` : ''}
      ${t.chain.length ? `<div class="m-chain" role="group" aria-label="${esc(M.chain)}">${t.chain.map(s => `<button type="button" data-act="fx" data-id="${keyOf(s)}" class="${s.on && !t.bypassAll ? '' : 'off'}"><img src="${art[s.id]}" alt=""><span>${esc(fxName(t.chain, s, h.L.tools[s.id].fn))}</span></button>`).join('')}</div>` : ''}${abSwitch()}</section>`;
  }
  function work(S) {
    const p = P(), full = h.vocals().length >= MAX_VOCALS, busy = ui.rec || ui.arming, t = shown(), c = clip && !busy ? findClip(p, clip)?.clip : null;
    const odd = p.tracks.some(t => t.clips.some(c => c.mute || c.solo));
    return `${odd ? `<p class="m-note m-odd"><span>${esc(M.clipsOff)}</span><button type="button" class="m-btn" data-act="clips-on">${esc(M.clipsOn)}</button></p>` : ''}
      <div class="m-tl"><div class="m-scroll" tabindex="0" role="region" aria-label="${esc(M.timeline)}">${p.tracks.map(t => row(t, S)).join('')}</div><i class="m-ph" aria-hidden="true"></i></div>
      ${autoing() ? autoPanel(t, S) : ''}<button type="button" class="m-btn m-add" data-act="add"${full || busy ? ' disabled' : ''}>${icon('micAdd')}<span>${esc(full ? S.addVocalFull : S.addVocal)}</span></button>
      ${autoing() ? '' : c ? clipPanel(c) : `<div class="m-pair m-tools">${btn('more', M.trackSet, 'more', ` aria-expanded="${more === t.id}"`)}${filled() ? btn('auto', S.autoBtn, 'auto') : ''}${t.kind === 'vocal' ? btn('fx', M.fx, 'fx') : ''}</div>${more === t.id ? trackPanel(t, S) : ''}`}
      ${soundPanel(target(), S)}`;
  }
  // 混音：所有軌的推桿放在一起。
  function mixer(S) {
    return `<h1>${esc(M.mixer)}</h1><button type="button" class="m-btn" data-act="reverb">${icon('reverb')}<span>${esc(S.reverbBtn)}</span></button>${P().tracks.map(t => `<section class="m-ch" data-track="${t.id}" style="--t-color:${t.color}"><div class="m-ch-name"><span class="m-tag">${icon(t.kind === 'vocal' ? 'mic' : 'note')}</span><b>${esc(name(t))}</b></div><div class="m-line">${ms(t, S)}${volume(t, S)}</div>${sendRow(t, S)}</section>`).join('')}`;
  }
  const openAt = t => t.chain.length ? Math.max(0, t.chain.findIndex(s => keyOf(s) === t.open)) : -1;
  function fxTop(S) {
    const t = target(), at = openAt(t);
    return `<button type="button" class="m-ico" data-act="fx-close" aria-label="${esc(M.done)}">${icon('close')}</button><h1>${esc(fill(M.fxOf, name(t)))}</h1>
      <button type="button" class="m-ico" data-act="fx-go" data-id="-1" aria-label="${esc(M.fxPrev)}"${at > 0 ? '' : ' disabled'}>${icon('back')}</button><button type="button" class="m-ico" data-act="fx-go" data-id="1" aria-label="${esc(M.fxNext)}"${at >= 0 && at < t.chain.length - 1 ? '' : ' disabled'}>${icon('next')}</button>
      ${mixed().length ? `<button type="button" class="m-btn" data-act="ab" aria-pressed="${before}">${esc(M.before)}</button>` : ''}`;
  }
  // 換順序會改變聲音，所以寫字、放在面板最下面。
  function fxFoot() {
    const t = target(), at = openAt(t);
    return t.chain.length > 1 ? `<div class="m-pair">${btn('fx-move', M.fxEarlier, 'back', ` data-id="-1"${at > 0 ? '' : ' disabled'}`)}${btn('fx-move', M.fxLater, 'next', ` data-id="1"${at < t.chain.length - 1 ? '' : ' disabled'}`)}</div>` : '';
  }
  function dock(S) {
    if (ui.rec) return `<div class="m-recbar"><b class="m-count" role="timer"></b><span class="m-level" aria-hidden="true"><i></i></span><button type="button" class="m-btn red big" data-act="rec">${icon('stop')}<span>${esc(M.recStop)}</span></button></div>`;
    const b = (act, ic, label, cls = 'm-ico', extra = '') => `<button type="button" class="${cls}" data-act="${act}" aria-label="${esc(label)}"${extra}>${icon(ic)}</button>`, off = v => v ? '' : ' disabled';
    return `<div class="m-seek"><b class="m-cur"></b><input type="range" class="ss-range" data-act="seekbar" min="0" max="1000" step="1" value="0" aria-label="${esc(M.seek)}"><span class="m-tot"></span></div>
      <div class="m-trans">${b('mixer', 'mixer', M.mixer, 'm-ico toggle', ` aria-pressed="${view === 'mix'}"`)}${b('undo', 'undo', S.undo, 'm-ico', off(h.doc().canUndo && !ui.arming))}${b('rewind', 'rewind', M.rewind)}
        ${b('rec', 'rec', ui.arming ? S.recArming : S.rec, 'm-recbtn', off(!ui.arming))}${b('play', ui.playing ? 'pause' : 'play', ui.playing ? S.pause : S.play, 'm-play')}${b('redo', 'redo', M.redo, 'm-ico', off(h.doc().canRedo && !ui.arming))}${b('metro', 'metro', M.metro, 'm-ico toggle', ` aria-pressed="${!!P().metronome}"`)}</div>`;
  }
  const paint = () => { dirty = true; }; // 一格畫面最多重畫一次
  let hold = false; // 正在拉推桿時不重畫
  const letGo = new Map(), press = new Set(); // 按著的手指：這時換掉按鈕，那一下就沒反應
  root.addEventListener('pointerdown', e => { clearTimeout(letGo.get(e.pointerId)); letGo.delete(e.pointerId); press.add(e.pointerId); }, true);
  const lifted = () => { for (const [id, timer] of letGo) { clearTimeout(timer); press.delete(id); } letGo.clear(); };
  // WebKit 的 click 帶的是滑鼠編號，不是剛放開的手指（WebKit 282988），所以已放開的手指也一起清掉；還按著的不動。
  root.addEventListener('click', e => { lifted(); if (e.pointerId >= 0) press.delete(e.pointerId); else press.clear(); }, true);
  const cache = new Map();
  let seen = '';
  function swap(sel, html) {
    if (cache.get(sel) === html) return false;
    const el = q(sel), keep = [...el.querySelectorAll('.m-chips,.m-chain')].map(x => [x.className, x.scrollLeft]), act = document.activeElement?.closest?.('[data-act]'), id = act && el.contains(act) ? [act.dataset.act, act.dataset.id, act.closest('[data-track]')?.dataset.track] : null;
    cache.set(sel, html); el.innerHTML = html;
    for (const [c, x] of keep) { const n = el.getElementsByClassName(c)[0]; if (n) n.scrollLeft = x; }
    if (id) [...el.querySelectorAll(`[data-act="${id[0]}"]`)].find(x => x.dataset.id === id[1] && x.closest('[data-track]')?.dataset.track === id[2])?.focus({preventScroll: true});
    el.querySelectorAll('input[type=range]').forEach(range);
    return true;
  }
  const range = i => { i.style.setProperty('--attr-min', i.min); i.style.setProperty('--attr-max', i.max); i.style.setProperty('--control-value', i.value); };
  function paintNow() {
    if (hold || press.size || sliding) { dirty = true; return; } // 放開後下一格會補畫
    dirty = false;
    const S = h.S, home = !filled() && !ui.rec && h.vocals().length === 1 && !h.vocals().some(t => t.chain.length);
    syncDry(); h.sendParams();
    if (clip && !findClip(P(), clip)) clip = null;
    if (home || ui.rec) view = 'work';
    root.classList.toggle('home', home); root.classList.toggle('rec', !!ui.rec); root.classList.toggle('fxing', view === 'fx');
    q('.m-main').hidden = view === 'fx'; q('.m-fx').hidden = view !== 'fx'; q('#mOut').hidden = home;
    q('#mOut').disabled = !filled() || !!ui.rec || ui.arming || !!exporting; q('#mOut').setAttribute('aria-label', S.export);
    swap('.m-fx-top', view === 'fx' ? fxTop(S) : ''); swap('.m-fx-foot', view === 'fx' ? fxFoot() : ''); if (view === 'fx') h.rackStatus();
    // 這些不在畫面文字裡，要另外比對
    const look = JSON.stringify(P().tracks.map(t => t.clips.map(c => [c.source, c.at, c.offset, c.length, c.gain, c.mute, c.solo]))), fresh = look !== seen; seen = look;
    if (swap('.m-main', home ? start(S) : view === 'mix' ? mixer(S) : work(S)) || fresh || behind && view !== 'fx') waves();
    swap('.m-dock', home ? '' : dock(S));
    // 處理進度一直在變：只改文字，不換掉按鈕。
    for (const el of root.querySelectorAll('.m-track')) { const t = track(P(), el.dataset.track), st = ui.busy[el.dataset.track]; el.querySelector('small').textContent = st?.busy && t?.clips.length ? h.busyText(st) : ''; }
    if (document.activeElement !== q('#mName')) q('#mName').value = P().name || S.untitled;
    q('#mSave').setAttribute('aria-label', `${S.dataBtn}：${h.saveText().text}`); Object.assign(q('#mSave').dataset, h.saveText().data);
    const msgs = [...(able ? [] : [M.old]), ...h.alerts()], warn = q('.m-warn');
    warn.hidden = !msgs.length;
    if (warn.dataset.msg !== msgs.join('\n')) { warn.dataset.msg = msgs.join('\n'); warn.replaceChildren(...msgs.map(m => Object.assign(document.createElement('p'), {textContent: m}))); if (h.fxDown().length) warn.insertAdjacentHTML('beforeend', `<button type="button" class="m-btn" data-act="fx-retry">${esc(S.fxRetry)}</button>`); }
    tick();
  }
  // 解析度壓在 1.5 倍以內，iOS 才不會因為畫布吃光記憶體。
  function draw(cv, color, value) {
    const w = cv.clientWidth, hh = cv.clientHeight, dpr = Math.min(1.5, devicePixelRatio || 1);
    if (!w || !hh) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d');
    g.scale(dpr, dpr); g.fillStyle = color;
    for (let x = 0; x < w; x += 3) { const v = Math.max(.02, Math.min(1, value(x / w, 3 / w))) * hh * .92; g.fillRect(x, (hh - v) / 2, 2, v); }
  }
  const loud = (pk, a, b) => { let m = 0; for (let k = Math.max(0, Math.floor(a / PEAK_HOP)); k * PEAK_HOP < b && k < pk.hi.length; ++k) m = Math.max(m, pk.hi[k], -pk.lo[k]); return m; };
  // 一秒畫幾個點：短歌看得清楚，長歌的畫布不會太大。
  let drawn = 0;
  const pps = () => Math.min(24, 7000 / (drawn / RATE));
  let behind = false; // 效果器畫面蓋著時量不到寬度，回來再畫
  function waves() {
    behind = view === 'fx';
    if (behind) return;
    const all = drawn = total(), sc = q('.m-scroll');
    if (sc) { sc.style.setProperty('--half', `${(sc.clientWidth - HEAD) / 2}px`); sc.style.setProperty('--len', `${all / RATE * pps()}px`); }
    for (const el of root.querySelectorAll('.m-wave')) {
      const t = track(P(), el.closest('[data-track]').dataset.track);
      const on = t ? coverage(heard(t, P()).clips) : []; // 只畫聽得到的部分
      if (t) draw(el.querySelector('canvas'), t.wave, (x, w) => { let m = 0; for (const {clip: c, from, to} of on) { const a = Math.max(x * all, from), b = Math.min((x + w) * all, to), pk = h.sourcePeaks.get(c.source); if (pk && b > a) m = Math.max(m, 10 ** ((c.gain ?? 0) / 20) * loud(pk, c.offset + a - c.at, c.offset + b - c.at)); } return m * 1.6; });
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
    const now = q('.m-auto-now'); if (now) now.textContent = h.autoValue(shown());
    for (const i of root.querySelectorAll('input[data-act="vol"]:disabled,input[data-act="pan"]:disabled')) { const t = track(P(), i.closest('[data-track]').dataset.track), v = t && h.valueNow(t, i.dataset.act); if (t) { i.value = i.dataset.act === 'pan' ? v * 50 : v; range(i); } }
    const sc = q('.m-scroll'); if (sc && !sliding) sc.scrollLeft = put = Math.max(0, ui.pos) / RATE * pps();
  }
  // 時間軸是一般的橫向捲動：手指滑到哪，放開後播放位置就到哪；播放時由程式捲。
  let sliding = false, put = 0, settle = 0;
  root.addEventListener('scroll', e => {
    const sc = e.target;
    if (!sc.classList?.contains('m-scroll') || !sliding && Math.abs(sc.scrollLeft - put) < 1.5) return;
    if (ui.rec) return;
    sliding = true; clearTimeout(settle);
    const at = sc.scrollLeft / pps(), c = q('.m-cur'); if (c) c.textContent = clock(at);
    const done = () => { if (press.size) { settle = setTimeout(done, 120); return; } sliding = false; h.seek(at * RATE); dirty = true; };
    settle = setTimeout(done, 160);
  }, true);
  function frame() {
    if (!!ui.rec !== wasRec) { wasRec = !!ui.rec; dirty = true; }
    if (dirty) paintNow(); else if (ui.playing) tick();
    if (view === 'fx') h.rackTick();
    requestAnimationFrame(frame);
  }

  // ===== 手指 =====
  const lane = h.autoHost(q('.m-main'), total, {onPick: id => { if (ui.sel !== id) { ui.sel = id; dirty = true; } }, onEdit: () => { h.sendParams(); dirty = true; }});
  function setAuto(on) { ui.auto = on; clip = null; lane.clear(); view = 'work'; h.endListen(); h.liveFx(); press.clear(); paintNow(); if (on) scrollTo(0, 0); }
  const edit = (label, fn) => { if (!h.locked()) { h.change(label, fn); paintNow(); return true; } return false; };
  const acts = {
    backing: () => bring('backing'), vocal: () => bring(target().id), rec: askRecord, export: () => runExport(), stems: askStems, 'stems-go': () => { const at = q('[name=mTap]:checked').value; if (!q('#mOne').value) { paintOne(); if (q('#mOne').value) return; } // 選單打開後才變太大
      const one = q('#mOne').value || null; h.setTap(at); runExport(at, one); }, 'clips-on': () => { edit('clips', p => { for (const t of p.tracks) for (const c of t.clips) { delete c.mute; delete c.solo; } }); h.sync(); }, data: () => h.open('saveChip'), settings: () => h.open('btnSettings'), privacy: () => h.open('btnPrivacy'),
    play: () => ui.playing ? h.stop() : play(), before: () => setBefore(true), after: () => setBefore(false),
    undo: () => { toast(''); lane.drop(); if (h.locked() || !h.doc().undo()) return; if (ui.playing) h.stop(); h.afterHistory(); },
    add: () => { let id; edit('track', p => { const t = E.addVocal(p); if (!t) return false; id = t.id; }); if (id) ui.sel = id; paintNow(); q(`[data-track="${id}"]`)?.scrollIntoView({block: 'center'}); },
    redo: () => { toast(''); lane.drop(); if (h.locked() || !h.doc().redo()) return; if (ui.playing) h.stop(); h.afterHistory(); },
    rewind: () => { h.seek(0); paintNow(); }, metro: () => { h.setMetro(); paintNow(); }, mixer: () => { view = view === 'mix' ? 'work' : 'mix'; h.liveFx(); paintNow(); }, ab: () => setBefore(!before),
    'export-menu': () => sheet(`<h2>${esc(M.exportAs)}</h2><button type="button" class="m-btn primary big" data-act="export">${icon('export')}<span>${esc(M.exportMix)}</span></button><button type="button" class="m-btn big" data-act="stems"><span>${esc(M.stems)}</span></button>`),
    pick: (b, id) => { clip = null; ui.sel = id; paintNow(); },
    auto: () => setAuto(!ui.auto), 'auto-open': (b, id) => { ui.sel = id; ui.autoKey.set(id, b.dataset.id); setAuto(true); },
    'auto-add': (b, id) => { h.addAuto(lane, id); paintNow(); }, 'auto-clear': (b, id) => { h.clearAuto(id); lane.clear(); paintNow(); }, reverb: () => h.openReverb(),
    more: () => { const id = shown().id; more = more === id ? null : id; paintNow(); },
    fx: b => { ui.sel = target().id; if (b.dataset.id) h.doc().quiet(p => { track(p, ui.sel).open = b.dataset.id; }); view = 'fx'; press.clear(); paintNow(); h.paintRack(); h.sync(); scrollTo(0, 0); },
    'fx-close': () => { view = 'work'; h.endListen(); h.liveFx(); paintNow(); },
    'fx-go': b => { const t = target(), at = openAt(t), to = t.chain[at + Number(b.dataset.id)]; if (!to) return; h.doc().quiet(p => { track(p, t.id).open = keyOf(to); }); h.paintRack(); paintNow(); },
    'fx-move': b => { const t = target(), at = openAt(t); h.change('tool', p => E.moveTool(p, t.id, at, at + Number(b.dataset.id))); h.paintRack(); },
    'clip-split': () => { if (!h.locked() && !h.split(clip)) toast(M.splitOff); paintNow(); }, 'clip-done': () => { clip = null; paintNow(); },
    'clip-mute': () => { const id = clip; edit('clipMute', p => { E.toggleClipMute(p, id); }); }, 'clip-del': () => { const id = clip; clip = null; if (edit('delete', p => E.deleteClip(p, id))) toast(M.removed, 7000, true); },
    mute: (b, id) => { h.change('mute', p => { track(p, id).mute = !track(p, id).mute; }); paintNow(); },
    solo: (b, id) => { h.change('solo', p => { track(p, id).solo = !track(p, id).solo; }); paintNow(); },
    'rec-here': (b, id) => { ui.sel = id; askRecord(); }, load: (b, id) => { if (!h.locked()) bring(id); },
    wipe: (b, id) => { if (edit('clear', p => { const t = track(p, id); t.clips = []; delete t.takes; t.nudge = 0; t.recorded = false; })) { more = null; paintNow(); toast(M.removed, 7000, true); } },
    remove: (b, id) => { if (edit('track', p => E.removeTrack(p, id))) { more = null; ui.sel = h.vocals()[0].id; paintNow(); toast(M.removed, 7000, true); } },
    early: (b, id) => nudge(id, -NUDGE_MS), late: (b, id) => nudge(id, NUDGE_MS),
    preset: b => { const id = target().id; before = false; h.applyPreset(id, b.dataset.id); h.sync(); paintNow(); },
    'fx-retry': () => h.sync(),
    'rec-go': () => { ui.processing = q('#mOpen').checked; q('dialog').close(); record(); },
    'rec-again': () => { q('dialog').close(); record(true); },
    'sheet-close': () => q('dialog').close(), 'sheet-vocal': () => { q('dialog').close(); bring(target().id); }, copy: copyLink,
    download: () => { platform.files.save(ready.name, ready.bytes, ready.type); q('#mSaved').textContent = M.saved; },
    share: async () => { try { await ready.share(); } catch (e) { if (e?.name !== 'AbortError') q('#mSaved').textContent = M.shareFail; } }
  };
  // 下一次錄音也照這個補。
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
    if (act === 'seek') { if (ui.rec) return; // 點片段是選它，點空白處是移動播放線。
      const r = b.getBoundingClientRect(), at = (e.clientX - r.left) / r.width * total(), c = heard(track(P(), id), P()).clips.concat(track(P(), id).clips).find(c => at >= c.at && at < c.at + c.length);
      ui.sel = id; clip = c ? c.id : null; if (!c) h.seek(at); return paintNow(); }
    acts[act]?.(b, id);
  });
  root.addEventListener('input', e => {
    const i = e.target, act = i.dataset.act, id = i.closest('[data-track]')?.dataset.track;
    if (i.type !== 'range') return;
    hold = true; range(i);
    if (act === 'vol') { h.change('vol', p => { track(p, id).vol = Number(i.value); }, `vol:${id}`); i.parentElement.querySelector('output').textContent = db(Number(i.value)); h.sendParams(); }
    else if (act === 'clip-gain') { h.change('clipGain', p => { E.setClip(p, clip, 'gain', Number(i.value)); }, `clipGain:${clip}`); i.parentElement.querySelector('output').textContent = db(Number(i.value)); }
    else if (act === 'send') { const v = h.sendAt(Number(i.value)); h.setSend(id, v, `send:${id}`); i.parentElement.querySelector('output').textContent = h.sendText(v); }
    else if (act === 'pan') { h.change('pan', p => { track(p, id).pan = Number(i.value) / 50; }, `pan:${id}`); h.sendParams(); }
    else if (act === 'seekbar') q('.m-cur').textContent = clock(i.value / 1000 * total() / RATE);
  });
  root.addEventListener('change', e => {
    hold = false;
    if (e.target.name === 'mTap') paintOne();
    if (e.target.id === 'mAuto') { ui.autoKey.set(shown().id, e.target.value); lane.clear(); }
    if (e.target.id === 'mName') h.change('name', p => { p.name = e.target.value.trim(); });
    if (e.target.dataset.act === 'seekbar') h.seek(e.target.value / 1000 * total());
    dirty = true;
  });
  // 拉回原位放開時沒有 change，靠手指離開來解除。
  for (const ev of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) document.addEventListener(ev, e => {
    setTimeout(() => { if (hold) { hold = false; dirty = true; } }, 60);
    if (e.pointerId !== undefined) { clearTimeout(letGo.get(e.pointerId)); letGo.set(e.pointerId, setTimeout(() => { press.delete(e.pointerId); letGo.delete(e.pointerId); }, 400)); } // click 在放開之後才來，手機忙的時候會更慢
  });
  // 視窗怎麼關的都算取消匯出；sheet() 換內容時不會關。
  q('dialog').addEventListener('close', () => { if (exporting) exporting.cancelled = true; else ready = null; });
  // 切走或鎖螢幕時，iOS 會停掉聲卡和麥克風，先把錄到的收好。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { press.clear(); letGo.forEach(clearTimeout); letGo.clear(); h.interrupt(); if (!ui.rec && ui.playing) h.stop(); }
    else if (exporting && h.audioOn) platform.audio.start().catch(() => {});
  });
  let width = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; waves(); } });

  return {
    paint, tick, toast, fxOpen: () => view === 'fx', setAuto, lane, mixTracks, micFail, micSlow, micReady, recEnded, dry,
    get M() { return M; }, get before() { return before; },
    speak() {
      M = MOBILE[h.lang];
      q('#mSet').setAttribute('aria-label', h.S.settings); q('#mName').setAttribute('aria-label', h.S.songName);
      if (!exporting && q('dialog').open) q('dialog').close();
      toast(''); paintNow(); if (view === 'fx') h.paintRack();
    },
    start() { requestAnimationFrame(frame); }
  };
}
