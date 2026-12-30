// SPDX-License-Identifier: AGPL-3.0-only
// 隱私說明。改做法（加統計、加下載、換主機）之前先改這裡和 SITE.updated。
// 依據：個人資料保護法第 8 條告知事項；GDPR 第 13 條。不寫「絕對」「100%」這類證明不了的話。
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const CF = 'https://www.cloudflare.com/privacypolicy/';
const link = u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`;

const PAGE = {
  'zh-TW': ({who, mail, day, src}) => [
    ['', [`更新日期：${day}`, '你的錄音和匯入的音檔留在你自己的裝置上。雲間留聲閣不用註冊，沒有分析工具，也沒有廣告。']],
    ['誰在營運', [`${who}（以下稱「我們」）。聯絡方式：${mail}`, '你來信時，我們只用你的信箱和信件內容來回覆與處理你的請求。信箱服務是 Google 的 Gmail。']],
    ['你的聲音和檔案', ['錄音、匯入的音檔、剪輯與效果設定，都在你的瀏覽器裡處理。', '這個網頁沒有上傳功能，我們收不到也看不到這些內容。', '匯出的混音和專案備份會下載到你的裝置，之後要傳給誰由你決定。備份檔含有完整的原始錄音，包括剪掉的部分。']],
    ['麥克風', ['只有在你按下錄音或量測延遲時，才會要求使用麥克風，停止後就關閉。', '你可以隨時在瀏覽器的網站設定裡收回權限。']],
    ['存在你瀏覽器裡的資料', ['為了讓你下次接著做，草稿（原始音檔、軌道名稱和設定）會自動存在這個瀏覽器的 IndexedDB。錄音進行中也會分段儲存，當機時可以救回。', '錄音室的程式不使用 Cookie。錄音室和沐玖 APP 在同一個網域，如果你登入過 APP，瀏覽器連線時可能會一併送出 APP 的 Cookie，錄音室不會讀取它。', '刪除方式：打開「本機資料」按「刪除本機資料」，或在瀏覽器裡清除本網站的資料（沐玖 APP 存在這個瀏覽器的資料也會一起清掉）。', '這些資料沒有另外加密。使用共用電腦時，用完請刪除。', '沐玖 APP 和錄音室在同一個網域，技術上能讀到這些資料，但我們沒有讓 APP 讀取或上傳它。', '瀏覽器可能在空間不足時清掉網站資料。Safari 在你一段時間沒來時也可能清除，無痕視窗關閉後資料就會消失。重要作品請下載專案備份。']],
    ['連線紀錄', ['本站放在 Cloudflare。任何網站被開啟時，主機服務都會收到 IP 位址、瀏覽器類型、請求的網址和時間。連線失敗時，瀏覽器也可能把錯誤回報給 Cloudflare。', `蒐集者：${who}，委由 Cloudflare, Inc. 處理。`, '目的：把網頁送到你的裝置、防止濫用、排除故障。', '類別：IP 位址等網路識別資料與連線紀錄。', '期間：依 Cloudflare 的保存政策。我們不另外匯出或保存。', '地區、對象與方式：由 Cloudflare 的全球網路自動化處理，可能在台灣以外。除法律要求外，我們不提供給其他人。', `Cloudflare 的做法：${link(CF)}`, '如果你不希望產生連線紀錄，可以不使用本站。']],
    ['你的權利', [`依個人資料保護法第 3 條，你可以請求查詢或閱覽、製給複製本、補充或更正、停止蒐集處理或利用，以及刪除。請聯絡 ${mail}。`, '我們無法取得你裝置裡的錄音，那部分請直接在瀏覽器裡刪除。']],
    ['歐盟與英國使用者', ['連線紀錄的處理依據是正當利益（GDPR 第 6 條第 1 項 f 款）：提供並保護網站。你另外有限制處理、反對處理的權利，也可以向所在地的資料保護機關申訴。資料可能傳輸到歐盟以外。', '草稿儲存是提供錄音室功能所必需。']],
    ['日本使用者', ['我們經手的個人情報僅限連線紀錄與你主動寄來的訊息，利用目的如上。']],
    ['原始碼', [`本站程式以 AGPL-3.0 公開，你可以自行檢查：${link(src)}`]],
    ['變更', ['做法改變時（例如加入伴奏下載），我們會先更新這一頁和日期。']]
  ],
  en: ({who, mail, day, src}) => [
    ['', [`Updated: ${day}`, 'Your recordings and imported files stay on your own device. The studio has no sign-up, no analytics and no advertising.']],
    ['Who runs this site', [`${who} ("we"). Contact: ${mail}`, 'If you email us, we use your address and message only to reply and handle your request. Our mailbox is hosted on Gmail by Google.']],
    ['Your voice and files', ['Recordings, imported audio, edits and effect settings are processed in your browser.', 'This page has no upload feature. We cannot receive or see that content.', 'Exported mixes and project backups are downloaded to your device, and you decide who gets them. A backup contains the full original recordings, including parts you trimmed away.']],
    ['Microphone', ['The microphone is requested only when you press Record or measure latency, and it is turned off when you stop.', "You can withdraw permission at any time in your browser's site settings."]],
    ['Data stored in your browser', ['So you can pick up where you left off, drafts (original audio, track names and settings) are saved automatically in this browser with IndexedDB. A take is also saved in pieces while you record, so it can be recovered after a crash.', 'The studio does not use cookies. It shares a domain with the Mujiu app, so if you have signed in there, your browser may send the app’s cookies along with a request. The studio does not read them.', "To delete it, open Local data and choose Delete local data, or clear this site's data in your browser (this also clears what the Mujiu app keeps in this browser).", 'This data is not separately encrypted. On a shared computer, delete it when you finish.', 'The Mujiu app shares this domain, so it could technically read this data, but we have not built it to read or upload it.', 'A browser may clear site data when space runs low. Safari may also clear it after you have been away for a while, and private windows lose it when closed. Download a project backup of anything important.']],
    ['Connection logs', ['This site is hosted on Cloudflare. As with any website, the host receives your IP address, browser type, the address requested and the time. If a connection fails, your browser may also report the error to Cloudflare.', `Controller: ${who}. Processor: Cloudflare, Inc.`, 'Purpose: delivering the page, preventing abuse and fixing faults.', 'Categories: network identifiers such as IP address, and connection logs.', "Retention: according to Cloudflare's policy. We do not export or keep separate copies.", "Where, who and how: processed automatically on Cloudflare's global network, possibly outside Taiwan. We do not give it to others unless the law requires it.", `Cloudflare's policy: ${link(CF)}`, 'If you do not want a connection log to exist, please do not use this site.']],
    ['Your rights', [`Under Article 3 of Taiwan's Personal Data Protection Act you may ask to see, copy, correct or delete your data, or to stop its collection, processing or use. Contact ${mail}.`, 'We cannot reach recordings on your device. Please delete those in your browser.']],
    ['Visitors in the EU and UK', ['Connection logs are processed on the basis of legitimate interests (GDPR Article 6(1)(f)): providing and protecting the site. You may also ask us to restrict processing, object to it, or complain to your local data protection authority. Data may be transferred outside the EU.', 'Storing drafts is strictly necessary for the studio to work.']],
    ['Visitors in Japan', ['The only personal information we handle is connection logs and messages you choose to send us, for the purposes above.']],
    ['Source code', [`This site is open source under AGPL-3.0, so you can check it yourself: ${link(src)}`]],
    ['Changes', ['If our practice changes, for example if backing-track downloads are added, we will update this page and its date first.']]
  ],
  ja: ({who, mail, day, src}) => [
    ['', [`更新日：${day}`, '録音と読み込んだ音声は、お使いの端末の中に残ります。録音室の利用に登録は不要で、アクセス解析も広告もありません。']],
    ['運営者', [`${who}（以下「私たち」）。連絡先：${mail}`, 'メールをいただいた場合、アドレスと内容は返信とご依頼への対応だけに使います。メールには Google の Gmail を使っています。']],
    ['音声とファイル', ['録音、読み込んだ音声、編集、エフェクト設定は、すべてブラウザの中で処理します。', 'このページにアップロード機能はありません。私たちが内容を受け取ることも見ることもありません。', '書き出したミックスとプロジェクトのバックアップは端末にダウンロードされ、誰に渡すかはご自身で決められます。バックアップには、切り取った部分も含む元の録音がすべて入ります。']],
    ['マイク', ['マイクの使用を求めるのは、録音または遅延測定を押したときだけです。停止するとマイクも切れます。', '許可はブラウザのサイト設定でいつでも取り消せます。']],
    ['ブラウザに保存されるデータ', ['続きから作業できるように、下書き（元の音声、トラック名、設定）をこのブラウザの IndexedDB に自動保存します。録音中も少しずつ保存し、異常終了しても復元できるようにしています。', '録音室のプログラムは Cookie を使いません。沐玖アプリと同じドメインにあるため、アプリにログインしたことがあると、接続時にアプリの Cookie も送られることがありますが、録音室は読み取りません。', '削除するには「端末内データ」を開いて「端末内データを削除」を押すか、ブラウザでこのサイトのデータを消去してください（沐玖アプリがこのブラウザに保存したデータも消えます）。', 'このデータは別途暗号化していません。共用のパソコンでは、使い終わったら削除してください。', '沐玖アプリは同じドメインにあるため、技術的にはこのデータを読み取れますが、アプリが読み取ったり送信したりする作りにはしていません。', '空き容量が足りないと、ブラウザがサイトのデータを消すことがあります。Safari ではしばらく訪問がない場合にも消えることがあり、プライベートウィンドウでは閉じると消えます。大切な作品はバックアップをダウンロードしてください。']],
    ['接続記録', ['本サイトは Cloudflare で配信しています。どのウェブサイトでも、開いたときに IP アドレス、ブラウザの種類、要求した URL、時刻がホスト側に届きます。接続に失敗したとき、ブラウザが Cloudflare にエラーを報告することもあります。', `取得者：${who}（処理の委託先：Cloudflare, Inc.）`, '目的：ページの配信、不正利用の防止、障害対応。', '種類：IP アドレスなどのネットワーク識別情報と接続記録。', '期間：Cloudflare の保存方針によります。私たちが別に書き出したり保存したりすることはありません。', '地域・提供先・方法：Cloudflare の世界各地のネットワークで自動処理され、台湾国外になる場合があります。法令で求められる場合を除き、ほかへ提供しません。', `Cloudflare の方針：${link(CF)}`, '接続記録を残したくない場合は、本サイトの利用をお控えください。']],
    ['あなたの権利', [`台湾の個人資料保護法第 3 条により、閲覧、複製、訂正、利用等の停止、削除を請求できます。連絡先：${mail}`, '端末内の録音に私たちはアクセスできません。ブラウザで直接削除してください。']],
    ['EU・英国の方へ', ['接続記録の処理は、サイトの提供と保護という正当な利益（GDPR 第 6 条 1 項 f）に基づきます。処理の制限や異議を申し立てる権利、お住まいの地域のデータ保護機関に苦情を申し立てる権利もあります。データは EU 域外に移転されることがあります。', '下書きの保存は、録音室の機能に必要なものです。']],
    ['日本の方へ', ['私たちが取り扱う個人情報は、接続記録とご自身が送った連絡だけです。利用目的は上記のとおりです。']],
    ['ソースコード', [`本サイトのプログラムは AGPL-3.0 で公開しており、ご自身で確認できます：${link(src)}`]],
    ['変更', ['伴奏のダウンロードを加えるなど扱いを変えるときは、先にこのページと日付を更新します。']]
  ]
};
export function privacyHtml(lang, site) {
  const todo = {'zh-TW': '【公開前待填】', en: '[to be filled in before launch]', ja: '【公開前に記入】'}[lang];
  const v = {who: esc(site.operator || todo), mail: esc(site.contact || todo), day: esc(site.updated), src: site.source};
  return PAGE[lang](v).map(([h, ps]) => (h ? `<h3>${esc(h)}</h3>` : '') + (ps.length > 2 ? `<ul>${ps.map(p => `<li>${p}</li>`).join('')}</ul>` : ps.map(p => `<p>${p}</p>`).join(''))).join('');
}
