# 更新紀錄 / Changelog

## 雲間留聲閣 2026-12-31

沐玖的網頁錄音室，跟下面的 ScissorSound 版號無關。

- 效果器架可以折疊，軌道區變大，背景改成簡單裝飾。點「？」後，滑過按鈕才會出現說明。
- 新增手機版面，可以錄音、匯入、一鍵調聲、對拍和匯出。
- 設定裡可以選麥克風、播放裝置和語言，下次打開會沿用。
- 效果器用到才下載，有進度條，失敗會自動重試。
- 臨時改用別的麥克風時，不會改到專案的延遲補償。
- 滑過聲音片段，左上角會出現增益旋鈕（進效果器之前的音量）、片段靜音和片段獨奏。
- 可以匯出分軌：Pre-FX、Pre-Fader 或 Post-Fader，每軌一個 32-bit 浮點 WAV，包成 ZIP。
- 音軌標頭、調聲台和每一軌的大小都可以拖拉調整；在音軌標頭上滾動，可以縮放所有音軌的高度。
- 點片段會把播放線移過去，再按 S 就從那裡剪開。滑鼠停在按鈕上，會出現它的快速鍵。
- 同一段錄很多次，每次都會留著。展開後橫著刷，就能從不同次挑出最好的段落拼成一條，接點自動交叉淡化。
- README 補上用到的開源程式，包括去口水音改寫自 Audacity。
- 這個 repo 的語言只留繁體中文和英文。
- 移除原專案的插圖，以及用到它們的官網、試用頁、Air Restorer、桌面程式和外掛原始碼。這些都還在上游的 ScissorSound。

Mujiu's web studio, versioned separately from ScissorSound below.

- The effects rack folds away, the tracks get more room, and the background is simpler. Help text appears on hover after you turn on "?".
- New phone layout for recording, importing, presets, timing and export.
- Choose your microphone, playback device and language in Settings. The studio remembers them.
- Effects download when first used, with a progress bar and automatic retries.
- Hover over a clip for a gain knob (level before effects), clip mute and clip solo.
- Export stems as Pre-FX, Pre-Fader or Post-Fader: one 32-bit float WAV per track, in a ZIP.
- Drag to resize the track headers, the effects panel and each track. Scroll over the track headers to change every track's height.
- Click a clip to move the playhead there, then press S to split. Rest the mouse on a button to see its shortcut.
- Recording the same part again keeps every take. Expand them and drag across the best parts to build one vocal, with automatic crossfades.
- The README now lists the open-source code used here, including the mouth-click remover adapted from Audacity.
- Using a different microphone for one take no longer changes the project's latency setting.
- This repo now keeps only Traditional Chinese and English.
- Removed the original project's drawings, along with the site, web demo, Air Restorer, desktop app and plug-in source that used them. They remain available in upstream ScissorSound.

## v1.1.0

這版主要更新 Pitch Magnet。Cover Cooker 和其他九款外掛跟 v1.0.0 一模一樣。

- Pitch Magnet 介面可以切繁中、簡中、英文、日文、韓文。
- 視窗可以拖拉縮放，也可以全螢幕，按 Esc 離開。
- 滑過旋鈕，畫面中間會用白話說它在做什麼。
- 直接拖移調或共振峰，移調開關會自己打開。
- 修正有些情況下重開專案，移調開關沒有照存檔還原。
- 修音的聲音和 10 ms 延遲沒有變，v1.0.0 的專案可以直接開。
- [網頁試用版](https://scissorsoundaudio.com/try/)上線了。五款效果器不用下載，打開瀏覽器就能玩。

This one is mostly about Pitch Magnet. Cover Cooker and the other nine plug-ins are identical to v1.0.0.

- Pitch Magnet now comes in English, Traditional Chinese, Simplified Chinese, Japanese and Korean.
- Drag to resize the window, or go fullscreen (Esc to leave).
- Hover over a knob and the middle of the window tells you what it does in plain words.
- Dragging Pitch or Formant turns the shift switch on for you.
- Fixed a case where the shift switch didn't come back the way you saved it.
- The sound and the 10 ms latency haven't changed. Projects from v1.0.0 open as they are.
- There's a [web version](https://scissorsoundaudio.com/try/?lang=en) now. Try five of the effects in your browser, no download.

## v1.0.0

第一個公開版本。Cover Cooker 和十款 VST3，Windows x64。

First public release. Cover Cooker and ten VST3 plug-ins for Windows x64.
