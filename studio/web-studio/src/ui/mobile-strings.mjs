// SPDX-License-Identifier: AGPL-3.0-only
// 手機版才有的文字，其餘沿用 strings.mjs。兩種語言的欄位要一樣（tests/i18n.test.mjs 會檢查）。
export const MOBILE = {
  'zh-TW': {
    head: '戴上耳機，唱給我聽', local: '聲音只留在這支手機。', backing: '放進伴奏', vocal: '匯入人聲', record: '直接錄音',
    before: '原音', after: '調聲後', ab: '切換原音或調聲後', mix: '一鍵調聲', mixNone: '有人聲之後，點一下就能調好。', mixWho: '要調哪一軌', chain: '用到的工具，點一下開關',
    more: '更多', pan: '左右', timing: '對拍', earlier: '早一點', later: '晚一點', replace: '換檔案', clear: '清空這軌', seek: '播放位置',
    removed: '刪掉了。', took: '錄好了，按播放聽聽看。', recTitle: '準備錄音', recHead: '戴耳機錄，伴奏才不會收進去。', recOpen: '沒戴耳機（打開降噪與回音消除）', recInto: '錄到「{a}」，從 {b} 開始。', recStop: '停止',
    micTitle: '這裡開不了麥克風', micApp: '這個 App 裡的瀏覽器不給用麥克風。複製網址，貼到 Safari 或 Chrome 打開就能錄。', micDenied: '到瀏覽器的網站設定允許麥克風，再按一次錄音。', micNone: '找不到麥克風。關掉正在用麥克風的 App，再試一次。',
    copy: '複製網址', copied: '複製好了，貼到 Safari 或 Chrome。', ready: '封好了', readyMeta: '24-bit WAV・{a}・{b} MB', share: '分享或存到手機', download: '下載 WAV', saved: '開始下載了。找不到檔案的話，改用「分享或存到手機」。',
    saveApp: '這個 App 裡的瀏覽器可能存不了檔案。沒反應的話，改用 Safari 或 Chrome 打開。', shareFail: '分享沒有成功，改按「下載 WAV」。', long: '這首歌比較大，手機可能會變慢。先關掉其他分頁和 App。', old: '這個瀏覽器太舊，跑不動。請更新手機系統，或改用新版 Safari、Chrome。'
  },
  en: {
    head: 'Headphones on, sing for me', local: 'Audio stays on this phone.', backing: 'Add backing', vocal: 'Import vocal', record: 'Record now',
    before: 'Original', after: 'With effects', ab: 'Switch between original and effects', mix: 'One-tap sound', mixNone: 'Add a vocal, then tune it with one tap.', mixWho: 'Which vocal', chain: 'Tools in use. Tap to switch.',
    more: 'More', pan: 'Pan', timing: 'Timing', earlier: 'Earlier', later: 'Later', replace: 'Change file', clear: 'Clear track', seek: 'Playback position',
    removed: 'Deleted.', took: 'Got it. Press play to listen.', recTitle: 'Ready to record', recHead: 'Wear headphones so the backing stays out of your take.', recOpen: 'No headphones (use noise and echo reduction)', recInto: 'Recording to “{a}” from {b}.', recStop: 'Stop',
    micTitle: 'The mic is not available here', micApp: 'The browser inside this app cannot use the mic. Copy the link and open it in Safari or Chrome to record.', micDenied: 'Allow the microphone in your browser’s site settings, then press Record again.', micNone: 'No microphone found. Close other apps that use it and try again.',
    copy: 'Copy link', copied: 'Copied. Paste it into Safari or Chrome.', ready: 'Sealed', readyMeta: '24-bit WAV · {a} · {b} MB', share: 'Share or save', download: 'Download WAV', saved: 'Download started. If you cannot find the file, use Share or save.',
    saveApp: 'Browsers inside apps may not save files. If nothing happens, open this page in Safari or Chrome.', shareFail: 'Sharing did not work. Use Download WAV.', long: 'This song is large and may run slowly. Close other tabs and apps first.', old: 'This browser is too old. Update your phone or use a current Safari or Chrome.'
  }
};
