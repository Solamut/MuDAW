# 更新紀錄 / Changelog

## 雲間留聲閣 2027-01-01

- 效果器面板重做，排法參考 REAPER 內建效果器：每個參數都能直接輸入數字，有輸入、壓縮量和輸出錶，等化會顯示頻譜。
- 播放時轉參數馬上聽得到。降噪、去回音和修音比較重，仍然要等一下。
- 壓縮改成直接設定門檻和比例，新增拐點、RMS、提前量、偵測濾波、自動釋放、Wet／Dry 和只聽。等化新增帶阻、帶通和單段獨聽；殘響新增高切、寬度和 Wet／Dry；齒音可以選中心頻率。
- 每軌有看得到的「輸入增益」。新加的效果器，門檻和上限就是真的 dBFS。
- A/B 兩組設定比較、音量對齊的原音對照，都不會影響匯出。尺規橫著拖可以設定循環區間。
- 手機版重做，排法參考 BandLab：播放線固定在中間、底部一排走帶、混音畫面、全螢幕調效果器，也能切割和調整片段。
- 循環播放時改參數，每一圈從開頭就是新的聲音（降噪、去回音、修音仍要等），接點也不會停頓或啪一聲。
- 同一軌可以放好幾個同款效果器，各自設定，也能連設定一起複製。每軌最多 16 個。用到這個功能的專案，舊版網頁打不開。
- 新增自動化：按 A 或工具列的曲線圖示，在片段上畫線，讓音量、左右、殘響送出和多數效果器參數跟著時間變。降噪、去口水音、去回音和修音不開放。
- 新增整首共用的殘響空間：四種空間可以選，各軌自己決定送多少。分軌的 Post-Fader 會多一個「殘響回送」檔。
- 加效果器改成分類加清單，可以搜尋。效果鏈改成一款一張卡，主要的旋鈕直接轉，按「細調」才打開完整面板。排法參考 BandLab。
- 手機第一次按錄音，馬上就會詢問麥克風，不用等聲音引擎載入。
- iPhone 上點按鈕馬上就有反應，不再慢將近半秒。
- 手機的麥克風被擋住時，會寫出怎麼打開，也可以直接再試一次。
- 新增監聽自己：一按就在耳機聽到自己，按鈕上有音量條，含這軌的 EQ、壓縮和限幅，效果器不增加延遲。錄音設定裡可以測延遲，5 ms 以下通過，5 到 10 ms 勉強。錄下來的聲音不變。
- 新增低延遲模式，電腦預設開著，舊專案請重新按一次「自動量測」。監聽時會自動清掉積在瀏覽器裡的延遲。自動量測沒聽清楚時，不會再把原本的延遲改成 0。
- 用到自動化或殘響送出的專案，舊版網頁打不開。
- 舊專案打開後聲音不變。用到效果器的專案存檔後，舊版網頁打不開。

- The effects panel is rebuilt in the style of REAPER's stock effects: type any value, watch input, gain reduction and output meters, and see a spectrum in the EQ.
- Parameter changes are heard at once during playback. Noise reduction, de-room and pitch correction are heavier and still take a moment.
- The compressor now uses threshold and ratio directly, with knee, RMS, pre-comp, detector filters, auto release, wet/dry and listen. EQ gains notch, band pass and band solo; reverb gains a high cut, width and wet/dry; the de-esser has a center frequency.
- Each track shows its input gain. For newly added effects, thresholds and ceilings are true dBFS.
- Compare two settings with A/B, or the original at matched loudness. Neither affects the export. Drag on the ruler to set a loop.
- The phone layout is rebuilt in the style of BandLab: a centered playhead, a transport row, a mixer, a full-screen effect editor, and clip splitting and gain.
- Changes made while looping are heard from the very start of every pass (noise reduction, de-room and pitch correction still take a moment), and the loop point no longer pauses or clicks.
- A track can hold several of the same effect, each with its own settings, and an effect can be duplicated with its settings. Up to 16 per track. Projects that use this do not open in older versions of the site.
- New automation: press A or the curve button, then draw on the clips to change volume, pan, the reverb send and most effect settings over time. Noise reduction, de-click, de-room and pitch correction are not included.
- New shared reverb: pick one of four spaces and set how much each track sends. Post-Fader stems gain a "Reverb return" file.
- Adding an effect now opens a searchable list with categories. The chain shows one card per effect with its main knobs; Edit opens the full panel. The layout follows BandLab.
- On a phone, the first press of Record asks for the microphone right away.
- When a phone blocks the microphone, the page explains how to turn it on and offers a retry.
- Hear yourself as soon as you press the headphone button, which shows your level, with the track's EQ, compressor and limiter. They add no delay. Recording setup can test the delay: 5 ms or less passes and 5 to 10 ms is borderline. The recorded sound does not change.
- New low latency option, on by default on computers; press Measure once more in existing projects. Monitoring also clears delay that builds up inside the browser. A latency measurement that hears nothing no longer resets your offset to 0.
- Projects that use automation or the reverb send do not open in older versions of the site.
- Existing projects sound the same. Once saved, projects that use effects no longer open in older versions of the site.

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
