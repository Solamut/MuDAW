// SPDX-License-Identifier: AGPL-3.0-only
// 加統計、加下載、換主機之前，先改這裡和 SITE.updated。
// 依據：個人資料保護法第 8 條；GDPR 第 13 條。不寫證明不了的話。
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const CF = 'https://www.cloudflare.com/privacypolicy/';
const link = u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`;

const PAGE = {
  'zh-TW': ({who, mail, day, src}) => [
    ['', [`更新日期：${day}`, '你的錄音和匯入的音檔留在你自己的裝置上。雲間留聲閣不用註冊，沒有分析工具，也沒有廣告。']],
    ['誰在營運', [`${who}（以下稱「我們」）。聯絡方式：${mail}`, '你來信時，我們只用你的信箱和信件內容來回覆與處理你的請求。信箱服務是 Google 的 Gmail。']],
    ['你的聲音和檔案', ['錄音、匯入的音檔、剪輯與效果設定，都在你的瀏覽器裡處理。', '這個網頁沒有上傳功能，我們收不到也看不到這些內容。', '匯出的混音和專案備份會下載到你的裝置，之後要傳給誰由你決定。手機上按「分享」時，檔案會交給你自己選的 App。備份檔含有完整的原始錄音，包括剪掉的部分。']],
    ['麥克風', ['只有在你按下錄音、監聽自己、量測或測試延遲，或在設定裡按「允許麥克風，列出裝置」時，才會要求使用麥克風。用完就關閉；監聽會一直用到你關掉它，聲音不會存下來。列出裝置時不會錄音。', '你可以隨時在瀏覽器的網站設定裡收回權限。']],
    ['存在你瀏覽器裡的資料', ['為了讓你下次接著做，草稿（原始音檔、軌道名稱和設定）會自動存在這個瀏覽器的 IndexedDB。錄音進行中也會分段儲存，當機時可以救回。', '你在設定裡選的語言會記在這個瀏覽器的 localStorage，只用來下次顯示同一種語言。你選的麥克風和播放裝置也一樣：只記瀏覽器給這個網站的裝置代號，不記裝置名稱。有沒有打開低延遲模式也會記住。', '錄音室的程式不使用 Cookie。錄音室和沐玖 APP 在同一個網域，如果你登入過 APP，瀏覽器連線時可能會一併送出 APP 的 Cookie，錄音室不會讀取它。', '刪除方式：打開「本機資料」按「刪除本機資料」，或在瀏覽器裡清除本網站的資料（沐玖 APP 存在這個瀏覽器的資料也會一起清掉）。', '這些資料沒有另外加密。使用共用電腦時，用完請刪除。', '沐玖 APP 和錄音室在同一個網域，技術上能讀到這些資料，但我們沒有讓 APP 讀取或上傳它。', '瀏覽器可能在空間不足時清掉網站資料。Safari 在你一段時間沒來時也可能清除，無痕視窗關閉後資料就會消失。重要作品請下載專案備份。']],
    ['連線紀錄', ['本站放在 Cloudflare。任何網站被開啟時，主機服務都會收到 IP 位址、瀏覽器類型、請求的網址和時間。連線失敗時，瀏覽器也可能把錯誤回報給 Cloudflare。', '效果器在你第一次用到時才從本站下載，所以連線紀錄也看得出下載了哪一款。下載時不會送出你的聲音或設定。', `蒐集者：${who}，委由 Cloudflare, Inc. 處理。`, '目的：把網頁送到你的裝置、防止濫用、排除故障。', '類別：IP 位址等網路識別資料與連線紀錄。', '期間：依 Cloudflare 的保存政策。我們不另外匯出或保存。', '地區、對象與方式：由 Cloudflare 的全球網路自動化處理，可能在台灣以外。除法律要求外，我們不提供給其他人。', `Cloudflare 的做法：${link(CF)}`, '如果你不希望產生連線紀錄，可以不使用本站。']],
    ['你的權利', [`依個人資料保護法第 3 條，你可以請求查詢或閱覽、製給複製本、補充或更正、停止蒐集處理或利用，以及刪除。請聯絡 ${mail}。`, '我們無法取得你裝置裡的錄音，那部分請直接在瀏覽器裡刪除。']],
    ['歐盟與英國使用者', ['連線紀錄的處理依據是正當利益（GDPR 第 6 條第 1 項 f 款）：提供並保護網站。你另外有限制處理、反對處理的權利，也可以向所在地的資料保護機關申訴。資料可能傳輸到歐盟以外。', '草稿、語言和裝置設定的儲存是提供錄音室功能所必需。']],
    ['日本使用者', ['我們經手的個人情報僅限連線紀錄與你主動寄來的訊息，利用目的如上。']],
    ['原始碼', [`本站程式以 AGPL-3.0 公開，你可以自行檢查：${link(src)}`]],
    ['變更', ['做法改變時（例如加入伴奏下載），我們會先更新這一頁和日期。']]
  ],
  en: ({who, mail, day, src}) => [
    ['', [`Updated: ${day}`, 'Your recordings and imported files stay on your own device. The studio has no sign-up, no analytics and no advertising.']],
    ['Who runs this site', [`${who} ("we"). Contact: ${mail}`, 'If you email us, we use your address and message only to reply and handle your request. Our mailbox is hosted on Gmail by Google.']],
    ['Your voice and files', ['Recordings, imported audio, edits and effect settings are processed in your browser.', 'This page has no upload feature. We cannot receive or see that content.', 'Exported mixes and project backups are downloaded to your device, and you decide who gets them. If you tap Share on a phone, the file goes to the app you pick. A backup contains the full original recordings, including parts you trimmed away.']],
    ['Microphone', ['The microphone is requested only when you press Record, turn on Hear myself, measure or test latency, or choose “Allow the mic to list devices” in Settings. It is turned off as soon as it is no longer needed. Hear myself keeps it on until you turn that off, and that sound is not saved. Listing devices does not record anything.', "You can withdraw permission at any time in your browser's site settings."]],
    ['Data stored in your browser', ['So you can pick up where you left off, drafts (original audio, track names and settings) are saved automatically in this browser with IndexedDB. A take is also saved in pieces while you record, so it can be recovered after a crash.', 'If you choose a language in Settings, it is kept in this browser with localStorage, only to show the same language next time. The microphone and playback device you choose are kept the same way: only the ID your browser gives this site, not the device name. Whether low latency is on is remembered too.', 'The studio does not use cookies. It shares a domain with the Mujiu app, so if you have signed in there, your browser may send the app’s cookies along with a request. The studio does not read them.', "To delete it, open Local data and choose Delete local data, or clear this site's data in your browser (this also clears what the Mujiu app keeps in this browser).", 'This data is not separately encrypted. On a shared computer, delete it when you finish.', 'The Mujiu app shares this domain, so it could technically read this data, but we have not built it to read or upload it.', 'A browser may clear site data when space runs low. Safari may also clear it after you have been away for a while, and private windows lose it when closed. Download a project backup of anything important.']],
    ['Connection logs', ['This site is hosted on Cloudflare. As with any website, the host receives your IP address, browser type, the address requested and the time. If a connection fails, your browser may also report the error to Cloudflare.', 'Each effect is downloaded from this site the first time you use it, so connection logs also show which effects were downloaded. Your audio and settings are not sent.', `Controller: ${who}. Processor: Cloudflare, Inc.`, 'Purpose: delivering the page, preventing abuse and fixing faults.', 'Categories: network identifiers such as IP address, and connection logs.', "Retention: according to Cloudflare's policy. We do not export or keep separate copies.", "Where, who and how: processed automatically on Cloudflare's global network, possibly outside Taiwan. We do not give it to others unless the law requires it.", `Cloudflare's policy: ${link(CF)}`, 'If you do not want a connection log to exist, please do not use this site.']],
    ['Your rights', [`Under Article 3 of Taiwan's Personal Data Protection Act you may ask to see, copy, correct or delete your data, or to stop its collection, processing or use. Contact ${mail}.`, 'We cannot reach recordings on your device. Please delete those in your browser.']],
    ['Visitors in the EU and UK', ['Connection logs are processed on the basis of legitimate interests (GDPR Article 6(1)(f)): providing and protecting the site. You may also ask us to restrict processing, object to it, or complain to your local data protection authority. Data may be transferred outside the EU.', 'Storing drafts and your language and device choices is strictly necessary for the studio to work as you asked.']],
    ['Visitors in Japan', ['The only personal information we handle is connection logs and messages you choose to send us, for the purposes above.']],
    ['Source code', [`This site is open source under AGPL-3.0, so you can check it yourself: ${link(src)}`]],
    ['Changes', ['If our practice changes, for example if backing-track downloads are added, we will update this page and its date first.']]
  ]
};
export function privacyHtml(lang, site) {
  const todo = {'zh-TW': '【公開前待填】', en: '[to be filled in before launch]'}[lang];
  const v = {who: esc(site.operator || todo), mail: esc(site.contact || todo), day: esc(site.updated), src: site.source};
  return PAGE[lang](v).map(([h, ps]) => (h ? `<h3>${esc(h)}</h3>` : '') + (ps.length > 2 ? `<ul>${ps.map(p => `<li>${p}</li>`).join('')}</ul>` : ps.map(p => `<p>${p}</p>`).join(''))).join('');
}
