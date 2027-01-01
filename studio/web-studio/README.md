# 雲間留聲閣：沐玖的錄音室

在瀏覽器裡錄歌、修聲音、匯出。1 軌伴奏加最多 4 軌人聲，每軌十款工具，有一鍵調聲、錄音中途存檔、專案備份，介面有繁體中文和英文。

錄音和草稿留在使用者的瀏覽器裡，這個網頁沒有上傳功能。多軌剪輯和細部調整建議用電腦的 Chrome 或 Edge；手機有自己的版面（`src/ui/mobile.mjs`），操作方式參考 BandLab：播放線固定在中間，底部一排走帶，效果器全螢幕調。

語言先看網址的 `?lang=`，再看上次在設定裡選的（存在 localStorage 的 `mujiu-studio-lang`），最後看瀏覽器；中文一律用繁體，其他語言用英文。

改自蘇白（Subaiyaya）的 [ScissorSound](https://github.com/Subaiyaya/scissorsound) 網頁翻唱錄音室。沒有使用原作者的插圖。

## 版面大小

| 要改什麼 | 怎麼做 |
|---|---|
| 所有音軌的高度 | 在音軌標頭上滾動，或按 Page Up／Page Down |
| 一軌的高度 | 拖那一軌標頭的下緣；按住 Ctrl（Mac 是 ⌘）拖是全部一起改 |
| 標頭寬度、調聲台高度 | 拖標頭右緣、調聲台上緣 |
| 捲動標頭 | Alt（Mac 是 ⌥）＋滾輪，或直接在時間軸上捲 |

音軌矮於 64 px 會收成一列，用滑鼠滑過片段也不出現增益小列，才拖得到片段；拉高就會回來。

收成一列時也沒有刪除鈕，要刪除先拉高。

分隔線可以按 Tab 選到：方向鍵調整，加 Shift 微調，Home／End 到最小／最大，Enter 恢復。雙擊分隔線恢復那一個，「設定」裡可以全部恢復。拖到一半按 Esc 取消。大小存在這個瀏覽器，不進專案，也不進復原。程式在 `src/ui/layout.mjs`。

可拖的邊界、Ctrl＋拖和 Page Up／Page Down 參考 REAPER。標頭上不按任何鍵就能縮放、雙擊恢復預設，是這裡自己的設計。

## 效果鏈

打開調聲台先看到總覽：一款一張卡，主要的旋鈕直接轉。點卡片上緣或「細調」進完整面板，左邊的「全部效果器」回來。手機沒有總覽，直接是完整面板。

「加入效果器」是左邊分類、右邊清單，點一列就加入並打開；搜尋會找全部的分類，中英文名稱都可以。排法參考 BandLab，沒有使用它的程式碼、圖像或文字。

## 效果器面板

| 操作 | 效果 |
|---|---|
| 數字框 | 直接輸入，看得懂 `3.6k`、`-inf`、`∞`、`4:1`。Enter 套用，Esc 取消，↑↓ 微調 |
| 滑桿 | Shift 微調，點兩下恢復預設；點過之後可以用滾輪 |
| 等化的圖 | 拖圓點調頻率和增益，滾輪調寬度，點空白處兩下加一段，點圓點兩下關掉 |
| 只聽／獨聽 | 聽偵測到或拿掉的聲音。只在播放時有效，不進專案，也不匯出 |
| 輸入 | 進效果器前的增益，見 [FORMAT.md](FORMAT.md) 的 `input` |
| A/B | 兩組設定來回換，關掉頁面就不留 |
| 聽原音 | 對照用，和處理後的音量對齊，不影響匯出 |
| 尺規 | 橫著拖是循環區間，點兩下取消 |

播放時，正在編輯的那軌由 `src/core/live.mjs` 即時處理，畫面會出現 LIVE。降噪、去回音和修音太重，不即時跑，排在它們前面的效果器也一樣。電腦太慢時會自動退回「先算播放位置附近」的方式。匯出永遠用 `render.mjs` 算好的整軌。

循環由播放執行緒跳圈，起點接在迄點的下一個樣本，接點前 5 ms 交叉淡化。即時處理不會重置：聲音照繞圈的順序一直餵進去，所以每圈開頭就是新設定，殘響和壓縮的狀態也會接到下一圈。增減效果器這類需要換核心的改動，舊的會繼續出聲，新的暖好才淡入。範圍沒對齊拍點時，節拍聲會在接點被切短。

參數名稱和分組在 `src/ui/fx-layout.mjs`。版面和參數參考 REAPER 內建的 ReaEQ、ReaComp 等效果器，沒有使用它的程式碼、圖像或文字，聲音也不同。同一款可以放好幾個（每軌最多 16 個效果器），畫面會加編號；「加入效果器」裡可以連設定一起複製。程式裡用 `keyOf()` 分辨，不要用 `id`。

## 自動化

按 A 或工具列的曲線圖示，曲線會疊在片段上，標頭的推桿換成參數選單。打開時片段不能拖，要剪接先關掉。做法參考 BandLab。

| 操作 | 效果 |
|---|---|
| 點空白處 | 加一點，可以接著拖 |
| 拖曳 | 移動。按住 Shift 微調數值；貼齊拍點打開時，按住 Ctrl（Mac 是 ⌘）不貼 |
| 點兩下、Delete | 刪除。最後一點刪掉後，留下那個值 |
| 方向鍵 | 移動選到的點，Shift 微調 |
| ＋ | 在播放線加一點，可以全程用鍵盤 |
| 垃圾桶 | 清除這條，留下播放線所在的值 |

- 可以畫：音量、左右、殘響送出，以及音量平衡、等化、齒音、壓縮、空間感、限幅的大部分參數。降噪、去口水音、去回音、修音，和會改變延遲或重建核心的參數不開放。
- 有曲線的推桿和旋鈕會鎖住，旁邊的「自動化」帶你去曲線。拉推桿不會錄成曲線。
- 點和點之間是畫面上的直線，第一點以前、最後一點以後維持不變。一條最多 1,000 點。
- 曲線跟著時間軸，移動或剪掉片段時不會跟著走；手機的「對拍」移動整軌時會一起移。
- 套一鍵調聲會換掉整條效果鏈，效果器的曲線也會不見（音量、左右、送出量的會留著），可以復原。

混音每 64 個樣本算一次值、中間走直線；效果器參數每 512 個樣本送一次（即時處理是 128）。格子對齊時間軸，所以播放、匯出和從中間開始算的結果一樣。程式在 `src/core/automation.mjs` 和 `src/ui/auto-lane.mjs`。

## 殘響空間

整首共用一條殘響回送，用的是「空間感」同一個核心，只出殘響聲。各軌的送出量在音量和左右之後取，所以推桿拉小，殘響也跟著小。核心第一次用到才下載。

從歌的中間開始播，聽不到前面留下的殘響；從頭播和匯出就有。單獨匯出一軌時不含殘響回送。

## 監聽自己

錄音鈕右邊的耳機圖示打開後，錄音時會在耳機聽到自己，含這軌的 EQ、壓縮和限幅。只給耳朵聽：錄下來的仍是乾聲，專案和匯出都不受影響。手機版沒有這個功能。

**延遲標準。** 量的是麥克風到耳機的總時間，三款效果器全開：

| 結果 | 標準 |
|---|---|
| 通過 | 5 ms 以下 |
| 勉強 | 5 到 10 ms |
| 沒有通過 | 超過 10 ms |

數字取自 [Shure 的說明](https://shure.com/en-US/insights/shure-whiteboard-digital-wireless-latency-explained)：入耳監聽建議 5 ms 以下，超過 10 ms 開始明顯，唱歌的人因為同時聽得到骨傳導，特別敏感。[Lester & Boley（AES 2007）](https://aes2.org/publications/elibrary-page/?id=14256)的實驗也顯示耳機比喇叭嚴格。每個人不一樣，這是建議值，不是保證。

**在自己的裝置上測。** 錄音設定 →「測試監聽延遲」，把耳機貼近麥克風。測試音從麥克風的位置進去，走完整條監聽，從耳機出來再被麥克風收回；先量一次沒有效果器的，才分得出是裝置慢還是效果器慢。沒聲音、破音、斷掉或聽到兩條聲音時不給數字。

- 三款效果器在同一格裡算完，加起來是 0 個樣本。壓縮的「提前」監聽時當成 0；限幅換成不看後面的版本（匯出用的要 5.5 ms），瞬間很大聲時音色會和成品不同。
- 其他效果器錄完才聽得到。這軌舊的錄音在監聽時先不出聲，才不會像回音。效果器的自動化曲線不套用。
- 伴奏和人聲相加之後還有一道保護，擋取樣峰值，關不掉。
- 剩下的延遲都在裝置和系統。「低延遲模式」會要求最小的緩衝，重新整理後生效，錄音對齊要重新量一次。
- 裝置一有變動，監聽就關掉，避免從喇叭放出來。監聽壞掉不影響錄音。
- **ASIO**：瀏覽器用不到。Windows 的 Chrome 收麥克風一定走系統共用模式，有些裝置不會通過；這時請用錄音介面的直接監聽。沒有照 OBS 的軟體監聽做，它在 macOS 會先存 90 ms 才播。

程式在 `src/core/monitor.mjs`、`src/audio/monitor.worklet.mjs`，量測在 `src/core/latency.mjs` 的 `assess`。

## 片段控制

點片段會選取它，播放線也跟到點的位置，再按 S 就從那裡剪開（播放中點片段只選取，S 從正在播的位置剪）。滑鼠停在按鈕上約半秒，會出現名稱和快速鍵；完整說明按「？」。

滑過聲音片段，左上角會出現增益旋鈕、靜音和獨奏。旋鈕上下拖，按 Shift 微調，點兩下歸零，停在上面也可以用滾輪或方向鍵。只用鍵盤時，按 Tab 到片段，方向鍵換片段，再按 Tab 到旋鈕。操作參考 REAPER，沒有使用它的程式碼。滑過才出現、滾輪調整，以及獨奏涵蓋整個專案，是這裡自己的設計。

## 多次錄音（take）與挑段落（comping）

在人聲軌同一段再錄一次，或匯入檔案蓋過去，舊的不會不見：兩次都收進這軌的清單，成品先用最新的那次。標頭會出現次數，按它或按 T 展開，每次錄音一列。

| 操作 | 效果 |
|---|---|
| 在某一列橫著刷 | 成品的那一段改用這次。不貼齊拍點，按住 Ctrl（Mac 是 ⌘）才貼。Esc 取消 |
| 在某一列點一下 | 只移動播放線 |
| ⇅ | 成品上選取的片段改用這次，可以全程用鍵盤 |
| ✓ | 這次錄到的範圍全部用它 |
| 耳機 | 只播這次的原音，沒有效果器，不改專案 |
| ✕ | 從清單拿掉，成品用到的留著 |
| 拖兩次錄音的接點 | 兩邊一起動，不會空掉。按住 Alt 只修一邊 |

- 深色是成品用到的部分；片段後來被移動過，對不上原位置，就改成虛線。
- 不同錄音的接點做 10 ms 等功率交叉淡化；同一次錄音剪開沒移動的接點直接接上，聽不出來。
- 只從清單拿掉的，關掉這一頁之前都可以復原；之後音檔會清掉。
- 有效果器時，響度校正看整軌的聲音，所以換 take 後，其他段落的音量可能有很小的變化。
- 收著的錄音會佔記憶體和空間。「本機資料」可以一次刪掉成品沒用到的，這個動作不能復原。
- 手機不收：重錄就是蓋掉。專案裡已經有的會保留，也會跟著對拍一起挪。

一次錄音一列、橫刷取段、拖接點參考 REAPER 的 fixed item lanes，沒有使用它的程式碼。REAPER 的多條 comp、重新同步和循環錄音分列，這裡沒有做。

## 分軌

匯出可以選立體聲混音（24-bit WAV）或分軌。分軌每軌一個 32-bit 浮點 WAV，48 kHz、等長、不經過主輸出限幅，包成一個 ZIP：

| 取點 | 內容 |
|---|---|
| Pre-FX | 剪輯和片段增益之後，效果器之前 |
| Pre-Fader | 效果器之後，音量與左右之前 |
| Post-Fader | 再加上音量與左右；有用到殘響送出時多一個「殘響回送」檔。全部相加等於限幅前的混音 |

聽不到的軌（靜音，或被獨奏排除）不匯出。手機可以只匯出一軌；整包估計超過 400 MB 時，只能一軌一軌匯出。

## 建置

在 `studio/` 執行，需要 Node.js 22 以上與 Emscripten 7.0.5（安裝方式見 [web/README.md](../web/README.md)）。

~~~bash
bash web/build.sh                                      # C++ 核心編成 build-web/*.wasm
node web-studio/build.mjs build-web web-studio/dist    # 產生 index.html 和 fx/（各有 .br 壓縮檔）
node web-studio/serve.mjs                              # 打開 http://localhost:8765/
~~~

## 測試

不出聲，也不碰真的麥克風。

~~~bash
node --test web-studio/tests/*.test.mjs                # 引擎、剪輯、片段控制、多次錄音、分軌、自動化、殘響送出、草稿、錄音日誌、備份、降噪
node web/compare.mjs hush-simd                         # 降噪的網頁版與原生版逐樣本比對
npm i --no-save playwright && npx playwright install chromium
node web-studio/tests/browser.mjs                      # 從匯入到匯出操作一遍
node web-studio/tests/browser-safety.mjs               # 當機、拔麥克風、空間滿、兩個分頁、匯出失敗
node web-studio/tests/ui.mjs                           # 折疊、說明、語言、效果器下載、裝置選擇、片段控制、分軌、版面大小、多次錄音
node web-studio/tests/fx.mjs                           # 加效果器、效果鏈、效果器面板、即時處理、自動化、殘響空間、輸入增益、原音對照、循環播放、同款效果器
node web-studio/tests/monitor.mjs                      # 監聽自己：有沒有聲音、延遲測試、換裝置就關、乾聲不變
node web-studio/tests/mobile.mjs                       # 手機版從錄音到匯出
~~~

## 部署

GitHub Actions 的 `studio` 流程在每次改動時編譯並測試。要發布，手動執行它並勾選 `deploy`。第一次之前要準備：

1. 沐玖 APP（MujiuApp 的 `vite.config.ts`）的 `navigateFallbackDenylist` 加上 `/^\/daw(?:[/?]|$)/` 並先部署，否則開過 APP 的人打開 `/daw` 會看到 APP 的畫面。
2. GitHub 建立 `production` 環境，放入 `CLOUDFLARE_API_TOKEN` 與 `CLOUDFLARE_ACCOUNT_ID`。token 除了 Workers Scripts: Edit，還要 `solamut.com` 的 Workers Routes: Edit。
3. 不要在 Cloudflare 對這個網域開 Web Analytics、Rocket Loader 或會放 Cookie 的機器人防護，隱私說明才會屬實。

正式網址是 `https://mujiu.solamut.com/daw/`。草稿跟著網域走，之後換網域，使用者會看不到舊草稿。錄音室和 APP 同網域，APP 的程式技術上讀得到錄音室的草稿，所以 APP 不要讀寫 `mujiu-studio` 這個 IndexedDB，也不要清空整個網域的資料。

R2 伴奏庫還沒接上。要加伴奏下載時，先改隱私說明，再放寬 `build.mjs` 的 `connect-src`。

## 檔案

- `src/core/`：不碰瀏覽器的部分。格式見 [FORMAT.md](FORMAT.md)
- `src/audio/`：播放與錄音的 AudioWorklet、背景運算
- `src/platform/browser.mjs`：唯一碰聲卡、麥克風、檔案、儲存的地方，見 [PLATFORM.md](PLATFORM.md)
- `src/ui/`：畫面、兩語文字、隱私說明、樣式與美術
- `dist/fx/`（建置產生）：一款效果器一個檔，第一次用到才從同一個網站下載，由瀏覽器核對雜湊；下載時有進度條，失敗會一直提示並自動重試。頁面的安全規則只放行正式網址的 `/daw/fx/`（換網址要改 `build.mjs` 的 `FX_LIVE`），沒加 `--release` 的建置只放行本機
- `../core/hush/`：降噪核心

## 授權

程式採 [AGPL-3.0-only](../LICENSE)，第三方聲明見 [NOTICE.txt](NOTICE.txt)。

**沐玖的名稱、標誌、立繪與舞台美術不在 AGPL 內**，除條款允許的直播、影片與縮圖外，不得下載後用於商業用途，完整條款見 [ART-LICENSE.md](ART-LICENSE.md)。散布修改版之前請換掉這些美術。

---

**English.** Mujiu's in-browser recording studio: one backing track, up to four vocal tracks, ten tools per track, a phone layout, microphone and playback device selection, in Traditional Chinese and English. Recordings stay in your browser. Effects download when first used. Based on ScissorSound by Subaiyaya, AGPL-3.0-only. Mujiu's name, logo and artwork are not covered by the AGPL and may not be downloaded for commercial use. See [ART-LICENSE.md](ART-LICENSE.md).
