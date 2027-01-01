// SPDX-License-Identifier: AGPL-3.0-only
// 說明模式的文字和工具的功能名稱。按「？」之後才會出現。
// 每則：[一句話, 快速鍵, 標題]。沒寫標題就用控制項自己的名稱。
const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform ?? '');
const MOD = mac ? '⌘' : 'Ctrl', ALT = mac ? '⌥' : 'Alt';
const UNDO = mac ? '⌘ Z' : 'Ctrl Z', REDO = mac ? '⇧ ⌘ Z' : 'Ctrl Y';
export const HELP = {
  'zh-TW': {
    fn: {hush: '降噪', click: '去口水音', room: '去回音', magnet: '音準', ride: '音量平衡', eq: '等化', ess: '齒音', glue: '壓縮', space: '空間感', push: '限幅'},
    settings: ['語言、錄音設定與隱私說明。'], help: ['移到任何地方看說明。再按一次關閉。', 'Esc'],
    rewind: ['', 'Home'], play: ['', '空白鍵'], rec: ['錄到亮著紅點的人聲軌。', 'R'], monitor: ['一按就在耳機聽到自己，含這軌的 EQ、壓縮和限幅，改了馬上聽得到。音量條會跟著聲音跳，沒跳就是沒收到聲音。其他效果器錄完才聽得到；錄音時這軌舊的錄音會先不出聲。延遲在錄音設定裡測。'], loop: ['重複播放尺規上拖選的範圍，沒選就是選取的片段。'], metro: ['跟著速度打拍子。預備拍一定會響。'], bpm: ['決定格線和節拍器。'], time: ['上面是目前位置，下面是全長。', '', '時間'],
    save: ['自動存在這個瀏覽器。點開可以下載備份。'], export: ['在你的電腦混成一個 WAV，不會上傳。'], master: ['所有音軌混在一起的音量，太滿會破音。', '', '主輸出'],
    addBacking: ['會換掉原本的伴奏。'], addVocal: ['最多 4 條，可以疊和聲。'], cut: ['從播放線剪成兩段。先點片段上要剪的位置。', 'S'], undo: ['', UNDO], redo: ['', REDO], snap: ['拖拉時貼齊拍點。'], zoomOut: ['', '−'], zoomIn: ['', '＋'], latency: ['錄好的聲音慢半拍時，在這裡校正。'],
    track: [`點一下選取，點兩下名稱可以改名。滾動可以縮放所有音軌的高度，${ALT}＋滾輪是捲動。`, '', '音軌'], mute: ['這軌不出聲。'], solo: ['只聽這軌。'], arm: ['錄音會錄到這軌。'], vol: ['', '', '音量'], pan: ['聲音擺在左邊或右邊。', '', '左右'], fx: ['打開這軌的調聲台。'], removeTrack: ['可以復原。'],
    heads: [`在這裡滾動，放大或縮小所有音軌。${ALT}＋滾輪是捲動。`, 'Page Up／Page Down', '音軌高度'], sizeRow: [`上下拖，改這軌的高度。按住 ${MOD} 拖是全部一起改。點兩下恢復。`, '↑ ↓'], sizeHead: ['左右拖，改標頭的寬度。點兩下恢復。', '← →'], sizeRack: ['上下拖，改調聲台的高度。點兩下恢復。', '↑ ↓'],
    ruler: ['點一下，從這裡開始播。', '', '時間尺'], clip: ['拖中間移動，拖兩邊修剪。兩次錄音的接點會一起動。點一下再按 S，從那裡剪開。方向鍵換片段。音軌太矮時先拉高，才會出現增益旋鈕。', 'Delete 刪除', '片段'], clipGain: ['進效果器之前的音量。上下拖或滾輪，按 Shift 微調，點兩下歸零。', '↑ ↓'], clipMute: ['這段不出聲。'], clipSolo: ['整首只聽這段，可以選好幾段。'], lane: ['音檔可以直接拖進來。', '', '時間軸'],
    takes: ['展開這軌錄過的每一次，從裡面挑段落。', 'T'], takeLane: [`橫著刷一段，成品就改用這次。貼齊拍點時按住 ${MOD}。點一下只移動播放線。深色是成品用到的部分。`, 'Esc 取消', '一次錄音'], 'take-hear': ['只播這次，沒有效果器。再按一次停止。'], 'take-swap': ['先點成品上的一段，再按這裡，那段就改用這次。'], 'take-use': ['這次錄到的範圍全部換成它。'], 'take-drop': ['成品用到的會留著。關掉這一頁之前都可以復原。'],
    rack: ['', 'E'], bypass: ['暫時聽原音，比較前後差別。'], toolPower: ['關掉就跳過這個工具。', '', '開關'], addTool: ['聲音由左到右依序處理。'], reset: ['這個工具全部回到預設值。'], removeTool: ['可以復原。'], more: ['顯示進階參數。'], graph: ['拖動圓點直接調整。', '', '即時圖'], graphEq: ['拖圓點調頻率和增益，在圖上滾輪調寬度。空白處點兩下加一段，圓點上點兩下關掉。播放時會顯示頻譜。', '', '頻譜與曲線'], fxSlider: ['按住 Shift 微調，點兩下恢復預設。點過之後可以用滾輪或方向鍵。', '', '滑桿'], fxNum: ['直接輸入，例如 3.6k、-12、4:1。Enter 套用，Esc 取消。', '↑ ↓', '數值'], fxListen: ['只聽偵測到或拿掉的聲音。只影響監聽，不會匯出。', '', '只聽'], fxLive: ['現在聽到的是即時處理，轉了馬上聽得到。', '', '即時'], fxInput: ['進效果器前的增益，門檻和錶頭都以它為準。', '', '輸入增益'], fxAb: ['存兩組設定，來回比較。關掉頁面就不保留。', '', 'A/B 比較'], fxKeys: ['只把聲音修到亮著的音。', '', '允許的音'], band: ['選一個頻段再調整。', '', '頻段'], fxDial: ['上下拖曳，按住 Shift 微調，點兩下恢復預設。點過之後可以用滾輪或方向鍵。', '', '旋鈕'], fxAuto: ['這個參數照自動化曲線變化。按一下打開曲線。', '', '自動化中'], send: ['這軌送多少到整首共用的殘響。在音量和左右之後取，點兩下關掉。', '', '殘響送出'], reverb: ['整首共用一個空間，各軌自己決定送多少。'], auto: ['在片段上畫線，讓音量、左右、殘響或效果器跟著時間變。', 'A'], autoLane: [`點一下加點，拖曳移動，點兩下刪除。貼齊拍點時按住 ${MOD} 可以自由放，按住 Shift 微調數值。`, 'Delete', '自動化曲線'], autoPick: ['選這軌要畫哪個參數。有圓點的已經有曲線。'], autoAdd: ['在播放線的位置加一點。'], autoClear: ['拿掉這條曲線，留下播放線所在的值。可以復原。'], autoOpen: ['這軌有自動化。按一下打開曲線。'], move: '拖動可以換順序。'
  },
  en: {
    fn: {hush: 'Denoise', click: 'De-click', room: 'De-reverb', magnet: 'Pitch', ride: 'Level', eq: 'EQ', ess: 'De-ess', glue: 'Compress', space: 'Reverb', push: 'Limit'},
    settings: ['Language, recording setup and privacy.'], help: ['Point at anything to learn about it. Press again to close.', 'Esc'],
    rewind: ['', 'Home'], play: ['', 'Space'], rec: ['Records to the vocal track with the red dot lit.', 'R'], monitor: ['Hear yourself in headphones right away, with this track’s EQ, compressor and limiter. Changes to them are heard at once. The bar follows your voice; if it stays still, no sound is coming in. Other effects are heard after recording, and older takes on the track stay quiet during a take. Test the delay in Recording setup.'], loop: ['Repeats the range dragged on the ruler, or the selected clip.'], metro: ['Clicks along with the tempo. The count-in always sounds.'], bpm: ['Sets the grid and the metronome.'], time: ['Position above, song length below.', '', 'Time'],
    save: ['Saved in this browser automatically. Open to download a backup.'], export: ['Mixes one WAV on your computer. Nothing is uploaded.'], master: ['The level of everything together. Too full will clip.', '', 'Master'],
    addBacking: ['Replaces the current backing.'], addVocal: ['Up to 4, for harmonies and doubles.'], cut: ['Splits in two at the playhead. Click the clip where you want the cut first.', 'S'], undo: ['', UNDO], redo: ['', REDO], snap: ['Dragging sticks to the beat.'], zoomOut: ['', '−'], zoomIn: ['', '+'], latency: ['Fix takes that land late.'],
    track: [`Click to select. Double-click the name to rename. Scroll to make all tracks taller or shorter, ${ALT} + scroll to move the list.`, '', 'Track'], mute: ['Silences this track.'], solo: ['Hear only this track.'], arm: ['Recording goes to this track.'], vol: ['', '', 'Volume'], pan: ['Places the sound left or right.', '', 'Pan'], fx: ['Opens the effects for this track.'], removeTrack: ['Can be undone.'],
    heads: [`Scroll here to make all tracks taller or shorter. ${ALT} + scroll moves the list.`, 'Page Up / Page Down', 'Track height'], sizeRow: [`Drag to resize this track. Hold ${MOD} to resize all. Double-click to restore.`, '↑ ↓'], sizeHead: ['Drag to change the header width. Double-click to restore.', '← →'], sizeRack: ['Drag to change the panel height. Double-click to restore.', '↑ ↓'],
    ruler: ['Click to play from here.', '', 'Ruler'], clip: ['Drag to move, drag the edges to trim. The join between two takes moves both. Click, then press S to split there. Arrow keys switch clips. On a very short track, make it taller to see the gain knob.', 'Delete', 'Clip'], clipGain: ['Level going into the effects. Drag up or down, or scroll. Shift for fine steps, double-click for zero.', '↑ ↓'], clipMute: ['Silences this clip.'], clipSolo: ['Hear only this clip in the whole song. You can pick several.'], lane: ['Drop audio files here.', '', 'Timeline'],
    takes: ['Shows every take on this track so you can pick the best parts.', 'T'], takeLane: [`Drag across a part to use it in the result. Hold ${MOD} to snap to the beat. A click only moves the playhead. Darker parts are in use.`, 'Esc cancels', 'Take'], 'take-hear': ['Plays only this take, without effects. Press again to stop.'], 'take-swap': ['Click a clip in the result, then press this to use this take there.'], 'take-use': ['Uses this take everywhere it was recorded.'], 'take-drop': ['Parts used in the result stay. Can be undone until you close the page.'],
    rack: ['', 'E'], bypass: ['Hear the untreated voice to compare.'], toolPower: ['Off skips this tool.', '', 'On / off'], addTool: ['Sound runs from left to right.'], reset: ['Returns this tool to its defaults.'], removeTool: ['Can be undone.'], more: ['Shows advanced settings.'], graph: ['Drag the dots to adjust.', '', 'Live graph'], graphEq: ['Drag dots for frequency and gain, scroll for width. Double-click empty space to add a band, or a dot to turn it off. The spectrum shows during playback.', '', 'Spectrum and curve'], fxSlider: ['Hold Shift for fine control, double-click to reset. Once clicked, scroll or use the arrow keys.', '', 'Slider'], fxNum: ['Type a value, such as 3.6k, -12 or 4:1. Enter applies, Esc cancels.', '↑ ↓', 'Value'], fxListen: ['Hear only what is detected or removed. Monitoring only, never exported.', '', 'Listen'], fxLive: ['You are hearing live processing. Changes are immediate.', '', 'Live'], fxInput: ['Gain before the effects. Thresholds and meters refer to it.', '', 'Input gain'], fxAb: ['Keeps two settings to compare. Not kept after closing the page.', '', 'A/B compare'], fxKeys: ['Only corrects to the lit notes.', '', 'Notes allowed'], band: ['Pick a band, then adjust it.', '', 'Band'], fxDial: ['Drag up or down, hold Shift for fine control, double-click to reset. Once clicked, scroll or use the arrow keys.', '', 'Knob'], fxAuto: ['This setting follows its automation curve. Press to open the curve.', '', 'Automated'], send: ['How much of this track goes to the shared reverb, taken after volume and pan. Double-click to turn off.', '', 'Reverb send'], reverb: ['One space for the whole song. Each track decides how much to send.'], auto: ['Draw on the clips to change volume, pan, reverb or effects over time.', 'A'], autoLane: [`Click to add a point, drag to move, double-click to delete. Hold ${MOD} to ignore the beat grid, Shift for fine values.`, 'Delete', 'Automation curve'], autoPick: ['Which setting to draw on this track. Dots mark the ones with a curve.'], autoAdd: ['Adds a point at the playhead.'], autoClear: ['Removes this curve and keeps the value at the playhead. Can be undone.'], autoOpen: ['This track has automation. Press to open the curve.'], move: 'Drag to reorder.'
  }
};
const p = (d, more = '') => `<path d="${d}"/>${more}`;
// 圖示：24 格、線寬 1.8、圓頭，全部自己畫。
const SHAPES = {
  rewind: '<path d="M6 5v14"/><path class="f" d="M18.5 6v12L9 12z"/>', play: '<path class="f" d="M8 5.5v13l10.5-6.5z"/>', pause: '<path class="f" d="M7 5.5h3.4v13H7zM13.6 5.5H17v13h-3.4z"/>', stop: '<rect class="f" x="7" y="7" width="10" height="10" rx="1.5"/>', rec: '<circle class="f" cx="12" cy="12" r="6.5"/>',
  loop: p('M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19m-3-3 3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5m3 3-3-3 3-3'), metro: p('M9 3.5h6l3.5 17h-13zM7 15h10M12 15l5.5-9'),
  note: p('M9 17.5V5l10-2v12.5', '<circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>'), noteAdd: p('M12.5 16V4l5 2.5', '<circle cx="9.8" cy="16.5" r="2.7"/><path d="M3 7h5M5.5 4.5v5"/>'),
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>', micAdd: '<rect x="11" y="3" width="6" height="11" rx="3"/><path d="M7.5 11.5a6.5 6.5 0 0 0 13 0M14 18v3M2.5 6h5M5 3.5v5"/>',
  mics: '<rect x="5" y="5" width="5" height="9" rx="2.5"/><rect x="14" y="3" width="5" height="9" rx="2.5"/><path d="M7.5 17v3M16.5 15v5M4 20h16"/>',
  cut: '<circle cx="6" cy="7" r="2.7"/><circle cx="6" cy="17" r="2.7"/><path d="M8.3 8.6 20 17M8.3 15.4 20 7"/>', undo: p('M8.5 5 4 9.5 8.5 14M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3'), redo: p('M15.5 5 20 9.5 15.5 14M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3'),
  snap: p('M5 4h4.5v8a2.5 2.5 0 0 0 5 0V4H19v8a7 7 0 0 1-14 0zM5 8h4.5M14.5 8H19'), zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M7.5 10.5h6"/>', zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M7.5 10.5h6M10.5 7.5v6"/>',
  monitor: p('M4.5 15v-3a7.5 7.5 0 0 1 15 0v3', '<rect x="3.5" y="14" width="4" height="6" rx="1.5"/><rect x="16.5" y="14" width="4" height="6" rx="1.5"/><rect class="f" x="10.5" y="9.5" width="3" height="5.5" rx="1.5"/><path d="M12 17v2"/>'),
  latency: '<circle cx="12" cy="13.5" r="7"/><path d="M12 9.5v4l2.5 2M9.5 3h5"/>', mixer: p('M6 4v8m0 5v3M12 4v3m0 5v8M18 4v10m0 5v1M4 14.5h4M10 9.5h4M16 16.5h4'), back: p('M14.5 5.5 8 12l6.5 6.5'), next: p('M9.5 5.5 16 12l-6.5 6.5'), export: p('M12 4v11m-4.5-4.5L12 15l4.5-4.5M4.5 19.5h15'), help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 1.9M12 16.6v.1"/>',
  gear: p('M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8', '<circle cx="12" cy="12" r="6.2"/><circle cx="12" cy="12" r="2.2"/>'),
  mute: p('M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5'), solo: p('M4.5 15v-3a7.5 7.5 0 0 1 15 0v3', '<rect x="3.5" y="14" width="4" height="6" rx="1.5"/><rect x="16.5" y="14" width="4" height="6" rx="1.5"/>'),
  fx: '<path d="M6 4v5M6 14v6M12 4v9M12 18v2M18 4v2M18 11v9"/><circle cx="6" cy="11.5" r="2.3"/><circle cx="12" cy="15.5" r="2.3"/><circle cx="18" cy="8.5" r="2.3"/>', close: p('M6.5 6.5l11 11M17.5 6.5l-11 11'), up: p('M6 14.5l6-6 6 6'), wand: p('M4 20 14 10M17 3v4M15 5h4M19.5 11v3M18 12.5h3M9 4v3M7.5 5.5h3'),
  bypass: p('M3 12h4M17 12h4M7 12c2-7 8-7 10 0', '<path d="M7 17h10" stroke-dasharray="2 3"/>'), power: p('M12 3.5v8M7 6.5a7.5 7.5 0 1 0 10 0'), plus: p('M12 5v14M5 12h14'), reset: p('M5 12a7 7 0 1 0 2.3-5.2M5 4v4h4'), trash: p('M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13'), more: p('M5 7h14M5 12h14M5 17h14', '<circle class="f" cx="9" cy="7" r="1.8"/><circle class="f" cx="15" cy="12" r="1.8"/><circle class="f" cx="10" cy="17" r="1.8"/>'),
  auto: p('M3.5 17 9 9.5l5.5 4.5 6-9', '<circle class="f" cx="9" cy="9.5" r="2.2"/><circle class="f" cx="14.5" cy="14" r="2.2"/>'), reverb: p('M4 20V11l8-6 8 6v9M9 20v-5.5a3 3 0 0 1 6 0V20M2.5 20h19'), search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  takes: p('M4 6h16M4 12h9M4 18h6', '<path d="m13.5 17 2.5 2.5 4.5-5"/>'), check: p('m5 12.5 4.5 4.5L19 7.5'), swap: p('M7 4v13m-3.5-3.5L7 17l3.5-3.5M17 20V7m-3.5 3.5L17 7l3.5 3.5'),
  saved: p('M4 7.5C4 5.6 7.6 4 12 4s8 1.6 8 3.5S16.4 11 12 11 4 9.4 4 7.5zM4 7.5v9C4 18.4 7.6 20 12 20M20 7.5V11M14.5 17.5l2.3 2.3 4.2-4.3')
};
export const icon = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${SHAPES[n]}</svg>`;

// find(元素) 回傳 {title, sub, desc, key} 或 null。用 popover 才會蓋過對話框。
export function createHelp({find, onMode}) {
  const tip = document.createElement('div');
  tip.className = 'tip'; tip.id = 'helpTip'; tip.setAttribute('role', 'tooltip'); tip.popover = 'manual';
  document.body.append(tip);
  let on = false, target = null, wait = 0;
  const hide = () => { clearTimeout(wait); target?.removeAttribute('aria-describedby'); target?.classList.remove('help-at'); target = null; if (tip.matches(':popover-open')) tip.hidePopover(); };
  const line = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; };
  // brief：沒開說明時，停一下只告訴你名稱和快速鍵
  function show(el, x = null, brief = false) {
    if (el === target) return;
    hide();
    const h = el && find(el);
    if (!h || (brief && !h.key)) return;
    const head = document.createElement('div');
    head.append(line('b', h.title));
    if (h.sub) head.append(line('small', h.sub));
    if (h.key) head.append(line('kbd', h.key));
    tip.replaceChildren(head, ...(h.desc && !brief ? [line('p', h.desc)] : []));
    target = el; el.setAttribute('aria-describedby', tip.id); el.classList.add('help-at');
    tip.showPopover();
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, k = tip.offsetHeight, mid = r.width > 260 && x !== null ? x : r.left + r.width / 2;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, mid - w / 2))}px`;
    const below = Math.min(r.bottom, innerHeight) + 8;
    tip.style.top = `${below + k > innerHeight - 8 ? Math.max(8, r.top - k - 8) : below}px`;
  }
  const at = e => e.target.closest?.('[data-help]');
  const later = e => { const el = at(e); if (el && el === target) return; hide(); if (el?.matches('button')) wait = setTimeout(() => { if (el.isConnected) show(el, null, true); }, 400); };
  document.addEventListener('pointerover', e => { if (e.buttons) return; if (on) show(at(e), e.clientX); else if (e.pointerType === 'mouse') later(e); });
  document.addEventListener('pointerdown', hide);
  document.addEventListener('keydown', () => { if (!on) hide(); });
  document.documentElement.addEventListener('pointerleave', () => { if (!on) hide(); });
  document.addEventListener('focusin', e => { if (e.target.matches?.(':focus-visible')) { if (on) show(at(e)); else later(e); } });
  document.addEventListener('focusout', hide);
  document.addEventListener('keydown', e => { if (on && e.key === 'Escape' && !e.target.closest?.('input,select,dialog[open]')) set(false); });
  addEventListener('scroll', hide, true);
  // 重畫後原本指的元素不見了就收起來。
  new MutationObserver(() => { if (target && !target.isConnected) hide(); }).observe(document.body, {childList: true, subtree: true});
  function set(v) { on = v; hide(); document.body.classList.toggle('helping', on); onMode(on); }
  return {set, hide, get on() { return on; }};
}
