# 平台介面

畫面（`src/ui/`）、專案模型與復原（`src/core/`）都不直接碰瀏覽器的聲卡、麥克風、檔案、儲存。它們只透過一個 `platform` 物件。目前唯一的實作是 `src/platform/browser.mjs`；桌機版換一份實作就好，其他程式不用改。

```text
platform.audio
  start()                      開聲卡（48 kHz），載入播放與錄音兩個處理器
  toMixer(msg, transfer?)      送訊息給混音器：audio / remove / params / play / stop / probe
  onMixer(fn)                  收混音器訊息：started {ctx0} / meter / ended / stopped / probe-start / probe-end
  toRecorder(msg)              start / stop
  onRecorder(fn)               收錄音：first / chunk {first, data} / level / stopped
  openMic({processing})        開麥克風（預設關掉降噪、回音消除、自動音量）；失敗丟出 {code: denied|nomic|nosecure}。
                               回傳 {label, gone, outOk}：gone 是選好的那支不在、改開了 label 這支，錄之前要先問使用者；outOk 是聲音有沒有送到選好的裝置（null 表示還沒換完，先不要錄；'kept' 是換不過去、還在原本那個）。
                               被 closeMic() 取消丟 cancelled，開好前就斷線丟 micCut，聲卡沒恢復丟 audioBusy
  micReady()                   開始錄之前再問一次，會等聲卡恢復；回傳 ''、'audioBusy' 或 'micCut'
  closeMic()                   關麥克風；還在等授權或列裝置的也一起取消，晚到的串流直接關
  devices()                    可選的裝置 {inputs, outputs, named, canOut, chosen}；沒給過麥克風權限時 named 是 false
  askDevices()                 要一次麥克風權限來列出裝置，拿到就關掉
  choose('in'|'out', id)       換裝置並記住；'' 是系統預設。回傳 {used, saved, late}；late 表示等待時又選了別的，以後來那次為準
  onDevices(fn)                裝置接上或拔掉；{outLost} 表示正在用的播放裝置不見了
  micMissing()                 這裡根本沒有麥克風可用（例如別的 App 裡的瀏覽器）
  keepAwake(on)                錄音、匯出時別讓螢幕睡著（手機）
  guessMs()                    系統自己報的延遲（只當參考）
  onLost(fn)                   中途出事：mic（拔掉）／mute／unmute／audio（聲卡停了）／engine（處理器壞了）
platform.files
  pick({accept, multiple})     讓使用者選檔，回傳 File 陣列
  decode(file)                 解碼成 48 kHz 的 Float32Array[]
  save(name, bytes, type)      存檔（網頁是下載）；bytes 可以是片段陣列或 Blob，大檔不用先接成一整塊；type 預設 audio/wav，分軌給 application/zip
  shareable(name, bytes, type) 手機的系統分享面板：回傳可呼叫的函式，不支援就是 null
platform.language
  saved(), keep(id|null)       使用者選的介面語言（網頁存 localStorage）；keep 回傳有沒有存成功
  prefers()                    系統或瀏覽器的語言偏好，依順序
platform.storage
  open()                       回傳鍵值儲存 {get, put, del, keys}；不能用就丟錯（畫面會警告）
  persist(), estimate()
  lock({wait})                 同時只准一個分頁：true 拿到、false 別的分頁在用、null 做不到（畫面會提醒）
platform.renderer
  render({track, rate, audio, slots, gain, ref, limit, stale, progress})   套工具鏈，回傳 {audio, meters, latency, ...}；被新設定取代時丟出 {cancelled: true}
  core(id)                     單獨拿一款效果器的 WASM；第一次用到才下載，失敗丟出 {code: 'fx'}
  onLoading(fn)                下載進度 {done, total}；total 是 0 表示沒有在下載
  onOnline(fn)                 網路恢復（重試沒下載到的效果器）
  parallel                     同時最多算幾軌（依記憶體與核心數）
platform.shortLived            這個瀏覽器可能一週就清資料（Safari）
platform.forget()              清掉語言和裝置這些小設定（刪除本機資料時）
platform.reload()              重新載入
```

訊息內容的規格就是 `src/audio/mixer.worklet.mjs` 與 `recorder.worklet.mjs`。時間一律用**聲卡時鐘的樣本數**（`currentFrame`），播放與錄音共用同一個時鐘，錄音擺位置靠它（`core/latency.mjs` 的 `placeTake`）。
