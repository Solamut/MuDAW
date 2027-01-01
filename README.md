<div align="center">

**繁體中文** · [English](README.en.md)

# 雲間留聲閣

想唱歌，打開網頁就能錄。<br>沐玖的線上錄音室：錄人聲、修聲音、匯出，一頁做完。免費，開源。

<p>
  <a href="https://mujiu.solamut.com/daw/"><img src="https://img.shields.io/badge/%E6%89%93%E9%96%8B-%E9%9B%B2%E9%96%93%E7%95%99%E8%81%B2%E9%96%A3-1C6E73?style=for-the-badge&labelColor=173A41" alt="打開雲間留聲閣"></a>
  <a href="#30-秒開始用"><img src="https://img.shields.io/badge/%E5%85%8D%E5%AE%89%E8%A3%9D-%E9%9B%BB%E8%85%A6%E8%88%87%E6%89%8B%E6%A9%9F-46656D?style=for-the-badge&labelColor=173A41" alt="免安裝，電腦與手機"></a>
  <a href="#工具總覽"><img src="https://img.shields.io/badge/%E5%8D%81%E6%AC%BE-%E4%BA%BA%E8%81%B2%E5%B7%A5%E5%85%B7-B98A3C?style=for-the-badge&labelColor=173A41" alt="十款人聲工具"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPLv3-453B76?style=for-the-badge&labelColor=173A41" alt="AGPLv3"></a>
</p>

<a href="https://mujiu.solamut.com/daw/"><img src="docs/images/mujiu/studio.png" width="100%" alt="雲間留聲閣的電腦版畫面：上面是伴奏和人聲的時間軸，下面是調聲工具"></a>

</div>

## 這是什麼

雲間留聲閣是 VTuber 沐玖的錄音室，誰都可以進來唱。放一首伴奏，戴上耳機，按錄音，唱完選一個情境，就能帶走一首歌。

工具都寫正式的功能名稱，例如等化、壓縮、限幅。看不懂的按右上角的「？」，滑鼠移過去就有說明。

聲音只在你的瀏覽器裡處理，這個網頁沒有上傳功能。

## 30 秒開始用

