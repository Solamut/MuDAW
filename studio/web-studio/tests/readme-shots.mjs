// SPDX-License-Identifier: AGPL-3.0-only
// README screenshots, written to docs/images/mujiu/. Run from studio/: node web-studio/tests/readme-shots.mjs
import {mkdirSync} from 'node:fs';
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24} from '../src/core/wav.mjs';
const out = '../docs/images/mujiu', b64 = (ch, s, g) => Buffer.from(wav24(voice(48000, ch, s).map(x => x.map(v => v * g)), 48000).bytes).toString('base64');
const audio = [b64(2, 24, 1.6), b64(1, 9, 2.4), b64(1, 7, 1.8)];
mkdirSync(out, {recursive: true});
const site = await serve(), browser = await launch();
try {
  for (const [lang, end, song, names] of [['zh-TW', '', '雨夜練唱', ['伴奏', '主歌', '副歌', '和聲']], ['en', '-en', 'Rainy night', ['Backing', 'Verse', 'Chorus', 'Harmony']]]) for (const phone of [false, true]) {
    const c = await browser.newContext(phone ? {viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true} : {viewport: {width: 1280, height: 720}, deviceScaleFactor: 1.5}), page = await c.newPage();
    await page.goto(site.url().replace('zh-TW', lang)); await page.waitForFunction(() => window.__studio);
    await page.evaluate(async ([a, n]) => {
      const s = window.__studio, f = (k, name) => new File([Uint8Array.from(atob(a[k]), x => x.charCodeAt(0))], `${name}.wav`), R = 48000;
      await s.importFiles([f(0, n[0])], 'backing'); const v = s.project.tracks[1].id;
      await s.importFiles([f(1, n[1])], v, R); await s.importFiles([f(2, n[2])], v, 12 * R);
      s.doc.change('x', p => { p.tracks[1].clips[1].gain = 3; });
    }, [audio, names]);
    { const n = page.locator(phone ? '#mName' : '#projName'); await n.fill(song); await n.press('Tab'); }
    const idle = () => page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id) && s.engine.result(t.id)); }, null, {timeout: 60000});
    if (phone) { await page.locator('[data-act=preset]').first().tap(); await page.waitForTimeout(400); await idle(); await page.waitForTimeout(9000); await page.evaluate(() => { scrollTo(0, 0); window.__studio.ui.pos = 48000 * 4; window.__studio.mob.tick(); }); await page.waitForTimeout(300); await page.screenshot({path: `${out}/phone${end}.png`}); }
    else {
      await page.click('#btnRack'); await page.locator('[data-preset]').first().click(); await page.waitForTimeout(400); await idle();
      await page.evaluate(() => { window.__studio.ui.pos = 48000 * 3.9; }); await page.click('.tool-sticker[data-tool="eq"] img'); await page.waitForTimeout(1500);
      const b = await page.locator('.lane:nth-child(2) .clip').first().boundingBox(); await page.mouse.move(b.x + 220, b.y + 45); await page.waitForTimeout(8000);
      await page.screenshot({path: `${out}/studio${end}.png`});
      await page.click('#btnExport'); await page.click('#exportDlg .seg label:has([value=stems])'); await page.locator('#exportDlg').screenshot({path: `${out}/stems${end}.png`});
    }
    await c.close();
  }
} finally { await browser.close(); site.close?.(); }
process.exit();
