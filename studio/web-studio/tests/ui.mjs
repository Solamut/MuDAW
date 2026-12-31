// SPDX-License-Identifier: AGPL-3.0-only
// 畫面本身的約定：時間軸最大、調聲台收合、說明模式、設定與語言。在 studio/ 執行：node web-studio/tests/ui.mjs
// README 教的本機伺服器也要送得出效果器（獨立跑一次真的指令）
import {spawn} from 'node:child_process';
import {launch, serve} from './browser-lib.mjs';
const site = await serve(), browser = await launch(), results = [], errors = [];
const check = (ok, what, detail = '') => { results.push(!!ok); console.log(`${ok ? '✔' : '✖'} ${what}${detail === '' ? '' : ` — ${detail}`}`); };
const open = async (c, url = site.url()) => { const p = await c.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(url); await p.waitForFunction(() => window.__studio); return p; };
const bare = site.url().replace(/lang=zh-TW&?/, '');
const tone = p => p.evaluate(async () => { const n = 48000 * 4, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), t = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0))); t(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); t(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); t(36, 'data'); v.setUint32(40, n * 2, true); for (let i = 0; i < n; ++i) v.setInt16(44 + i * 2, 9000 * Math.sin(i / 30), true); await window.__studio.importFiles([new File([b], 'a.wav')], window.__studio.project.tracks[1].id, 0); });

