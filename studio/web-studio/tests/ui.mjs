// SPDX-License-Identifier: AGPL-3.0-only
// 時間軸、調聲台、說明、設定、語言、裝置、片段控制、分軌、版面大小。在 studio/ 執行：node web-studio/tests/ui.mjs [組名]
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24} from '../src/core/wav.mjs';
const wavB64 = Buffer.from(wav24(voice(48000, 1, 6).map(x => x.map(v => v * .8)), 48000).bytes).toString('base64');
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
  await p.hover('#btnSnap'); await p.waitForTimeout(550); check(!await tip(), '沒按說明：沒有快速鍵的按鈕，滑過去什麼都不出現');
  await p.hover('#btnCut'); await p.waitForTimeout(100); const soon = await tip(); await p.waitForTimeout(450); check(!soon && await tip() && await p.textContent('#helpTip') === '剪開S', '停在剪開鈕上：出現名稱和快速鍵 S', await p.textContent('#helpTip')); await p.screenshot({path: 'web-studio/dist/shots-key-tip.png'});
  await p.mouse.move(700, 500); await p.waitForTimeout(60); check(!await tip(), '移開就收起來'); await p.hover('#btnCut'); await p.waitForTimeout(80); await p.mouse.move(700, 62); await p.waitForTimeout(550); check(!await tip(), '快速掃過按鈕，不會事後跳出提示'); await p.hover('#btnHelp'); await p.waitForTimeout(550); check((await p.textContent('#helpTip')).endsWith('?'), '說明鈕的快速鍵是 ?', await p.textContent('#helpTip')); await p.mouse.move(700, 500);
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
// 效果器用到才下載，失敗時說明並重試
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
  // 舊草稿、下載不到：說這軌沒聲音，網路回來自動好
  own.down = true; await p.reload(); await p.waitForFunction(() => window.__studio); await p.waitForFunction(() => /暫時沒有聲音/.test(document.querySelector('.storage-bar')?.textContent ?? ''), null, {timeout: 15000}).then(() => check(true, '重開舊草稿但下載不到：說明這軌暫時沒聲音'), () => check(false, '重開舊草稿但下載不到：說明這軌暫時沒聲音'));
  check(await p.evaluate(async () => await window.__studio.store.kv.get('boot') === undefined), '下載失敗不算進當機次數'); own.down = false; await p.evaluate(() => window.dispatchEvent(new Event('online')));
  check(await p.waitForFunction(() => window.__studio.engine.result(window.__studio.project.tracks[1].id) && !document.querySelector('.storage-bar'), null, {timeout: 15000}).then(() => true, () => false), '網路恢復：自動補好');
  // 下載很慢時一直重新整理：不是當機
  await p.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev); own.slow = 8000; const boots = []; for (let k = 0; k < 4; ++k) { await p.reload(); await p.waitForFunction(() => window.__studio); await p.waitForTimeout(300); boots.push(await p.evaluate(async () => [await window.__studio.store.kv.get('boot'), window.__studio.ui.held].join('/'))); } own.slow = 0;
  check(boots.every(x => /^0?\/(false)?$/.test(x)), '下載中連續重新整理四次：不算當機', boots.join()); await p.reload(); await p.waitForFunction(() => window.__studio?.engine.result(window.__studio.project.tracks[1].id), null, {timeout: 15000});
  // 慢的下載失敗時，不能動到新工作的狀態
  const race = await p.evaluate(async () => { const s = window.__studio, r = s.platform.renderer, old = r.render, seen = [], on = s.engine.onState, id = s.project.tracks[1].id; let blow; s.engine.onState = (i, st) => { seen.push(st); on(i, st); };
    r.render = a => a.slots.some(x => x.id === 'push') ? new Promise((_, no) => { blow = () => no(Object.assign(new Error('fx'), {code: 'fx'})); }) : old.call(r, a);
    s.addTool(id, 'push'); await new Promise(x => setTimeout(x, 300)); s.doc.change('k', p => { p.tracks[1].chain = p.tracks[1].chain.filter(x => x.id !== 'push'); p.tracks[1].chain[0].values.amount = 61; }); await new Promise(x => setTimeout(x, 200)); blow(); await new Promise(x => setTimeout(x, 1500)); r.render = old; s.engine.onState = on; return seen.some(x => x.error); });
  check(!race, '過期的下載失敗不會蓋掉新工作的狀態');
  // 只放行 fx/ 資料夾
  check(await p.evaluate(() => new Promise(r => { const x = document.createElement('script'); x.src = '/other.js'; x.onload = () => r(false); x.onerror = () => r(true); document.addEventListener('securitypolicyviolation', () => r(true)); document.head.append(x); })) && !own.hits.some(h => h.includes('other.js')), '同網域的其他程式照樣擋掉，連請求都沒送出');
  // 內容被換掉：不執行
  const q = await c.newPage(); await q.route('**/fx/*', r => r.fulfill({contentType: 'text/javascript', body: 'window.__evil = 1'})); await p.close({runBeforeUnload: false}); await q.goto(own.url()); await q.waitForFunction(() => window.__studio?.project); await q.evaluate(() => window.__studio.platform.renderer.core('hush').catch(() => {}));
  check(await q.evaluate(() => window.__evil === undefined), '效果器內容和雜湊不符：不執行');
  await c.close(); own.close();
}
// Chromium 的假麥克風和假喇叭
// README 教的本機伺服器
async function local() {
  const port = 20000 + Math.floor(Math.random() * 20000), child = spawn(process.execPath, ['web-studio/serve.mjs'], {env: {...process.env, PORT: port}});
  try {
    await new Promise(r => child.stdout.once('data', r)); const p = await open(await browser.newContext(), `http://localhost:${port}/?mute&lang=zh-TW`);
    await tone(p); await p.evaluate(() => { const s = window.__studio; s.addTool(s.project.tracks[1].id, 'eq'); });
    check(await p.waitForFunction(() => window.__studio.engine.result(window.__studio.project.tracks[1].id)?.meters?.eq && performance.getEntriesByType('resource').some(x => /\/fx\/eq-/.test(x.name)), null, {timeout: 15000}).then(() => true, () => false), 'README 的本機伺服器：效果器載得到'); check((await fetch(`http://localhost:${port}/fx/../build.mjs`)).status === 404 && (await fetch(`http://localhost:${port}/fx/no.js`)).status === 404, '本機伺服器只送首頁和效果器'); await p.context().close();
  } finally { child.kill(); }
}
// 下載進度條：完成、失敗都要收掉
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
    // 進度條要在匯出視窗裡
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
  // 途中換另一支：錄到的是後來選的
  const inputs = await p.evaluate(async () => (await window.__studio.platform.audio.devices()).inputs.map(d => d.id)), swap = await p.evaluate(async ([a, b]) => { const au = window.__studio.platform.audio, md = navigator.mediaDevices, g = md.getUserMedia; let first = true; md.getUserMedia = async q => { if (first) { first = false; await new Promise(r => setTimeout(r, 400)); } return g.call(md, q); }; await au.choose('in', a); const p = au.openMic({}); setTimeout(() => au.choose('in', b), 100); await p; const used = window.__streams.at(-1).getAudioTracks()[0].getSettings().deviceId; const live = window.__streams.filter(s => s.getTracks().some(t => t.readyState === 'live')).length; au.closeMic(); md.getUserMedia = g; return [used === b, live]; }, inputs);
  check(swap[0] && swap[1] === 1, '等授權時換另一支：用後來選的，舊的那支關掉', swap.join());
  // 連著換播放裝置
  const outs = await p.evaluate(async () => { const au = window.__studio.platform.audio, o = (await au.devices()).outputs.map(d => d.id), ac = window.__ac, s = ac.setSinkId.bind(ac); let n = 0; ac.setSinkId = async id => { if (!n++) await new Promise(r => setTimeout(r, 300)); return s(id); }; const rs = [au.choose('out', o[0]), au.choose('out', o[1])]; await Promise.all(rs); const one = ac.sinkId === o[1]; n = 0; await Promise.all([au.choose('out', o[0]), au.choose('out', '')]); return [one, !ac.sinkId]; });
  check(outs.every(Boolean), '連著換播放裝置：停在最後選的那個', outs.join());
  // 舊切換晚點才完成，不能蓋掉後來選的；還沒換完時不錄也不量
  const slow = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, o = (await au.devices()).outputs.map(d => d.id), ac = window.__ac, real = ac.setSinkId.bind(ac); let n = 0, free; ac.setSinkId = id => n++ ? real(id) : new Promise(r => { free = () => r(real(id)); });
    const a = await au.choose('out', o[0]), waiting = s.record(); await waiting; const none = !s.ui.rec && /還沒換好/.test(document.getElementById('toast').textContent); const b = au.choose('out', o[1]); free(); const r = await b; delete ac.setSinkId; const at = ac.sinkId === o[1]; await au.choose('out', ''); return [a.used === null, none, r.used === true, at, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; });
  check(slow.every(Boolean), '播放裝置換很慢：不會蓋掉後來選的，換好前也不開始錄', slow.join());
  // 準備中拔掉麥克風：不能錄到靜音
  const pull = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, nap = ms => new Promise(r => setTimeout(r, ms)), dead = () => { const t = window.__streams.at(-1).getAudioTracks()[0]; t.stop(); t.onended?.(); }, out = []; await au.choose('in', 'gone'); let r = s.record(); while (!document.getElementById('askDlg').open) await nap(20); dead(); await r; out.push(!s.ui.rec, !document.getElementById('askDlg').open, /還沒開始錄/.test(document.getElementById('toast').textContent));
    r = s.record(); while (!document.getElementById('askDlg').open) await nap(20); window.__streams.at(-1).getAudioTracks()[0].stop(); document.getElementById('askYes').click(); await r; out.push(!s.ui.rec); return out; });
  check(pull.every(Boolean), '準備中麥克風斷線：不錄靜音，並說明', pull.join());
  // 詢問替代麥克風時切走：馬上關掉
  // 前一個視窗的 close 事件晚到，不能把下一個詢問當成取消
  const away = await p.evaluate(async () => { const s = window.__studio, nap = ms => new Promise(r => setTimeout(r, ms)), dlg = document.getElementById('askDlg'), all = []; for (let k = 0; k < 5; ++k) { const r = s.record(); while (!dlg.open) await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); await nap(k * 10); const alive = s.ui.arming; s.interrupt(); all.push(alive && window.__streams.at(-1).getAudioTracks()[0].readyState === 'ended' && !dlg.open); await r; all.push(!s.ui.rec && !s.ui.arming); } await s.platform.audio.choose('in', ''); return all; });
  check(away.every(Boolean), '詢問時切走：麥克風馬上關、視窗收起來', away.join());
  // 列裝置時關掉設定、馬上錄音：晚到的那支要關
  const list = await p.evaluate(async () => { const s = window.__studio, md = navigator.mediaDevices, g = md.getUserMedia, nap = ms => new Promise(r => setTimeout(r, ms)); let n = 0, late; md.getUserMedia = async q => { if (!n++) { await nap(500); return late = await g.call(md, q); } return g.call(md, q); }; document.getElementById('btnSettings').click(); document.getElementById('devAsk').hidden = false; document.getElementById('devAsk').click(); await s.record(); const blocked = !s.ui.rec; document.getElementById('settingsClose').click(); await nap(50); await s.record(); await nap(700); const ok = [blocked, !!s.ui.rec, late.getTracks().every(t => t.readyState === 'ended'), window.__streams.filter(x => x.getTracks().some(t => t.readyState === 'live')).length === 1]; md.getUserMedia = g; await s.stopRecording(); return ok; });
  check(list.every(Boolean), '列裝置和錄音不會搶麥克風，晚到的那支會關掉', list.join());
  // 量測進行中關掉視窗：馬上放開
  const quit = await p.evaluate(async () => { const s = window.__studio, nap = ms => new Promise(r => setTimeout(r, ms)); document.getElementById('latChip').click(); document.getElementById('latMeasure').click(); for (let k = 0; k < 100 && !s.ui.calib?.got; ++k) await nap(20); const on = !!s.ui.calib?.got; document.getElementById('latClose').click(); await nap(100); return [on, !s.ui.calib, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; });
  check(quit.every(Boolean), '量測到一半關掉視窗：馬上關麥克風', quit.join());
  // 關掉又馬上打開：前一次仍要取消，重開後能再做一次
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
  // 測試音響了才取消：馬上停
  const hush = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, nap = ms => new Promise(r => setTimeout(r, ms)), $ = i => document.getElementById(i), seen = [], off = au.onMixer(m => { if (/^probe/.test(m.type)) seen.push([m.type, m.id]); });
    $('latChip').click(); $('latMeasure').click(); for (let k = 0; k < 200 && !seen.length; ++k) await nap(20); const first = seen[0]?.[1]; $('latClose').click(); await nap(30); $('latChip').click(); $('latMeasure').click(); const second = s.ui.calib.id; for (let k = 0; k < 400 && s.ui.calib; ++k) await nap(20); off(); $('latClose').click();
    return [!!first, !seen.some(x => x[0] === 'probe-end' && x[1] === first), first !== second && seen.some(x => x[0] === 'probe-end' && x[1] === second)]; });
  check(hush.every(Boolean), '測試音響到一半取消：馬上停，下一次量測不受影響', hush.join());
  // 聲卡停住、逾時：恢復後測試音不能繼續響
  const stuck = await p.evaluate(async () => { const s = window.__studio, ac = window.__ac, nap = ms => new Promise(r => setTimeout(r, ms)), $ = i => document.getElementById(i), seen = [], off = s.platform.audio.onMixer(m => { if (/^probe/.test(m.type)) seen.push(m.type); }); $('latChip').click(); $('latMeasure').click(); for (let k = 0; k < 300 && !seen.length; ++k) await nap(20); await ac.suspend(); for (let k = 0; k < 500 && s.ui.calib; ++k) await nap(20); const said = $('latResult').textContent; await ac.resume(); await nap(2500); off(); $('latClose').click(); return [seen.join() === 'probe-start', !s.ui.calib, said.length > 0 && !/^量到/.test(said)]; });
  check(stuck.every(Boolean), '量測逾時：測試音不會在恢復後繼續響', stuck.join());
  // 選好的麥克風沒接上：不量
  const other = await p.evaluate(async () => { const s = window.__studio, was = s.project.latencyMs, $ = i => document.getElementById(i); await s.platform.audio.choose('in', 'gone'); $('latChip').click(); await $('latMeasure').onclick(); const r = [/麥克風沒接上/.test($('latResult').textContent), !$('askDlg').open, s.project.latencyMs === was, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; $('latClose').click(); await s.platform.audio.choose('in', ''); return r; });
  check(other.every(Boolean), '選好的麥克風沒接上：不量測，延遲不變', other.join());
  // 臨時改用別的裝置：這次用瀏覽器回報的延遲，專案的不變
  const lat = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, nap = ms => new Promise(r => setTimeout(r, ms)), real = au.guessMs, out = []; s.doc.change('t', q => { q.latencyMs = 120; }); au.guessMs = () => 35; for (const [i, o] of [['gone', ''], ['', 'gone'], ['', '']]) { await au.choose('in', i); await au.choose('out', o); const r = s.record(); if (i) { while (!document.getElementById('askDlg').open) await nap(20); document.getElementById('askYes').click(); } await r; out.push(s.ui.rec?.latency); await nap(300); await s.stopRecording(); } au.guessMs = real; return [...out, s.project.latencyMs]; });
  check(lat.join() === '1680,1680,5760,120', '臨時改用別的裝置：這次用它的延遲，專案的不變', lat.join());
  // 聲卡晚恢復：等它好了才開始錄
  const late = await p.evaluate(async () => { const s = window.__studio, ac = window.__ac, real = ac.resume.bind(ac), md = navigator.mediaDevices, g = md.getUserMedia; let ok = false; md.getUserMedia = async q => { const x = await g.call(md, q); ac.resume = () => ok ? real() : Promise.reject(new Error('interrupted')); await ac.suspend(); setTimeout(() => { ok = true; }, 1500); return x; }; const t = performance.now(); await s.record(); const r = [ok, performance.now() - t > 1300, !!s.ui.rec, ac.state === 'running']; delete ac.resume; md.getUserMedia = g; await s.stopRecording(); return r; });
  check(late.every(Boolean), '聲卡晚一點才恢復：等它好了才開始錄', late.join());
  // 換裝置被拒：照實說還在原本的裝置
  const kept = await p.evaluate(async () => { const s = window.__studio, au = s.platform.audio, o = (await au.devices()).outputs.map(d => d.id), ac = window.__ac; await au.choose('out', o[0]); ac.setSinkId = () => Promise.reject(new Error('no')); const sel = document.getElementById('devOut'); document.getElementById('btnSettings').click(); await new Promise(r => setTimeout(r, 200)); sel.value = o[1]; await sel.onchange(); const r = [ac.sinkId === o[0], /原本的裝置/.test(document.getElementById('devNote').textContent)]; delete ac.setSinkId; document.getElementById('settingsClose').click(); await au.choose('out', ''); return r; });
  check(kept.every(Boolean), '換播放裝置完全失敗：說還在原本的裝置', kept.join());
  // 量測等授權時，不能同時錄音
  const both = await p.evaluate(async () => { const s = window.__studio, md = navigator.mediaDevices, g = md.getUserMedia; md.getUserMedia = async q => { await new Promise(r => setTimeout(r, 500)); return g.call(md, q); }; document.getElementById('latChip').click(); const b = document.getElementById('latMeasure'); b.click(); b.click(); document.getElementById('latClose').click(); s.record(); await new Promise(r => setTimeout(r, 900)); md.getUserMedia = g; return [!s.ui.rec, !s.ui.calib, window.__streams.every(x => x.getTracks().every(t => t.readyState === 'ended'))]; });
  check(both.every(Boolean), '量測和錄音不會搶麥克風；關掉視窗就取消並關麥克風', both.join());
  await c.close();
}
async function clips() {
  const c = await browser.newContext({viewport: {width: 1280, height: 800}}), p = await open(c);
  await p.evaluate(async w => { const s = window.__studio, f = n => new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], n); await s.importFiles([f('伴奏.wav')], 'backing'); await s.importFiles([f('主唱.wav')], s.project.tracks[1].id, 48000); await s.ensureAudio(); s.addTool(s.project.tracks[1].id, 'glue'); }, wavB64);
  const idle = () => p.waitForFunction(() => !window.__studio.engine.busy, null, {timeout: 20000}).then(() => p.waitForTimeout(150)), clip = k => p.evaluate(k => window.__studio.project.tracks[k].clips[0], k), steps = () => p.evaluate(() => window.__studio.doc.undoList.length);
  await p.waitForTimeout(200); await idle();
  check(!await p.isVisible('#clipBar'), '沒滑過片段時，沒有旋鈕'); const el = p.locator('.lane:nth-child(2) .clip'), b = await el.boundingBox();
  await p.mouse.move(b.x + 200, b.y + 40); const bar = await p.locator('#clipBar').boundingBox();
  check(bar && Math.abs(bar.x - b.x) < 14 && Math.abs(bar.y - b.y) < 6 && bar.x - b.x >= 8, '滑過片段：左上角出現旋鈕、靜音、獨奏，沒擋到左邊的修剪區', JSON.stringify([b, bar])); await p.screenshot({path: 'web-studio/dist/shots-clip-hover.png'});
  const k = await p.locator('#clipGain').boundingBox(), kx = k.x + 12, ky = k.y + 12, ink = () => p.evaluate(() => { const cv = document.querySelector('.lane:nth-child(2) .clip canvas'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) ++n; return n; });
  const n0 = await steps(), i0 = await ink(), loud = () => p.evaluate(async () => { const x = (await window.__studio.fetchAudio(window.__studio.project.tracks[1].id))?.[0]; let s = 0; for (const v of x ?? []) s += v * v; return Math.sqrt(s); }), l0 = await loud();
  await p.mouse.move(kx, ky); await p.mouse.down(); await p.mouse.move(kx, ky - 24, {steps: 6}); const live = await p.textContent('#clipDb'); await p.waitForTimeout(80); const i1 = await ink(); await p.mouse.move(b.x + 700, ky - 24); await p.mouse.up();
  check((await clip(1)).gain === 6 && live === '+6.0 dB' && await steps() === n0 + 1 && i1 > i0 * 1.15, '往上轉 +6 dB：數字和波形跟著變，放開只算一步復原', `${live}，${i0}→${i1}`);
  await p.waitForTimeout(200); await idle(); check(await loud() > l0 * 1.2, '聲音真的變大', `${l0.toFixed(1)} → ${(await loud()).toFixed(1)}`);
  await p.mouse.move(b.x + 400, b.y + 300); check((await p.textContent('.lane:nth-child(2) .clip-hdr')).includes('+6.0 dB'), '滑鼠離開後，片段上看得到增益');
  await p.mouse.move(b.x + 200, b.y + 40); await p.mouse.move(kx, ky); await p.keyboard.down('Shift'); await p.mouse.down(); await p.mouse.move(kx, ky - 10, {steps: 5}); await p.mouse.up(); await p.keyboard.up('Shift'); check((await clip(1)).gain === 6.5, 'Shift 微調', String((await clip(1)).gain));
  await p.mouse.wheel(0, 100); await p.waitForTimeout(60); const w1 = (await clip(1)).gain, z = await p.evaluate(() => window.__studio.ui.zoom); check(w1 === 5.5, '滾輪調整', String(w1));
  await p.keyboard.down('Control'); await p.mouse.wheel(0, -100); await p.keyboard.up('Control'); await p.waitForTimeout(80); check((await clip(1)).gain === w1 && await p.evaluate(() => window.__studio.ui.zoom) > z, 'Ctrl＋滾輪還是縮放時間軸'); await p.evaluate(z => { const s = window.__studio; s.ui.zoom = z; document.getElementById('btnZoomIn').click(); document.getElementById('btnZoomOut').click(); document.getElementById('lanesWrap').scrollLeft = 0; }, z);
  await p.focus('#clipGain'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('PageUp'); check((await clip(1)).gain === 8, '鍵盤調整', String((await clip(1)).gain)); await p.evaluate(() => document.activeElement.blur());
  await p.mouse.move(b.x + 400, b.y + 40); const k2 = await p.locator('#clipGain').boundingBox(); await p.mouse.dblclick(k2.x + 12, k2.y + 12); check((await clip(1)).gain === undefined && (await p.textContent('#clipDb')) === '+0.0 dB', '點兩下歸零');
  await p.click('#btnUndo'); check((await clip(1)).gain === 8, '復原回到歸零前'); await p.click('#btnRedo');
  // 取消、錄音準備中、轉到一半按復原
  { const at = async () => { await p.mouse.move(b.x + 150, b.y + 40); const q = await p.locator('#clipGain').boundingBox(); await p.mouse.move(q.x + 12, q.y + 12); await p.mouse.down(); await p.mouse.move(q.x + 12, q.y - 4, {steps: 3}); return [q.x + 12, q.y - 4]; }, g = async () => (await clip(1)).gain, s0 = await steps();
    await at(); const mid = await g(); await p.evaluate(() => document.getElementById('clipGain').dispatchEvent(new PointerEvent('pointercancel', {pointerId: 1}))); await p.mouse.up(); check(mid === 4 && await g() === undefined && await steps() === s0, '拖拉被系統取消：退回原本的增益，不留復原紀錄', `${mid}→${await g()}`);
    let [x, y] = await at(); await p.evaluate(() => { window.__studio.ui.arming = true; }); await p.mouse.move(x, y - 40, {steps: 3}); const armed = await g(); await p.mouse.up(); await p.evaluate(() => { window.__studio.ui.arming = false; }); check(armed === 4, '準備錄音後繼續拖：不會再改', String(armed));
    [x, y] = await at(); await p.keyboard.press('Control+z'); const u = await g(); await p.mouse.move(x, y - 40, {steps: 3}); await p.mouse.up(); check(u === 4 && await g() === 4, '轉到一半按復原：不會又蓋回去', `${u}→${await g()}`); await p.click('#btnUndo');
    // 轉到一半有別的改動
    const was = await g() ?? 0; [x, y] = await at(); const half = await g(); await p.evaluate(() => { const i = document.getElementById('projName'); i.value = '中途改名'; i.dispatchEvent(new Event('change', {bubbles: true})); }); const named = await p.evaluate(() => window.__studio.project.name); await p.mouse.move(x, y - 40, {steps: 3}); await p.mouse.up(); const end = await g();
    check(named === '中途改名' && half === was + 4 && end === half, '轉到一半有別的改動：手勢到此為止，兩邊都留著', [named, was, half, end].join('｜')); await p.click('#btnUndo'); await p.click('#btnUndo'); check((await g() ?? 0) === was, '各算一步復原'); }
  await p.mouse.move(700, 600); await p.evaluate(() => { window.__studio.ui.clip = null; document.querySelector('[data-act=mute]').click(); document.querySelector('[data-act=mute]').click(); document.activeElement.blur(); });
  check(await p.locator('#lanes .clip[tabindex="0"]').count() === 1, '所有片段只佔一個 Tab 停點'); let hit = false; for (let i = 0; i < 60 && !hit; ++i) { await p.keyboard.press('Tab'); hit = await p.evaluate(() => !!document.activeElement.closest('#lanes .clip')); }
  const who = () => p.evaluate(() => [window.__studio.project.tracks.findIndex(t => t.clips.some(c => c.id === window.__studio.ui.clip)), document.activeElement.dataset.clip === window.__studio.ui.clip].join()), first = await who(); await p.keyboard.press('ArrowDown'); const second = await who(); await p.keyboard.press('Tab'); const on = await p.evaluate(() => document.activeElement.id); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp');
  check(hit && first === '0,true' && second === '1,true' && on === 'clipGain' && (await clip(1)).gain === 1, '只用鍵盤：Tab 到片段、方向鍵換軌、Tab 到旋鈕、調增益', [hit, first, second, on, (await clip(1)).gain].join('｜')); await p.keyboard.press('Shift+Tab'); { const o = await p.locator('.lane:nth-child(1) .clip').boundingBox(); await p.mouse.move(o.x + 200, o.y + 40); await p.keyboard.press('Tab'); await p.keyboard.press('ArrowUp'); check((await clip(0)).gain === undefined && (await clip(1)).gain === 1.5, '滑鼠停在別段上：鍵盤改的還是有焦點的那段', [(await clip(0)).gain, (await clip(1)).gain].join()); }
  await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); check((await clip(1)).mute === true && await p.evaluate(() => document.activeElement.id) === 'clipMute', '鍵盤按靜音，焦點還在'); await p.keyboard.press('Enter'); await p.evaluate(() => { document.activeElement.blur(); window.__studio.doc.change('x', q => { delete q.tracks[1].clips[0].gain; }); });
  await p.mouse.move(b.x + 200, b.y + 40); await p.click('#clipMute'); check((await clip(1)).mute === true && await p.locator('.lane:nth-child(2) .clip.off').count() === 1, '片段靜音：變淡並標 M'); await idle(); check(await loud() === 0, '靜音後沒有聲音');
  await p.click('#clipSolo'); await idle(); const one = await p.evaluate(async () => { const s = window.__studio, m = await s.engine.exportMix({...s.project, limiter: false}); let a = 0, t = 0; for (let i = 0; i < 40000; ++i) a = Math.max(a, Math.abs(m.L[i])); for (const v of m.L) t = Math.max(t, Math.abs(v)); return [a, t]; });
  check(one[0] === 0 && one[1] > .01 && await p.locator('.lane:nth-child(1) .clip.off').count() === 1, '片段獨奏：蓋過靜音，伴奏也安靜，匯出一樣', one.join()); await p.screenshot({path: 'web-studio/dist/shots-clip-solo.png'});
  await p.click('#clipMute'); check(JSON.stringify([(await clip(1)).solo, (await clip(1)).mute]) === '[null,true]', '獨奏時按靜音：退出獨奏並靜音'); await p.click('#clipMute');
  await p.click('#clipSolo'); await p.evaluate(async w => { const s = window.__studio; await s.importFiles([new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], '新.wav')], s.project.tracks[1].id, 48000 * 20); }, wavB64);
  check(await p.evaluate(() => !window.__studio.project.tracks.some(t => t.clips.some(c => c.solo))) && /退出片段獨奏/.test(await p.textContent('#toast')), '獨奏時匯入新的：退出獨奏並說明'); await p.click('#btnUndo'); check((await clip(1)).solo === true, '復原一次，獨奏也回來'); await p.mouse.move(b.x + 200, b.y + 40); await p.click('#clipSolo');
  // 拖移、修剪照常；換語言、說明
  await p.mouse.move(b.x + 150, b.y + 45); await p.mouse.down(); await p.mouse.move(b.x + 230, b.y + 45, {steps: 5}); const gone = !await p.isVisible('#clipBar'); await p.mouse.up(); check(gone && (await clip(1)).at > 48000 && await p.isVisible('#clipBar'), '拖移時收起，放開後回到片段上'); const nb = await el.boundingBox(); await p.mouse.move(nb.x + 3, nb.y + 12); await p.mouse.down(); await p.mouse.move(nb.x + 60, nb.y + 12, {steps: 5}); await p.mouse.up(); check((await clip(1)).offset > 0, '左邊界照樣能修剪');
  await p.click('#btnHelp'); await p.hover('#clipGain'); check(/效果器之前/.test(await p.textContent('#helpTip')), '說明模式：旋鈕有說明', await p.textContent('#helpTip')); await p.keyboard.press('Escape');
  await p.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev, null, {timeout: 10000}); const saved = JSON.stringify(await clip(1)); await p.reload(); await p.waitForFunction(() => window.__studio?.project.tracks[1].clips.length); check(JSON.stringify(await clip(1)) === saved, '重新打開還在'); await c.close();
}
async function cut() {
  const c = await browser.newContext({viewport: {width: 1280, height: 800}}), p = await open(c);
  await p.evaluate(async w => { const s = window.__studio, f = n => new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], n); await s.importFiles([f('伴奏.wav')], 'backing'); await s.importFiles([f('唱.wav')], s.project.tracks[1].id, 48000); }, wavB64);
  const n = () => p.evaluate(() => window.__studio.project.tracks.map(t => t.clips.length).join()), b = await p.locator('.lane:nth-child(2) .clip').boundingBox(), pos = () => p.evaluate(() => window.__studio.ui.pos), rate = await p.evaluate(() => 48000 / window.__studio.ui.zoom);
  await p.evaluate(() => { window.__studio.ui.pos = 48000 * 60; }); await p.keyboard.press('s'); check(await n() === '1,1' && /不在片段上/.test(await p.textContent('#toast')), '播放線不在片段上：按 S 會說怎麼做');
  await p.mouse.click(b.x + 160, b.y + 50); const at = await pos(); check(Math.abs(at - 48000 - 160 * rate) < 3 * rate, '點片段：播放線跟到點的位置', String(at)); await p.keyboard.press('s'); const [x, y] = await p.evaluate(() => window.__studio.project.tracks[1].clips.map(k => k.at)); check(await n() === '1,2' && y === at, '接著按 S：從那裡剪開，別軌不動', [x, y].join());
  await p.click('#btnUndo'); await p.mouse.click(b.x + 200, b.y + 50); await p.focus('.th-row:nth-child(2) [data-act=vol]'); await p.keyboard.press('s'); check(await n() === '1,2', '剛調過音量滑桿，S 也有效'); await p.click('#btnUndo'); await p.mouse.click(b.x + 200, b.y + 50); await p.focus('.th-row:nth-child(2) [data-act=vol]'); await p.keyboard.press('Backspace'); check(await n() === '1,1', '焦點在音量滑桿時，刪除鍵不會刪片段');
  await p.mouse.click(b.x + 200, b.y + 50); await p.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'ㄋ', code: 'KeyS', bubbles: true}))); check(await n() === '1,2', '開著注音輸入法，S 也有效'); await p.click('#btnUndo');
  await p.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', {key: 'ß', code: 'KeyS', altKey: true, bubbles: true}))); check(await n() === '1,1', 'Option＋S 打的是符號，不會剪');
  const before = await pos(); await p.mouse.move(b.x + 100, b.y + 50); await p.mouse.down(); await p.mouse.move(b.x + 180, b.y + 50, {steps: 4}); await p.mouse.up(); check(await pos() === before, '拖移片段不會動到播放線'); await p.click('#btnUndo');
  await p.fill('#projName', ''); await p.type('#projName', 'sss'); check(await n() === '1,1' && await p.inputValue('#projName') === 'sss', '打歌名時不會剪'); await c.close();
}
async function layout() {
  const c = await browser.newContext({viewport: {width: 1280, height: 760}}), p = await open(c);
  // 強制顯示會佔位置的捲軸，左右兩欄才測得出錯位
  await p.addStyleTag({content: '.lanes-wrap::-webkit-scrollbar{width:14px;height:14px}.lanes-wrap{scrollbar-width:auto!important}'});
  const H = (sel = '.th-row') => p.evaluate(s => [...document.querySelectorAll(s)].map(e => Math.round(e.getBoundingClientRect().height)), sel), W = s => p.locator(s).boundingBox(), rev = () => p.evaluate(() => window.__studio.ui.rev);
  const zoomAt = async (dy, opt = {}) => { await p.evaluate(([dy, o]) => { const h = document.getElementById('trackHeaders'), r = h.getBoundingClientRect(), y = r.top + (o.y ?? 40); document.elementFromPoint(r.left + 60, y).dispatchEvent(new WheelEvent('wheel', {deltaY: dy, bubbles: true, cancelable: true, clientX: r.left + 60, clientY: y, ...o})); }, [dy, opt]); await p.waitForTimeout(50); };
  const grab = async (sel, dx, dy) => { const b = await W(sel); const x = b.x + Math.min(b.width / 2, 60), y = b.y + b.height / 2; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, {steps: 5}); await p.waitForTimeout(40); };
  const wide = () => p.evaluate(() => { const w = document.getElementById('lanesWrap'), r = w.getBoundingClientRect(); return [...document.querySelectorAll('.drop-zone')].every(z => { const b = z.getBoundingClientRect(); return Math.abs(b.left - r.left - 10) < 1.5 && Math.abs(r.left + w.clientWidth - b.right - 10) < 1.5; }); }); const wd = [await wide()]; await grab('#gripHead', 120, 0); await p.mouse.up(); await p.waitForTimeout(60); wd.push(await wide()); await p.evaluate(() => { document.getElementById('lanesWrap').scrollLeft = 300; }); await p.waitForTimeout(60); wd.push(await wide()); await p.evaluate(() => { document.getElementById('lanesWrap').scrollLeft = 0; }); check(wd.every(Boolean), '空專案的放檔案區佔滿看得到的時間軸，拉寬標頭、左右捲動也一樣', wd.join());
  await zoomAt(4000); await zoomAt(4000); for (let i = 0; i < 12; ++i) await zoomAt(400);
  const z = await p.evaluate(() => [...document.querySelectorAll('.drop-zone button')].every(b => { const r = b.getBoundingClientRect(), l = b.closest('.lane').getBoundingClientRect(); return r.top >= l.top && r.bottom <= l.bottom; })); check(z, '空專案縮到最小：匯入和錄音鈕還在自己那一軌裡', (await H()).join());
  await p.keyboard.press('Escape'); await p.click('#btnSettings'); await p.click('#setLayout'); await p.click('#settingsClose'); check((await H()).join() === '72,72', '設定裡可以恢復預設', (await H()).join());
  await p.evaluate(async w => { const s = window.__studio, f = n => new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], n); await s.importFiles([f('伴奏.wav')], 'backing'); for (let i = 0; i < 3; ++i) document.getElementById('btnAddVocal').click(); for (const t of s.project.tracks.slice(1)) await s.importFiles([f('唱.wav')], t.id, 48000); }, wavB64);
  await p.waitForTimeout(300); const same = async () => (await H()).join() === (await H('.lane')).join();
  await zoomAt(-100); const up = await H(); check(up.every(h => h > 72) && await same(), '在標頭往上滾：所有軌一起變高，左右一致', up.join()); await zoomAt(100); check((await H()).every(h => Math.abs(h - 72) <= 1), '往下滾回來');
  await zoomAt(3, {deltaX: 40}); await zoomAt(0); check((await H()).every(h => Math.abs(h - 72) <= 1), '水平滑動不會改高度'); for (let i = 0; i < 20; ++i) await zoomAt(-3); check((await H())[0] > 76, '觸控板小量連續滑動也有反應', String((await H())[0]));
  const y0 = await p.evaluate(() => document.getElementById('lanesWrap').scrollTop); await p.mouse.move(700, 300); await p.mouse.wheel(0, 60); await p.waitForTimeout(80); const hh = await H(); check(await p.evaluate(() => document.getElementById('lanesWrap').scrollTop) >= y0 && hh.join() === (await H()).join(), '在時間軸滾動不改高度');
  await p.waitForTimeout(200); await zoomAt(300, {altKey: true}); check((await H()).join() === hh.join(), 'Alt＋滾輪是捲動，不縮放');
  // 每軌單獨拖
  await p.click('#btnSettings'); await p.click('#setLayout'); await p.click('#settingsClose'); await p.evaluate(() => { document.getElementById('lanesWrap').scrollTop = 0; }); await p.waitForTimeout(80);
  const sel = await p.evaluate(() => window.__studio.ui.sel); await grab('.th-row:nth-child(3) .grip', 0, 48); await p.mouse.up(); const one = await H(); check(one.join() === '72,72,120,72,72' && await same() && await p.evaluate(() => window.__studio.ui.sel) === sel, '拖一軌的下緣：只改那一軌，不會變成選軌', one.join());
  await zoomAt(-100); const r = await H(); check(Math.abs(r[2] / r[0] - 120 / 72) < .03, '整體縮放保留手動調的比例', r.join()); for (let i = 0; i < 14; ++i) await zoomAt(400); const lo = await H(); for (let i = 0; i < 6; ++i) await zoomAt(-100); const hi = await H(); check(lo.every(h => h >= 32) && Math.abs(hi[2] / hi[0] - 120 / 72) < .05, '縮到底再放大，比例還在', `${lo.join()} → ${hi.join()}`);
  // 對齊與定點
  for (let i = 0; i < 6; ++i) await zoomAt(-200, {y: 60}); const line = () => p.evaluate(() => { const t = s => [...document.querySelectorAll(s)].map(e => e.getBoundingClientRect().top), a = t('.th-row'), b = t('.lane'); return Math.max(...a.map((v, i) => Math.abs(v - b[i]))); });
  await p.evaluate(() => { document.getElementById('lanesWrap').scrollTop = 1e5; }); await p.waitForTimeout(80); check(await line() < 1.5, '有捲軸時捲到底，左右還是對齊', String(await line()));
  await p.evaluate(() => { document.getElementById('lanesWrap').scrollTop = 200; }); await p.waitForTimeout(300); const under = () => p.evaluate(() => { const r = document.getElementById('trackHeaders').getBoundingClientRect(), row = document.elementFromPoint(r.left + 60, r.top + 150).closest('.th-row'), b = row.getBoundingClientRect(); return [row.dataset.track, (r.top + 150 - b.top) / b.height]; });
  const a = await under(); for (let i = 0; i < 3; ++i) await zoomAt(60, {y: 150}); const b = await under(); check(a[0] === b[0] && Math.abs(a[1] - b[1]) < .03 && await line() < 1.5, '縮放時，游標下的軌留在原處', [a, b].join('｜'));
  { const st = () => p.evaluate(() => [document.getElementById('lanesWrap').scrollTop, document.getElementById('trackHeaders').scrollTop]); await p.waitForTimeout(250); await zoomAt(20, {y: 45}); const s0 = await st(); await zoomAt(90, {y: 45, altKey: true}); const s1 = await st(); await zoomAt(-6, {y: 45}); const s2 = await st(); check(s1[0] > s0[0] + 40 && Math.abs(s1[0] - s1[1]) < 1 && Math.abs(s2[0] - s1[0]) < 20, 'Alt 捲動後馬上縮放，不會跳回捲動前', [s0, s1, s2].map(x => x[0]).join()); }
  { const top = () => p.evaluate(() => ['lanesWrap', 'trackHeaders'].map(i => Math.round(document.getElementById(i).scrollTop)).join()), t0 = await top(), bad = []; for (const [n, f] of [['靜音', () => p.evaluate(() => document.querySelector('.th-row:nth-child(3) [data-act=mute]').click())], ['選軌', () => p.evaluate(() => document.querySelector('.th-row:nth-child(4) .th-name').click())], ['復原', () => p.click('#btnUndo')], ['水平縮放', () => p.click('#btnZoomIn')], ['縮回', () => p.click('#btnZoomOut')]]) { await f(); await p.waitForTimeout(60); if (await top() !== t0) bad.push(n + await top()); } check(t0 !== '0,0' && !bad.length, '放大捲下去之後，靜音、選軌、復原、水平縮放都不會跳回最上面', `${t0} ${bad.join()}`); }
  { await p.setViewportSize({width: 800, height: 760}); await p.click('#btnSettings'); await p.click('#setLayout'); await p.click('#settingsClose'); await p.waitForTimeout(80); check(await p.isVisible('.th-row:nth-child(2) .pan-range') && await p.isVisible('.th-row:nth-child(2) .th-db'), '窄視窗的預設版面：左右聲道和 dB 都在'); await p.setViewportSize({width: 1280, height: 760}); await p.waitForTimeout(80);
    await p.evaluate(() => { window.__studio.ui.pos = 96000; }); await grab('.th-row:nth-child(2) .grip', 0, 40); await p.mouse.up(); await p.keyboard.press('Home'); check((await H())[1] === 112 && await p.evaluate(() => window.__studio.ui.pos) === 0, '拖完分隔線按 Home：回到開頭，大小不變');
    const s0 = await p.evaluate(() => window.__studio.ui.sel); await grab('.th-row:nth-child(1) .grip', 0, -70); await p.mouse.up(); check(await p.evaluate(() => window.__studio.ui.sel) === s0, '拖過頭放在軌上，不會變成選軌'); await p.waitForTimeout(80); await grab('.th-row:nth-child(1) .grip', 0, -20); await p.keyboard.press('Escape'); await p.mouse.up(); check(await p.evaluate(() => window.__studio.ui.sel) === s0, '按 Esc 取消後放開，也不會變成選軌'); await p.waitForTimeout(80); await p.click('.th-row:nth-child(4) .th-name'); check(await p.evaluate(() => window.__studio.ui.sel === window.__studio.project.tracks[3].id), '接著點軌還是選得到'); }
  // 取消、全部一起、雙擊
  await p.click('#btnSettings'); await p.click('#setLayout'); await p.click('#settingsClose'); await p.waitForTimeout(80);
  await grab('.th-row:nth-child(1) .grip', 0, 60); const mid = await H(); await p.keyboard.press('Escape'); await p.mouse.up(); check(mid[0] === 132 && (await H())[0] === 72, '拖到一半按 Esc：退回原本大小');
  await p.focus('.th-row:nth-child(1) .grip'); await p.keyboard.press('Enter'); await grab('.th-row:nth-child(1) .grip', 0, 60); await p.waitForTimeout(450); await p.keyboard.press('Escape'); await p.mouse.up(); await p.waitForTimeout(100); const kept = await p.evaluate(() => new Promise(r => { const q = indexedDB.databases().then(async l => { for (const d of l) { const db = await new Promise(k => { const o = indexedDB.open(d.name); o.onsuccess = () => k(o.result); }); for (const n of db.objectStoreNames) { const v = await new Promise(k => { const g = db.transaction(n).objectStore(n).get('layout'); g.onsuccess = () => k(g.result); g.onerror = () => k(null); }).catch(() => null); if (v) { db.close(); return r(JSON.stringify(v.value ?? v)); } } db.close(); } r('none'); }); })); check(/rows/.test(kept) && !/backing/.test(kept), '取消的大小不會被存起來', kept);
  await grab('.th-row:nth-child(1) .grip', 0, 20); await p.evaluate(() => document.querySelector('[data-act=mute]').click()); const q = await W('.th-row:nth-child(1) .grip'); await p.mouse.move(q.x + 60, q.y + 23, {steps: 3}); await p.waitForTimeout(40); await p.mouse.up(); check((await H())[0] > 105, '拖到一半畫面重畫，拖拉不會斷', (await H()).join()); await p.click('#btnUndo');
  await p.dblclick('.th-row:nth-child(1) .grip', {position: {x: 60, y: 3}}); check((await H())[0] === 72, '雙擊恢復這一軌');
  await p.keyboard.down('Control'); await grab('.th-row:nth-child(1) .grip', 0, 28); await p.mouse.up(); await p.keyboard.up('Control'); check((await H()).every(h => h === 100), 'Ctrl＋拖：全部一起改', (await H()).join());
  // 標頭寬、調聲台高
  await grab('#gripHead', 80, 0); await p.mouse.up(); check(Math.abs((await W('.headers-col')).width - 328) < 2, '拖標頭右緣：變寬', String((await W('.headers-col')).width)); await grab('#gripHead', -400, 0); await p.mouse.up();
  const fit = () => p.evaluate(() => [...document.querySelectorAll('.th-row')].every(r => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('.th-name,button,input')].filter(e => e.offsetParent).every(e => { const k = e.getBoundingClientRect(); return k.width > 0 && k.right <= b.right + 1 && k.bottom <= b.bottom + 1 && k.top >= b.top - 1; }); }));
  check((await W('.headers-col')).width === 150 && await fit() && await p.isVisible('.th-row:nth-child(2) [data-act=arm]'), '最窄：控制項沒有擠破，錄音鈕還在'); await p.screenshot({path: 'web-studio/dist/shots-layout-narrow.png'});
  for (let i = 0; i < 14; ++i) await zoomAt(400); check((await H()).every(h => h === 32) && await fit(), '又窄又矮：軌名和按鈕都在', (await H()).join()); await p.dblclick('#gripHead', {position: {x: 3, y: 300}}); check((await W('.headers-col')).width === 248 && await fit(), '雙擊恢復寬度'); await p.screenshot({path: 'web-studio/dist/shots-layout-short.png'});
  // 矮軌的片段小列
  const cb = await W('.lane:nth-child(2) .clip'); await p.mouse.move(cb.x + 200, cb.y + 10); await p.mouse.down(); await p.mouse.up(); const hov = await p.isVisible('#clipBar'), c0 = () => p.evaluate(() => { const c = window.__studio.project.tracks[1].clips[0]; return [c.at, c.gain ?? 0]; }), was = await c0(); await p.mouse.move(cb.x + 21, cb.y + 10); await p.mouse.down(); await p.mouse.move(cb.x + 101, cb.y + 10, {steps: 5}); await p.mouse.up(); const got = await c0(); check(!hov && got[0] > was[0] && got[1] === was[1], '矮軌：選取後從左邊拖，是移動片段，不會改到增益', [was, got].join('｜')); await p.click('#btnUndo');
  await p.locator('.lane:nth-child(1) .clip').focus(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(50); const bb = await W('#clipBar'), lb = await W('.lane:nth-child(2)'); check(bb && bb.y >= lb.y && bb.y + bb.height <= lb.y + lb.height, '矮軌：用鍵盤選到片段時小列會出現，而且不超出這一軌', JSON.stringify([bb, lb])); await p.keyboard.press('Tab'); await p.mouse.move(bb.x + 40, bb.y + 12); await p.mouse.move(bb.x + 44, bb.y + 12); check(!await p.isVisible('#clipBar') && await p.evaluate(() => !!document.activeElement.closest('.clip')), '矮軌：滑鼠碰到鍵盤叫出的小列就讓開，焦點回到片段'); await p.evaluate(() => document.activeElement.blur());
  const r1 = await rev(), w0 = (await W('.pool')).height; await p.click('#btnRack'); await p.waitForTimeout(80); const k0 = (await W('#rack')).height; await grab('#gripRack', 0, -60); await p.mouse.up(); const k1 = (await W('#rack')).height; check(Math.abs(k1 - k0 - 60) < 2 && w0 > 0, '拖調聲台上緣：變高', `${k0}→${k1}`); await grab('#gripRack', 0, -900); await p.mouse.up(); check((await W('#lanesWrap')).height >= 99, '拉到最高，時間軸還留得住', String((await W('#lanesWrap')).height));
  await p.setViewportSize({width: 1000, height: 560}); await p.waitForTimeout(150); check((await W('#lanesWrap')).height >= 95 && await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), '視窗縮小會跟著縮', String((await W('#lanesWrap')).height)); await p.setViewportSize({width: 900, height: 270}); await p.waitForTimeout(150); { const lh = (await W('#lanesWrap')).height, shut = await p.getAttribute('#btnRack', 'aria-expanded'), inside = await p.evaluate(() => [...document.querySelectorAll('#rackBody button,#rackBody input,#gripRack')].some(e => e.offsetParent)); await p.click('#btnRack'); check(lh >= 99 && shut === 'false' && !inside && /太矮/.test(await p.textContent('#toast')), '視窗極矮：調聲台先收著並說明，時間軸還在', [lh, shut, inside].join()); await p.setViewportSize({width: 900, height: 420}); await p.waitForTimeout(150); const v = await p.evaluate(() => ['valuemin', 'valuenow', 'valuemax'].map(k => Number(document.getElementById('gripRack').getAttribute('aria-' + k)))); check(await p.getAttribute('#btnRack', 'aria-expanded') === 'true' && v[0] <= v[1] && v[1] <= v[2] && (await W('#lanesWrap')).height >= 99, '視窗變高：自動打開，分隔線的範圍是對的', v.join()); await p.evaluate(() => document.activeElement.blur()); } await p.setViewportSize({width: 1280, height: 760}); await p.waitForTimeout(150); await grab('#gripRack', 0, -900); await p.mouse.up();
  await p.click('#btnRack'); await p.click('#btnRack'); await p.waitForTimeout(80); const k2 = (await W('#rack')).height; check(k2 > k1, '收起再打開，高度還在', String(k2));
  // 鍵盤
  await p.focus('.th-row:nth-child(2) .grip'); const f0 = (await H())[1]; await p.keyboard.press('ArrowDown'); const f1 = (await H())[1], now = await p.getAttribute('.th-row:nth-child(2) .grip', 'aria-valuenow'); await p.keyboard.press('Home'); check(f1 === f0 + 10 && Number(now) === f1 && (await H())[1] === 32 && await p.evaluate(() => document.activeElement.classList.contains('grip')), '方向鍵和 Home 調單軌高度，焦點還在', [f0, f1, now].join());
  await p.keyboard.press('Enter'); await p.evaluate(() => document.activeElement.blur()); const g0 = (await H())[0]; await p.keyboard.press('PageUp'); check((await H()).every(h => h > g0), 'Page Up 放大所有軌', (await H()).join());
  for (let i = 0; i < 6; ++i) await p.keyboard.press('PageUp'); await p.focus('.th-row:nth-child(1) [data-act=vol]'); for (let i = 0; i < 9; ++i) await zoomAt(400); check(await p.evaluate(() => document.activeElement.classList.contains('grip')), '滑桿收起來時，焦點移到同一軌的分隔線');
  await p.click('#btnHelp'); await p.hover('#gripHead'); check(/寬度/.test(await p.textContent('#helpTip')), '說明模式：分隔線有說明'); await p.keyboard.press('Escape');
  check(await rev() === r1, '調整大小不改專案', `${r1}→${await rev()}`); await grab('#gripHead', 50, 0); await p.mouse.up(); await p.waitForTimeout(500); await p.waitForFunction(() => window.__studio.ui.savedRev === window.__studio.ui.rev); const last = [(await H()).join(), (await W('.headers-col')).width].join('｜'); await p.reload(); await p.waitForFunction(() => window.__studio?.project.tracks.length === 5); await p.waitForTimeout(200); check([(await H()).join(), (await W('.headers-col')).width].join('｜') === last, '重新整理後，大小還在', last);
  await c.close();
}
const unzip = b => { const out = {}; for (let o = 0; b.readUInt32LE(o) === 0x04034b50;) { const n = b.readUInt32LE(o + 18), k = b.readUInt16LE(o + 26), at = o + 30 + k; out[b.subarray(o + 30, at).toString()] = b.subarray(at, at + n); o = at + n; } return out; };
const wavF = b => { const ch = b.readUInt16LE(22), n = b.readUInt32LE(54) / 4, x = new Float32Array(n); for (let i = 0; i < n; ++i) x[i] = b.readFloatLE(58 + i * 4); return {code: b.readUInt16LE(20), bits: b.readUInt16LE(34), rate: b.readUInt32LE(24), ch, frames: n / ch, x}; };
async function stems() {
  for (const phone of [false, true]) {
    const who = phone ? '手機' : '桌機', c = await browser.newContext(phone ? {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, acceptDownloads: true} : {viewport: {width: 1280, height: 800}, acceptDownloads: true}), p = await open(c);
    await p.evaluate(async w => { const s = window.__studio, f = n => new File([Uint8Array.from(atob(w), x => x.charCodeAt(0))], n); await s.importFiles([f('伴奏.wav')], 'backing'); await s.importFiles([f('主唱.wav')], s.project.tracks[1].id, 0); await s.ensureAudio(); s.doc.change('t', q => { q.name = '夜/雨'; q.tracks[1].clips[0].gain = 24; q.tracks[1].vol = 6; q.tracks[1].pan = -1; }); s.addTool(s.project.tracks[1].id, 'eq'); s.sync(); }, wavB64);
    const want = async tap => {
      if (phone) { await p.tap('[data-act=stems]'); await p.tap(`.taps label:has([value=${tap}])`); await p.screenshot({path: 'web-studio/dist/shots-stems-m.png'}); await p.tap('[data-act=stems-go]'); await p.waitForSelector('[data-act=download]', {timeout: 30000}); const [d] = await Promise.all([p.waitForEvent('download'), p.tap('[data-act=download]')]); await p.tap('[data-act=sheet-close]'); return d; }
      if (!await p.isVisible('#exportDlg')) await p.click('#btnExport'); await p.click('#exportDlg .seg label:has([value=stems])'); await p.click(`.taps label:has([value=${tap}])`); await p.screenshot({path: 'web-studio/dist/shots-stems.png'}); const [d] = await Promise.all([p.waitForEvent('download', {timeout: 30000}), p.click('#exportGo')]); return d;
    };
    const got = {}; for (const tap of ['pre-fx', 'pre-fader', 'post-fader']) { const d = await want(tap), z = unzip(readFileSync(await d.path())); got[tap] = {name: d.suggestedFilename(), files: Object.keys(z), w: Object.values(z).map(wavF)}; }
    const a = got['pre-fx'], f = got['pre-fader'], q = got['post-fader'];
    check(a.name === '夜_雨_stems_pre-fx.zip' && a.files.join() === '01_伴奏_pre-fx.wav,02_人聲 1_pre-fx.wav', `${who}分軌：一個 ZIP，每軌一個檔`, `${a.name}：${a.files.join('、')}`);
    check(Object.values(got).every(g => g.w.every(w => w.code === 3 && w.bits === 32 && w.rate === 48000 && w.frames === g.w[0].frames)) && a.w[1].ch === 1 && f.w[1].ch === 1 && q.w[1].ch === 2, `${who}分軌：32-bit 浮點、等長、聲道對`, Object.values(got).map(g => g.w.map(w => `${w.ch}ch ${w.frames}`).join()).join('｜'));
    const top = w => { let m = 0; for (const v of w.x) m = Math.max(m, Math.abs(v)); return m; }, right = w => { let m = 0; for (let i = 1; i < w.x.length; i += 2) m = Math.max(m, Math.abs(w.x[i])); return m; };
    check(top(a.w[1]) > 1.2 && right(q.w[1]) < 1e-6 && top(q.w[1]) > top(f.w[1]) * 1.9, `${who}分軌：超過 0 dBFS 沒被削掉，Post-Fader 才有音量和左右`, [a, f, q].map(g => top(g.w[1]).toFixed(2)).join('／'));
    if (!phone) { check(/2 軌都封好了/.test(await p.textContent('#exportStatus')), '說明匯出了幾軌', await p.textContent('#exportStatus')); await p.click('#exportDlg .seg label:has([value=mix])'); check(await p.isVisible('#limiterRow') && !await p.isVisible('#expTaps') && /WAV/.test(await p.textContent('#exportGo')), '換回立體聲混音：恢復原本的畫面'); await p.click('#exportClose');
      await p.evaluate(() => { const s = window.__studio; s.doc.change('m', q => { for (const t of q.tracks) t.mute = true; }); s.sync(); }); await p.click('#btnExport'); await p.click('#exportDlg .seg label:has([value=stems])'); check(/已靜音/.test(await p.textContent('#exportList')), '靜音的軌：列出來並說不匯出'); await p.click('#exportGo'); await p.waitForFunction(() => /沒有分軌可以匯出/.test(document.getElementById('exportStatus').textContent), null, {timeout: 8000}).then(() => check(true, '全部靜音：不給空的 ZIP'), () => check(false, '全部靜音：不給空的 ZIP')); }
    else {
      await p.tap('[data-act=stems]'); await p.selectOption('#mOne', {index: 2}); await p.screenshot({path: 'web-studio/dist/shots-stems-one.png'}); await p.tap('[data-act=stems-go]'); await p.waitForSelector('[data-act=download]', {timeout: 30000}); check(/32-bit/.test(await p.textContent('dialog .m-meta')), '手機：單軌寫明 32-bit'); const [one] = await Promise.all([p.waitForEvent('download'), p.tap('[data-act=download]')]), w = wavF(readFileSync(await one.path())); await p.tap('[data-act=sheet-close]');
      check(one.suggestedFilename() === '夜_雨_人聲 1_post-fader.wav' && w.code === 3 && w.frames === q.w[1].frames && w.x.every((v, i) => v === q.w[1].x[i]), '手機：可以只匯出一軌，和 ZIP 裡的一樣', one.suggestedFilename());
      const keep = await p.evaluate(() => { const s = window.__studio, k = JSON.stringify(s.project); for (const x of Object.values(s.project.sources)) x.frames = 48000 * 890; for (const t of s.project.tracks) for (const c of t.clips) c.length = 48000 * 890; return k; }); await p.tap('[data-act=stems]'); check(await p.evaluate(() => document.querySelector('#mOne option').disabled && document.querySelector('#mOne').value !== '') && /一軌一軌/.test(await p.textContent('#mBig')), '手機：整包太大時改成一軌一軌', await p.textContent('#mOne option')); await p.screenshot({path: 'web-studio/dist/shots-stems-big.png'}); await p.tap('[data-act=sheet-close]'); await p.evaluate(k => Object.assign(window.__studio.project, JSON.parse(k)), keep);
      await p.evaluate(() => { const s = window.__studio; s.doc.change('m', q => { q.tracks[1].clips[0].mute = true; }); s.mob.paint(); }); await p.waitForSelector('.m-odd'); await p.tap('[data-act=clips-on]'); await p.waitForTimeout(100); check(await p.evaluate(() => !window.__studio.project.tracks[1].clips[0].mute) && !await p.isVisible('.m-odd'), '手機：看得到有片段被靜音，按一下恢復'); }
    await c.close();
  }
}
const pick = process.argv.slice(2);
try { await Promise.all([rack, help, language, calm, effects, local, loading, devices, clips, stems, layout, cut].filter(f => !pick.length || pick.includes(f.name)).map(f => f().catch(e => check(false, `${f.name} 中斷`, String(e.message).slice(0, 1500))))); }
finally { await browser.close(); site.close(); }
const bye = setTimeout(() => process.exit(process.exitCode), 3000); bye.unref();
check(!errors.length, '沒有程式錯誤', errors.join(' | ').slice(0, 300));
console.log(`\n${results.filter(Boolean).length}/${results.length} 過`);
process.exitCode = results.every(Boolean) ? 0 : 1;