1. 打開[錄音室](https://mujiu.solamut.com/daw/)，不用安裝，也不用註冊。
2. 把伴奏拖進去，戴上耳機，按紅色的錄音鈕，允許使用麥克風。
3. 唱完選一個「一鍵調聲」，聽聽看，再按「匯出」。

手機也能錄，按鈕比較大、步驟比較少。要剪很多軌的話，建議用電腦的 Chrome 或 Edge。

草稿會自動存在瀏覽器裡，清掉網站資料就會不見。**重要的錄音，請到「本機資料」下載備份。**這版改了什麼，看[更新紀錄](CHANGELOG.md)。

## 工具總覽

每一軌都能掛這十款，用到才下載。

| 工具 | 一般叫什麼 | 什麼時候用 |
|:-:|---|---|
| <img src="studio/web-studio/src/ui/art/hush.svg" width="56" alt=""><br>**降噪** | Denoise | 錄到風扇、冷氣、電流聲這種一直都在的底噪。 |
| <img src="studio/web-studio/src/ui/art/click.svg" width="56" alt=""><br>**去口水音** | De-click | 嘴巴的啪搭聲，或噴麥的砰聲。 |
| <img src="studio/web-studio/src/ui/art/room.svg" width="56" alt=""><br>**去回音** | De-reverb | 房間空空的，聲音聽起來很遠。 |
| <img src="studio/web-studio/src/ui/art/magnet.svg" width="56" alt=""><br>**音準** | Pitch | 有幾個音飄掉了，帶回最近的音。 |
| <img src="studio/web-studio/src/ui/art/ride.svg" width="56" alt=""><br>**音量平衡** | Vocal Rider | 有幾句太小聲，有幾句太大聲。 |
| <img src="studio/web-studio/src/ui/art/eq.svg" width="56" alt=""><br>**等化** | EQ | 聲音悶、太尖，或鼻音很重。 |
| <img src="studio/web-studio/src/ui/art/ess.svg" width="56" alt=""><br>**齒音** | De-ess | ㄙ、ㄘ太刺耳。 |
| <img src="studio/web-studio/src/ui/art/glue.svg" width="56" alt=""><br>**壓縮** | Compressor | 大小聲差太多，想讓聲音更集中。 |
| <img src="studio/web-studio/src/ui/art/space.svg" width="56" alt=""><br>**空間感** | Reverb | 人聲太乾，加一點餘韻。 |
| <img src="studio/web-studio/src/ui/art/push.svg" width="56" alt=""><br>**限幅** | Limiter | 放在最後面，擋住太大聲的地方，不會爆音。 |

不想自己調，就用一鍵調聲：

| 情境 | 適合 |
|---|---|
| **雲間清唱** | 通透乾淨，帶一點空間 |
| **九天仙闕** | 寬廣殘響、清亮高音，古風和戲腔 |
| **雨夜高閣** | 溫暖貼耳，抒情和哄睡 |
| **鎮水降噪** | 只壓下底噪，音色不變 |

另外還有聲音悶、忽大忽小、齒音刺耳、房間回音、音有點飄，照你遇到的問題選。

## 打開長這樣

<table>
<tr>
<td width="68%"><img src="docs/images/mujiu/stems.png" alt="匯出視窗，可以選立體聲混音或分軌"><br>匯出立體聲 WAV，或每軌一個檔的分軌。分軌可選 Pre-FX、Pre-Fader、Post-Fader，方便交給混音師。</td>
<td width="32%"><img src="docs/images/mujiu/phone.png" alt="手機版畫面"><br>手機版：錄音、剪輯、混音、調效果器、匯出。</td>
</tr>
</table>

- **同一段錄很多次**：每次都會留著。按音軌上的數字展開，在喜歡的那次上面橫著刷，成品就換成那一段；接點會自動交叉淡化。
- **效果器真的能調**：每個參數都能輸入數字，播放時邊轉邊聽，有頻譜、輸入輸出和壓縮量的錶，也能和原音對照。
- **跟著時間變**：按 A 打開自動化，在片段上畫線，副歌大聲一點、句尾多一點殘響都可以，效果器參數也行。
- **整首同一個空間**：選一種殘響空間，各軌自己決定送多少。
- **一段一段調**：滑過聲音片段，左上角可以調進效果器之前的音量，也能只靜音或只聽這一段。
- **當掉也不怕**：邊錄邊存，錄到一半分頁關掉，下次打開可以救回來。
- **版面自己拉**：拖標頭右緣、調聲台上緣或每軌下緣調大小；在音軌標頭上滾動，所有軌一起變高變矮。
- **聽得到自己**：按錄音鈕右邊的耳機圖示，錄音時會在耳機聽到自己，含 EQ、壓縮和限幅。錄音設定裡可以測延遲有沒有低到聽不出來。
- **選裝置**：在設定選麥克風和播放裝置。
- **兩種語言**：繁體中文和英文，自動偵測，也可以自己選。

## 先講缺點

- 最多 1 軌伴奏加 4 軌人聲，一首最長 15 分鐘。
- 沒有殘響 send 和自動化。
- 監聽自己會不會慢，要看你的裝置。有些 Windows 電腦和所有藍牙耳機都會聽得出來，請先測一次；手機沒有這個功能。
- 真的麥克風、iPhone、Safari 和 Windows 還沒完整實測，請先錄一小段試試。
- 每次錄音都收著，會佔記憶體和空間；用不到的可以在「本機資料」刪掉。手機不會收，重錄就是蓋掉。
- Safari 和 Firefox 不能選播放裝置，會用系統預設的。Safari 約一週沒打開，可能會清掉草稿。
- 沒有內建伴奏，請用你有權使用的檔案。

壞掉或有想法，寫信到 solamut.studio@gmail.com 告訴我們。

## 給想自己動手的人

<details>
<summary><b>從原始碼建置</b></summary>

需要 Node.js 22 以上與 Emscripten 7.0.5。

~~~bash
git clone https://github.com/Solamut/MuDAW.git
cd MuDAW/studio
bash web/build.sh                                      # 效果器核心編成 WASM
node web-studio/build.mjs build-web web-studio/dist    # 產生網頁
node web-studio/serve.mjs                              # 打開 http://localhost:8765/
~~~

測試、部署和檔案說明在[開發說明](studio/web-studio/README.md)，專案檔格式在 [FORMAT.md](studio/web-studio/FORMAT.md)。

</details>

<details>
<summary><b>這個 repo 裡有什麼</b></summary>

- `studio/web-studio/`：雲間留聲閣，也就是線上這一版。
- `studio/core/`：十款工具的核心，用 C++ 寫成。
- `studio/web/`：把核心編成 WebAssembly，以及和原生版比對的測試。
- README 的截圖用 `node web-studio/tests/readme-shots.mjs` 重拍。

</details>

## 用到的開源程式

雲間留聲閣改自蘇白（Subaiyaya）的 [ScissorSound](https://github.com/Subaiyaya/scissorsound)（AGPL-3.0）。整個專案不是 Audacity 的修改版，但**去口水音改寫自 Audacity**。

| 工具 | 來源 | 授權 |
|---|---|---|
| 去口水音 | [Audacity 3.7.9](https://github.com/audacity/audacity/blob/Audacity-3.7.9/libraries/lib-builtin-effects/ClickRemovalBase.cpp) 的 `ClickRemovalBase.cpp`，Craig DeForest | GPL-2.0-or-later，採 GPLv3 |
| 等化 | [ZLEqualizer 1.4.2](https://github.com/ZL-Audio/ZLEqualizer)，zsliu98 | AGPLv3 |
| 去回音 | [NARA-WPE 0.0.11](https://github.com/fgnt/nara_wpe)，Paderborn University | MIT |
| 空間感 | [CloudSeedCore](https://github.com/GhostNoteAudio/CloudSeedCore)，Ghost Note Audio | MIT |
| 限幅 | [libebur128 1.2.6](https://github.com/jiixyj/libebur128)，Jan Kokemüller | MIT |

片段的音量旋鈕、靜音和獨奏，版面拖拉、多次錄音的挑選和效果器面板，參考了 REAPER 的操作方式；手機版參考了 BandLab。細節不完全相同，也沒有使用它們的程式碼。

每一項的來源、授權和改動，列在[來源與授權](THIRD_PARTY_NOTICES.md)。

## 授權

程式是 [AGPLv3](LICENSE)，可以用、可以改、可以傳給別人。改過的版本要散布，或架成網站給人用，程式碼也得公開。

**沐玖的名稱、標誌和美術不在 AGPL 內，保留所有權利**，不得用於商業用途。直播、影片和縮圖可以露出網站畫面，開營利也可以。散布你自己的修改版之前，請換掉名稱和美術。完整條款在[美術授權](studio/web-studio/ART-LICENSE.md)。

你錄的聲音是你的，我們不主張任何權利。