async function rack() {
  const c = await browser.newContext({viewport: {width: 1440, height: 900}}); let p = await open(c);
  await tone(p); await p.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev);
  const h = s => p.evaluate(s => document.querySelector(s).getBoundingClientRect().height, s), rev = () => p.evaluate(() => window.__studio.ui.rev);
  const r0 = await rev(); check(await h('.rack') < 50, '調聲台預設收著', String(await h('.rack')));
  await p.click('.th-row:nth-child(2) [data-act=fx]');
  check(await p.locator('#rackBody').isVisible() && await rev() === r0, '按音軌的調聲鈕：選軌並打開，不改專案');
  for (const [w, k] of [[1440, 900], [1366, 768], [1024, 600]]) { await p.setViewportSize({width: w, height: k}); const a = await h('.pool'), b = await h('.rack'); check(a > b && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), `${w}×${k}：打開調聲台，時間軸還是比較大`, `${a}／${b}`); }
  await p.waitForTimeout(100); await p.reload(); await p.waitForFunction(() => window.__studio);
  check(await p.locator('#rackBody').isVisible(), '重新整理後記得是打開的');
  await p.focus('.rack .preset-chip'); await p.keyboard.press('e'); check(await p.evaluate(() => document.activeElement.id) === 'btnRack', '收合後焦點回到展開鈕'); check(!await p.locator('#rackBody').isVisible() && await rev() === 0, '按 E 收起來，不改專案');
  // 錄音警告和存檔警告同時存在
  await p.evaluate(() => { const s = window.__studio; s.ui.alert = 'noInput'; s.ui.storage = 'full'; document.querySelector('[data-act=mute]').click(); });
  await p.evaluate(() => window.__studio.save()); await p.evaluate(() => { const s = window.__studio; s.ui.storage = 'full'; }); await p.click('#btnSettings'); await p.click('.seg label:has([value="zh-TW"])'); await p.click('#settingsClose');
  check(await p.locator('.storage-bar p').count() === 2, '兩種警告同時看得到');
  await c.close();
}
async function help() {
  const c = await browser.newContext({viewport: {width: 1280, height: 800}}), p = await open(c), tip = () => p.locator('#helpTip').isVisible();
  check(await p.locator('[title]').count() === 0, '平常沒有任何提示（連瀏覽器內建的也沒有）');
  await p.hover('#btnSnap'); await p.waitForTimeout(200); check(!await tip(), '沒按說明：滑過去什麼都不出現');
  await p.click('#btnHelp'); await p.hover('#btnSnap'); check(await tip() && (await p.textContent('#helpTip')).includes('貼齊'), '按了說明：滑過去出現', await p.textContent('#helpTip'));
  await p.hover('#btnRedo', {force: true}); check(await tip() && await p.locator('#btnRedo').isDisabled(), '不能按的按鈕也有說明', await p.textContent('#helpTip'));
  await p.mouse.move(700, 400); await p.focus('#btnUndo').catch(() => {}); await p.focus('#btnCut'); await p.keyboard.press('Tab'); check(await tip(), '用鍵盤移到也會出現');
  await p.click('#latChip'); await p.hover('#latRange'); check(await tip(), '對話框裡也能用'); await p.click('#latClose');
  await p.keyboard.press('Escape'); await p.hover('#btnSnap'); check(!await tip() && await p.getAttribute('#btnHelp', 'aria-pressed') === 'false', 'Esc 離開說明');
  const nameless = await p.evaluate(() => [...document.querySelectorAll('#shell button')].filter(b => b.offsetParent && !b.textContent.trim() && !b.getAttribute('aria-label')).map(b => b.id || b.className)); check(!nameless.length, '每個圖示都有名稱給螢幕閱讀器', nameless.join());
  await c.close();
}
async function language() {
  const lang = p => p.evaluate(() => [window.__studio.lang, localStorage.getItem('mujiu-studio-lang'), document.documentElement.lang].join());
  for (const [locale, want] of [['zh-TW', 'zh-TW,,zh-Hant-TW'], ['en-GB', 'en,,en'], ['ja-JP', 'en,,en'], ['zh-CN', 'zh-TW,,zh-Hant-TW']]) { const c = await browser.newContext({locale}), p = await open(c, bare); check(await lang(p) === want, `瀏覽器是 ${locale}`, await lang(p)); await c.close(); }
  const c = await browser.newContext({locale: 'zh-TW'}); let p = await open(c, bare);
  await p.click('#btnSettings'); check(await p.isChecked('[name=lang][value=auto]'), '沒選過：設定頁停在「自動」');
  await p.click('.seg label:has([value=en])'); check(await lang(p) === 'en,en,en' && (await p.textContent('#settingsDlg h2')) === 'Settings', '在設定頁改成英文：馬上換，存進 localStorage');
  await p.reload(); await p.waitForFunction(() => window.__studio); check(await lang(p) === 'en,en,en', '下次打開沿用');
  await p.click('#btnSettings'); check(await p.isChecked('[name=lang][value=en]'), '設定頁記得選的是英文');
  await p.click('.seg label:has([value=auto])'); check(await lang(p) === 'zh-TW,,zh-Hant-TW', '改回「自動」：清掉紀錄，跟著瀏覽器');
  const q = await open(await browser.newContext({locale: 'zh-TW'})); await q.click('#btnSettings'); await q.click('.seg label:has([value=en])'); await q.reload(); await q.waitForFunction(() => window.__studio); check(await lang(q) === 'en,en,en', '網址帶 ?lang= 時，自己選的也會記住'); await q.context().close();
  await c.close();
  // localStorage 被鎖：這次還是會換，並說明不會記住
  const c2 = await browser.newContext({locale: 'zh-TW'}); await c2.addInitScript(() => Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('no', 'SecurityError'); }})); p = await open(c2, bare);
  await p.click('#btnSettings'); await p.click('.seg label:has([value=en])'); check(await p.evaluate(() => window.__studio.lang) === 'en' && await p.isVisible('#toast'), '存不了設定：照樣換語言並說明', await p.textContent('#toast')); await c2.close();
}
async function calm() {
  const c = await browser.newContext({reducedMotion: 'reduce'}), p = await open(c, site.url('&loopback=0')); await tone(p); await p.click('#btnPlay'); await p.waitForTimeout(600);
  check(!Number(await p.evaluate(() => document.getElementById('water').style.getPropertyValue('--water') || 0)), '減少動態：水面不動'); await c.close();
}
// 效果器用到才下載，下載不到時說清楚並自動再試
async function effects() {
  const own = await serve(); own.unref(); const c = await browser.newContext({viewport: {width: 1440, height: 900}}), p = await open(c, own.url()), got = () => own.hits.filter(h => h.includes('/fx/')).map(h => h.match(/fx\/(\w+)-/)[1]);
  await tone(p); await p.click('.th-row:nth-child(2) .th-name'); await p.waitForTimeout(500);
  check(!got().length, '打開和匯入聲音：一款效果器都沒下載');
  await p.click('#btnRack');
  const add = id => p.evaluate(id => { const s = window.__studio; s.addTool(s.project.tracks[1].id, id); }, id), done = () => p.waitForFunction(() => { const s = window.__studio, t = s.project.tracks[1]; return !s.engine.jobs.has(t.id) && s.engine.result(t.id)?.tools?.length !== 0; }, null, {timeout: 20000});
  await add('glue'); await p.waitForTimeout(300); await done();
  check(got().join() === 'glue', '加一款：只下載那一款', got().join());
  await p.evaluate(() => window.__studio.doc.change('k', q => { q.tracks[1].chain[0].values.amount = 20; })); await p.waitForTimeout(400); await done();
  check(got().join() === 'glue', '改參數不會重新下載');
  own.down = true; const before = await p.evaluate(() => window.__studio.engine.current.get(window.__studio.project.tracks[1].id));
  await add('eq'); const said = await p.waitForFunction(() => /沒有下載成功.*上一版/.test(document.querySelector('.storage-bar')?.textContent ?? ''), null, {timeout: 15000}).then(() => true, () => false);
  check(said && await p.evaluate(() => window.__studio.engine.current.get(window.__studio.project.tracks[1].id)) === before, '下載不到：說明原因，聲音維持上一版，警告留著', await p.textContent('.storage-bar'));
  await p.click('#btnExport'); await p.click('#exportGo'); const no = await p.waitForFunction(() => /沒有下載成功/.test(document.getElementById('exportStatus').textContent), null, {timeout: 15000}).then(() => true, () => false);
  check(no && await p.isEnabled('#exportGo'), '這時匯出：不會偷偷少一款，會說明'); await p.click('#exportClose');
  own.down = false; await p.click('.storage-bar button');
  check(await p.waitForFunction(b => window.__studio.engine.current.get(window.__studio.project.tracks[1].id) !== b, before, {timeout: 15000}).then(() => true, () => false) && await p.evaluate(() => window.__studio.engine.parallel) >= 1, '按重試：補下載並處理好') ; check(await p.locator('.storage-bar').count() === 0, '補好之後警告收掉');
  await p.click('#btnRack'); await p.click('#btnRack'); await p.click('.tool-sticker[data-tool=eq]'); check(await p.waitForFunction(() => window.__studio.ui.curve?.length > 100, null, {timeout: 10000}).then(() => true, () => false), 'EQ 曲線照樣用真的核心量');
  await p.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev); await p.keyboard.press('e'); await p.waitForTimeout(200); await p.reload(); await p.waitForFunction(() => window.__studio); await p.waitForTimeout(300); const folded = await p.evaluate(() => !!window.__studio.ui.curve); await p.click('#btnRack');
  check(!folded && await p.waitForFunction(() => window.__studio.ui.curve?.length > 100, null, {timeout: 8000}).then(() => true, () => false), '收著時不量 EQ 曲線，打開面板才量');
  // 舊草稿、沒快取、下載不到：說這軌沒聲音；不算當機；網路回來自動好
  own.down = true; await p.reload(); await p.waitForFunction(() => window.__studio); await p.waitForFunction(() => /暫時沒有聲音/.test(document.querySelector('.storage-bar')?.textContent ?? ''), null, {timeout: 15000}).then(() => check(true, '重開舊草稿但下載不到：說明這軌暫時沒聲音'), () => check(false, '重開舊草稿但下載不到：說明這軌暫時沒聲音'));
  check(await p.evaluate(async () => await window.__studio.store.kv.get('boot') === undefined), '下載失敗不算進當機次數'); own.down = false; await p.evaluate(() => window.dispatchEvent(new Event('online')));
  check(await p.waitForFunction(() => window.__studio.engine.result(window.__studio.project.tracks[1].id) && !document.querySelector('.storage-bar'), null, {timeout: 15000}).then(() => true, () => false), '網路恢復：自動補好');
  // 下載很慢時一直重新整理：不是當機
  await p.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev); own.slow = 8000; const boots = []; for (let k = 0; k < 4; ++k) { await p.reload(); await p.waitForFunction(() => window.__studio); await p.waitForTimeout(300); boots.push(await p.evaluate(async () => [await window.__studio.store.kv.get('boot'), window.__studio.ui.held].join('/'))); } own.slow = 0;
  check(boots.every(x => /^0?\/(false)?$/.test(x)), '下載中連續重新整理四次：不算當機', boots.join()); await p.reload(); await p.waitForFunction(() => window.__studio?.engine.result(window.__studio.project.tracks[1].id), null, {timeout: 15000});
  // 慢的下載失敗時，已經換成別的設定：不能動到新工作的狀態
  const race = await p.evaluate(async () => { const s = window.__studio, r = s.platform.renderer, old = r.render, seen = [], on = s.engine.onState, id = s.project.tracks[1].id; let blow; s.engine.onState = (i, st) => { seen.push(st); on(i, st); };
    r.render = a => a.slots.some(x => x.id === 'push') ? new Promise((_, no) => { blow = () => no(Object.assign(new Error('fx'), {code: 'fx'})); }) : old.call(r, a);
    s.addTool(id, 'push'); await new Promise(x => setTimeout(x, 300)); s.doc.change('k', p => { p.tracks[1].chain = p.tracks[1].chain.filter(x => x.id !== 'push'); p.tracks[1].chain[0].values.amount = 61; }); await new Promise(x => setTimeout(x, 200)); blow(); await new Promise(x => setTimeout(x, 1500)); r.render = old; s.engine.onState = on; return seen.some(x => x.error); });
  check(!race, '過期的下載失敗不會蓋掉新工作的狀態');
  // 只放行 fx/ 資料夾
  check(await p.evaluate(() => new Promise(r => { const x = document.createElement('script'); x.src = '/other.js'; x.onload = () => r(false); x.onerror = () => r(true); document.addEventListener('securitypolicyviolation', () => r(true)); document.head.append(x); })) && !own.hits.some(h => h.includes('other.js')), '同網域的其他程式照樣擋掉，連請求都沒送出');
  // 內容被換掉：瀏覽器核對雜湊，不執行
  const q = await c.newPage(); await q.route('**/fx/*', r => r.fulfill({contentType: 'text/javascript', body: 'window.__evil = 1'})); await p.close({runBeforeUnload: false}); await q.goto(own.url()); await q.waitForFunction(() => window.__studio?.project); await q.evaluate(() => window.__studio.platform.renderer.core('hush').catch(() => {}));
  check(await q.evaluate(() => window.__evil === undefined), '效果器內容和雜湊不符：不執行');
  await c.close(); own.close();
}
// 假裝置：Chromium 會給幾支假麥克風和假喇叭
// README 教的本機伺服器：首頁和效果器都要送得出來
async function local() {
  const port = 20000 + Math.floor(Math.random() * 20000), child = spawn(process.execPath, ['web-studio/serve.mjs'], {env: {...process.env, PORT: port}});
  try {
    await new Promise(r => child.stdout.once('data', r)); const p = await open(await browser.newContext(), `http://localhost:${port}/?mute&lang=zh-TW`);
    await tone(p); await p.evaluate(() => { const s = window.__studio; s.addTool(s.project.tracks[1].id, 'eq'); });
    check(await p.waitForFunction(() => window.__studio.engine.result(window.__studio.project.tracks[1].id)?.meters?.eq && performance.getEntriesByType('resource').some(x => /\/fx\/eq-/.test(x.name)), null, {timeout: 15000}).then(() => true, () => false), 'README 的本機伺服器：效果器載得到'); check((await fetch(`http://localhost:${port}/fx/../build.mjs`)).status === 404 && (await fetch(`http://localhost:${port}/fx/no.js`)).status === 404, '本機伺服器只送首頁和效果器'); await p.context().close();
  } finally { child.kill(); }
}
// 下載效果器時看得到進度條；下載完、失敗都要收掉
async function loading() {
  for (const phone of [false, true]) {
    const own = await serve(); own.unref(); own.slow = 900; const c = await browser.newContext(phone ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 2} : {viewport: {width: 1440, height: 900}}), p = await open(c, own.url()), who = phone ? '手機' : '電腦', bar = p.locator('#fxLoad');
    await tone(p); check(!await bar.isVisible(), `${who}：沒在下載時沒有進度條`);
    if (phone) await p.tap('.m-chips [data-id=cloud]'); else { await p.click('#btnRack'); await p.click('[data-preset=cloud]'); }
    await p.waitForFunction(() => /／\s*\d/.test(document.getElementById('fxLoad').textContent) && !document.getElementById('fxLoad').hidden, null, {timeout: 5000}).catch(() => {}); const text = await bar.textContent();
    check(await bar.isVisible() && /下載效果器 \d／\d/.test(text), `${who}：一鍵調聲時顯示下載了幾款`, text); await p.screenshot({path: `web-studio/dist/shots-load${phone ? '-m' : ''}.png`});
    await bar.waitFor({state: 'hidden', timeout: 15000}).catch(() => {}); check(!await bar.isVisible(), `${who}：下載完就收掉`);
    own.slow = 4000; await p.evaluate(() => { const s = window.__studio; s.addTool(s.project.tracks[1].id, 'hush'); }); await bar.waitFor({timeout: 5000}).catch(() => {});
    check(await bar.isVisible() && await p.evaluate(() => document.getElementById('fxLoad').classList.contains('one')), `${who}：只下載一款也看得到`, await bar.textContent());
    // 剛掛上就匯出：進度條要在匯出視窗裡
    if (phone) await p.tap('[data-act=export]'); else { await p.click('#btnExport'); await p.click('#exportGo'); }
    const inside = await p.waitForFunction(m => /下載效果器/.test(document.querySelector(m ? '.m-dlg[open] #mExp' : '#exportDlg[open] #fxLoad:not([hidden])')?.textContent ?? ''), phone, {timeout: 5000}).then(() => true, () => false); check(inside, `${who}：匯出時在視窗裡看得到下載進度`); if (phone) check(await p.evaluate(() => document.getElementById('mExpBar').getBoundingClientRect().width > 20), '手機：匯出時的進度條看得出在動'); await p.screenshot({path: `web-studio/dist/shots-load-exp${phone ? '-m' : ''}.png`});
    await p.evaluate(() => document.querySelector('dialog[open]').close()); await p.waitForFunction(() => !window.__studio.ui.exporting, null, {timeout: 15000}); await bar.waitFor({state: 'hidden', timeout: 15000}).catch(() => {}); own.slow = 900;
    own.down = true; await p.evaluate(() => { const s = window.__studio; s.addTool(s.project.tracks[1].id, 'room'); }); await bar.waitFor({timeout: 5000}).catch(() => {}); await bar.waitFor({state: 'hidden', timeout: 15000}).catch(() => {});
    check(!await bar.isVisible() && /沒有下載成功/.test(await p.textContent(phone ? '.m-warn' : '.storage-bar')), `${who}：下載失敗就收掉，換成警告和重試鈕`);
    await c.close(); own.close();
  }
}
async function devices() {
  const c = await browser.newContext({viewport: {width: 1280, height: 800}});
  await c.addInitScript(() => { const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__asked = []; window.__streams = []; navigator.mediaDevices.getUserMedia = async q => { window.__asked.push(q.audio?.deviceId?.exact ?? ''); const s = await g(q); window.__streams.push(s); return s; };
    const AC = window.AudioContext; window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__ac = this; } }; });
  let p = await open(c);
  await p.click('#btnSettings'); if (await p.isVisible('#devAsk')) await p.click('#devAsk'); await p.waitForFunction(() => document.querySelectorAll('#devIn option').length > 1, null, {timeout: 8000});
  const ids = s => p.evaluate(s => [...document.querySelectorAll(`${s} option`)].map(o => o.value), s), mic = (await ids('#devIn')).at(-1), out = (await ids('#devOut')).at(-1);
  check(mic && out, '設定頁列出麥克風和播放裝置', (await p.locator('#devIn option').allTextContents()).concat(await p.locator('#devOut option').allTextContents()).join('／'));
  check(await p.evaluate(() => window.__streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))), '列出裝置後麥克風馬上關掉');
  await p.selectOption('#devIn', mic); await p.selectOption('#devOut', out); await p.waitForTimeout(200);
  check(/重新量/.test(await p.textContent('#devNote')), '換裝置後提醒重新量延遲', await p.textContent('#devNote')); await p.screenshot({path: 'web-studio/dist/shots-settings.png'}); await p.click('#settingsClose');
  await p.evaluate(() => { window.__asked = []; window.__studio.doc.change('t', q => { q.countIn = 0; q.metronome = false; }); });
  const lost = () => p.evaluate(() => window.__studio.ui.alert);
  await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 8000}); await p.waitForTimeout(1200);
  check(await p.evaluate(m => window.__asked.join() === m && window.__streams.at(-1).getAudioTracks()[0].getSettings().deviceId === m, mic), '錄音真的用選好的麥克風');
  check(await p.evaluate(() => window.__ac.sinkId) === out && !!await p.evaluate(() => window.__studio.ui.rec), '聲音送到選好的播放裝置，錄音沒有被打斷', await lost());
  await p.click('#btnSettings'); await p.waitForTimeout(150); check(await p.isDisabled('#devIn') && await p.isDisabled('#devOut'), '錄音中不能換裝置'); await p.click('#settingsClose');
  await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1 && window.__studio.ui.savedRev === window.__studio.ui.rev, null, {timeout: 10000});
  // 播放中換裝置：不停
  await p.evaluate(() => { window.__studio.ui.pos = 0; }); await p.click('#btnPlay'); await p.waitForTimeout(150); await p.evaluate(() => window.__studio.platform.audio.choose('out', '')); await p.waitForTimeout(250);
  check(await p.evaluate(() => window.__ac.state === 'running' && !window.__ac.sinkId && window.__studio.ui.alert === ''), '播放中換裝置：不會當成斷線'); await p.evaluate(o => window.__studio.platform.audio.choose('out', o), out);
  await p.reload(); await p.waitForFunction(() => window.__studio); await p.click('#btnSettings'); await p.waitForFunction(m => document.getElementById('devIn').value === m, mic, {timeout: 5000}).catch(() => {});
  check(await p.inputValue('#devIn') === mic && await p.inputValue('#devOut') === out, '下次打開沿用選好的裝置'); await p.click('#settingsClose');
  // 選過的麥克風不見了：改用預設並告知
  await p.evaluate(() => { localStorage.setItem('mujiu-studio-mic', 'gone'); }); await p.reload(); await p.waitForFunction(() => window.__studio); await p.click('#btnRec'); await p.waitForSelector('#askDlg[open]', {timeout: 8000});
  check(!await p.evaluate(() => window.__studio.ui.rec) && /沒接上/.test(await p.textContent('#askTitle')), '選過的麥克風沒接上：先問要不要改用別支，答應才錄', await p.textContent('#askBody')); await p.click('#askNo'); await p.waitForTimeout(200); check(!await p.evaluate(() => window.__studio.ui.rec || window.__studio.ui.arming), '說不要：不錄，麥克風關掉');
  await p.click('#btnRec'); await p.waitForSelector('#askDlg[open]'); await p.click('#askYes'); await p.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 8000});
  await p.waitForTimeout(500); await p.click('#btnRec'); await p.waitForFunction(() => !window.__studio.ui.rec);
  // 延遲授權，途中換另一支：錄到的是後來選的
  const inputs = await p.evaluate(async () => (await window.__studio.platform.audio.devices()).inputs.map(d => d.id)), swap = await p.evaluate(async ([a, b]) => { const au = window.__studio.platform.audio, md = navigator.mediaDevices, g = md.getUserMedia; let first = true; md.getUserMedia = async q => { if (first) { first = false; await new Promise(r => setTimeout(r, 400)); } return g.call(md, q); }; await au.choose('in', a); const p = au.openMic({}); setTimeout(() => au.choose('in', b), 100); await p; const used = window.__streams.at(-1).getAudioTracks()[0].getSettings().deviceId; const live = window.__streams.filter(s => s.getTracks().some(t => t.readyState === 'live')).length; au.closeMic(); md.getUserMedia = g; return [used === b, live]; }, inputs);
  check(swap[0] && swap[1] === 1, '等授權時換另一支：用後來選的，舊的那支關掉', swap.join());
  // 連著換播放裝置
  const outs = await p.evaluate(async () => { const au = window.__studio.platform.audio, o = (await au.devices()).outputs.map(d => d.id), ac = window.__ac, s = ac.setSinkId.bind(ac); let n = 0; ac.setSinkId = async id => { if (!n++) await new Promise(r => setTimeout(r, 300)); return s(id); }; const rs = [au.choose('out', o[0]), au.choose('out', o[1])]; await Promise.all(rs); const one = ac.sinkId === o[1]; n = 0; await Promise.all([au.choose('out', o[0]), au.choose('out', '')]); return [one, !ac.sinkId]; });
  check(outs.every(Boolean), '連著換播放裝置：停在最後選的那個', outs.join());
  // 播放裝置很慢：超過期限的舊切換晚點才完成，也不能蓋掉後來選的；還沒換完時不錄也不量
  const slow = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, o = (await au.devices()).outputs.map(d => d.id), ac = window.__ac, real = ac.setSinkId.bind(ac); let n = 0, free; ac.setSinkId = id => n++ ? real(id) : new Promise(r => { free = () => r(real(id)); });
    const a = await au.choose('out', o[0]), waiting = s.record(); await waiting; const none = !s.ui.rec && /還沒換好/.test(document.getElementById('toast').textContent); const b = au.choose('out', o[1]); free(); const r = await b; delete ac.setSinkId; const at = ac.sinkId === o[1]; await au.choose('out', ''); return [a.used === null, none, r.used === true, at, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; });
  check(slow.every(Boolean), '播放裝置換很慢：不會蓋掉後來選的，換好前也不開始錄', slow.join());
  // 準備中拔掉麥克風：確認前、確認後都不能錄到靜音
  const pull = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, nap = ms => new Promise(r => setTimeout(r, ms)), dead = () => { const t = window.__streams.at(-1).getAudioTracks()[0]; t.stop(); t.onended?.(); }, out = []; await au.choose('in', 'gone'); let r = s.record(); while (!document.getElementById('askDlg').open) await nap(20); dead(); await r; out.push(!s.ui.rec, !document.getElementById('askDlg').open, /還沒開始錄/.test(document.getElementById('toast').textContent));
    r = s.record(); while (!document.getElementById('askDlg').open) await nap(20); window.__streams.at(-1).getAudioTracks()[0].stop(); document.getElementById('askYes').click(); await r; out.push(!s.ui.rec); return out; });
  check(pull.every(Boolean), '準備中麥克風斷線：不錄靜音，並說明', pull.join());
  // 詢問替代麥克風時切走：馬上關掉，不等使用者回來
  // 連做五次：前一個視窗的 close 事件晚到，也不能把緊接著的詢問當成取消
  const away = await p.evaluate(async () => { const s = window.__studio, nap = ms => new Promise(r => setTimeout(r, ms)), dlg = document.getElementById('askDlg'), all = []; for (let k = 0; k < 5; ++k) { const r = s.record(); while (!dlg.open) await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); await nap(k * 10); const alive = s.ui.arming; s.interrupt(); all.push(alive && window.__streams.at(-1).getAudioTracks()[0].readyState === 'ended' && !dlg.open); await r; all.push(!s.ui.rec && !s.ui.arming); } await s.platform.audio.choose('in', ''); return all; });
  check(away.every(Boolean), '詢問時切走：麥克風馬上關、視窗收起來', away.join());
  // 列裝置等授權時關掉設定、馬上錄音：晚到的那支要關，錄音不受影響
  const list = await p.evaluate(async () => { const s = window.__studio, md = navigator.mediaDevices, g = md.getUserMedia, nap = ms => new Promise(r => setTimeout(r, ms)); let n = 0, late; md.getUserMedia = async q => { if (!n++) { await nap(500); return late = await g.call(md, q); } return g.call(md, q); }; document.getElementById('btnSettings').click(); document.getElementById('devAsk').hidden = false; document.getElementById('devAsk').click(); await s.record(); const blocked = !s.ui.rec; document.getElementById('settingsClose').click(); await nap(50); await s.record(); await nap(700); const ok = [blocked, !!s.ui.rec, late.getTracks().every(t => t.readyState === 'ended'), window.__streams.filter(x => x.getTracks().some(t => t.readyState === 'live')).length === 1]; md.getUserMedia = g; await s.stopRecording(); return ok; });
  check(list.every(Boolean), '列裝置和錄音不會搶麥克風，晚到的那支會關掉', list.join());
  // 量測進行中關掉視窗：馬上放開
  const quit = await p.evaluate(async () => { const s = window.__studio, nap = ms => new Promise(r => setTimeout(r, ms)); document.getElementById('latChip').click(); document.getElementById('latMeasure').click(); for (let k = 0; k < 100 && !s.ui.calib?.got; ++k) await nap(20); const on = !!s.ui.calib?.got; document.getElementById('latClose').click(); await nap(100); return [on, !s.ui.calib, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; });
  check(quit.every(Boolean), '量測到一半關掉視窗：馬上關麥克風', quit.join());
  // 關掉又馬上打開（close 事件還沒到）：關掉的那次仍要取消，重開後能正常再做一次。按鈕和 Esc 都要。
  for (const how of ['按鈕', 'Esc']) {
    const again = dlg => how === 'Esc' ? p.evaluate(d => { document.addEventListener('close', () => document.getElementById(d).showModal(), {capture: true, once: true}); }, dlg).then(() => p.keyboard.press('Escape')) : p.evaluate(d => { document.getElementById(d === 'latDlg' ? 'latClose' : 'settingsClose').click(); document.getElementById(d).showModal(); }, dlg);
    const idle = () => p.evaluate(() => window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended')));
    await p.click('#latChip'); await p.click('#latMeasure'); await p.waitForFunction(() => window.__studio.ui.calib?.got, null, {timeout: 8000}); await again('latDlg'); await p.waitForTimeout(150);
    const m = [await p.isVisible('#latDlg'), await p.evaluate(() => !window.__studio.ui.calib), await idle()];
    await p.click('#latMeasure'); await p.waitForFunction(() => window.__studio.ui.calib?.got, null, {timeout: 8000}).then(() => m.push(true), () => m.push(false)); await p.click('#latClose'); await p.waitForTimeout(100);
    check(m.every(Boolean), `量測視窗用${how}關掉又馬上打開：舊的取消，新的照常`, m.join());
    await p.evaluate(() => { const md = navigator.mediaDevices, e = md.enumerateDevices.bind(md); window.__list = 0; md.enumerateDevices = async () => { ++window.__list; await new Promise(r => setTimeout(r, 1200)); return e(); }; window.__fast = () => { md.enumerateDevices = e; }; document.getElementById('btnSettings').click(); document.getElementById('devAsk').hidden = false; });
    const n = await p.evaluate(() => { const k = window.__streams.length; document.getElementById('devAsk').click(); return k; }); await p.waitForFunction(k => window.__streams.length > k, n, {timeout: 8000}); await p.waitForTimeout(80); await again('settingsDlg'); await p.waitForTimeout(150);
    const l = [await p.isVisible('#settingsDlg'), await p.evaluate(() => !window.__studio.ui.listing), await idle()]; await p.evaluate(() => window.__fast()); await p.waitForTimeout(1300); await p.click('#settingsClose');
    check(l.every(Boolean), `設定用${how}關掉又馬上打開：列裝置用的麥克風馬上關`, l.join());
  }
  // 測試音已經響了才取消：馬上停，也不會動到下一次量測
  const hush = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, nap = ms => new Promise(r => setTimeout(r, ms)), $ = i => document.getElementById(i), seen = [], off = au.onMixer(m => { if (/^probe/.test(m.type)) seen.push([m.type, m.id]); });
    $('latChip').click(); $('latMeasure').click(); for (let k = 0; k < 200 && !seen.length; ++k) await nap(20); const first = seen[0]?.[1]; $('latClose').click(); await nap(30); $('latChip').click(); $('latMeasure').click(); const second = s.ui.calib.id; for (let k = 0; k < 400 && s.ui.calib; ++k) await nap(20); off(); $('latClose').click();
    return [!!first, !seen.some(x => x[0] === 'probe-end' && x[1] === first), first !== second && seen.some(x => x[0] === 'probe-end' && x[1] === second)]; });
  check(hush.every(Boolean), '測試音響到一半取消：馬上停，下一次量測不受影響', hush.join());
  // 量測到一半聲卡停住、逾時：恢復後測試音不能繼續響
  const stuck = await p.evaluate(async () => { const s = window.__studio, ac = window.__ac, nap = ms => new Promise(r => setTimeout(r, ms)), $ = i => document.getElementById(i), seen = [], off = s.platform.audio.onMixer(m => { if (/^probe/.test(m.type)) seen.push(m.type); }); $('latChip').click(); $('latMeasure').click(); for (let k = 0; k < 300 && !seen.length; ++k) await nap(20); await ac.suspend(); for (let k = 0; k < 500 && s.ui.calib; ++k) await nap(20); const said = $('latResult').textContent; await ac.resume(); await nap(2500); off(); $('latClose').click(); return [seen.join() === 'probe-start', !s.ui.calib, said.length > 0 && !/^量到/.test(said)]; });
  check(stuck.every(Boolean), '量測逾時：測試音不會在恢復後繼續響', stuck.join());
  // 選好的麥克風沒接上：不量，也不改專案的延遲
  const other = await p.evaluate(async () => { const s = window.__studio, was = s.project.latencyMs, $ = i => document.getElementById(i); await s.platform.audio.choose('in', 'gone'); $('latChip').click(); await $('latMeasure').onclick(); const r = [/麥克風沒接上/.test($('latResult').textContent), !$('askDlg').open, s.project.latencyMs === was, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; $('latClose').click(); await s.platform.audio.choose('in', ''); return r; });
  check(other.every(Boolean), '選好的麥克風沒接上：不量測，延遲不變', other.join());
  // 臨時改用別支麥克風、或播放裝置退回預設：這次用瀏覽器回報的延遲，專案的不變；選好的裝置才用專案的
  const lat = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, nap = ms => new Promise(r => setTimeout(r, ms)), real = au.guessMs, out = []; s.doc.change('t', q => { q.latencyMs = 120; }); au.guessMs = () => 35; for (const [i, o] of [['gone', ''], ['', 'gone'], ['', '']]) { await au.choose('in', i); await au.choose('out', o); const r = s.record(); if (i) { while (!document.getElementById('askDlg').open) await nap(20); document.getElementById('askYes').click(); } await r; out.push(s.ui.rec?.latency); await nap(300); await s.stopRecording(); } au.guessMs = real; return [...out, s.project.latencyMs]; });
  check(lat.join() === '1680,1680,5760,120', '臨時改用別的裝置：這次用它的延遲，專案的不變', lat.join());
  // 聲卡晚 1.5 秒才恢復：等它好了才開始錄
  const late = await p.evaluate(async () => { const s = window.__studio, ac = window.__ac, real = ac.resume.bind(ac), md = navigator.mediaDevices, g = md.getUserMedia; let ok = false; md.getUserMedia = async q => { const x = await g.call(md, q); ac.resume = () => ok ? real() : Promise.reject(new Error('interrupted')); await ac.suspend(); setTimeout(() => { ok = true; }, 1500); return x; }; const t = performance.now(); await s.record(); const r = [ok, performance.now() - t > 1300, !!s.ui.rec, ac.state === 'running']; delete ac.resume; md.getUserMedia = g; await s.stopRecording(); return r; });
  check(late.every(Boolean), '聲卡晚一點才恢復：等它好了才開始錄', late.join());
  // 換裝置和回預設都被拒：照實說還在原本的裝置
  const kept = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, o = (await au.devices()).outputs.map(d => d.id), ac = window.__ac; await au.choose('out', o[0]); ac.setSinkId = () => Promise.reject(new Error('no')); const sel = document.getElementById('devOut'); document.getElementById('btnSettings').click(); await new Promise(r => setTimeout(r, 200)); sel.value = o[1]; await sel.onchange(); const r = [ac.sinkId === o[0], /原本的裝置/.test(document.getElementById('devNote').textContent)]; delete ac.setSinkId; document.getElementById('settingsClose').click(); await au.choose('out', ''); return r; });
  check(kept.every(Boolean), '換播放裝置完全失敗：說還在原本的裝置', kept.join());
  // 量測等授權時，不能同時錄音；關掉視窗就取消
  const both = await p.evaluate(async () => { const s = window.__studio, md = navigator.mediaDevices, g = md.getUserMedia; md.getUserMedia = async q => { await new Promise(r => setTimeout(r, 500)); return g.call(md, q); }; document.getElementById('latChip').click(); const b = document.getElementById('latMeasure'); b.click(); b.click(); document.getElementById('latClose').click(); s.record(); await new Promise(r => setTimeout(r, 900)); md.getUserMedia = g; return [!s.ui.rec, !s.ui.calib, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; });
  check(both.every(Boolean), '量測和錄音不會搶麥克風；關掉視窗就取消並關麥克風', both.join());
  await c.close();
}
const pick = process.argv.slice(2);
try { await Promise.all([rack, help, language, calm, effects, local, loading, devices].filter(f => !pick.length || pick.includes(f.name)).map(f => f().catch(e => check(false, `${f.name} 中斷`, String(e.message).slice(0, 400))))); }
finally { await browser.close(); site.close(); }
const bye = setTimeout(() => process.exit(process.exitCode), 3000); bye.unref();
check(!errors.length, '沒有程式錯誤', errors.join(' | ').slice(0, 300));
console.log(`\n${results.filter(Boolean).length}/${results.length} 過`);
process.exitCode = results.every(Boolean) ? 0 : 1;
