// SPDX-License-Identifier: AGPL-3.0-only
// Screenshots of each tool panel. Run from studio/: node web-studio/tests/shots.mjs
import {resolve} from 'node:path';
import {mkdirSync} from 'node:fs';
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24} from '../src/core/wav.mjs';
const out = resolve('web-studio/dist/shots');
const backing = Buffer.from(wav24(voice(48000, 2, 10).map(x => x.map(v => v * .5)), 48000).bytes).toString('base64');
const vocal = Buffer.from(wav24(voice(48000, 1, 8), 48000).bytes).toString('base64');
mkdirSync(out, {recursive: true});
const site = await serve(), browser = await launch();
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  await page.goto(site.url('&nostorage').replace('zh-TW', process.env.LANG_ID ?? 'zh-TW'));
  await page.waitForFunction(() => window.__studio);
  await page.evaluate(async ([b, v]) => {
    const f = (s, n) => new File([Uint8Array.from(atob(s), c => c.charCodeAt(0))], n, {type: 'audio/wav'});
    const s = window.__studio;
    await s.importFiles([f(b, '測試伴奏.wav')], 'backing');
    await s.importFiles([f(v, '測試主唱.wav')], s.project.tracks[1].id, 48000);
  }, [backing, vocal]);
  await page.click('#btnRack');
  await page.click('[data-preset="pitchy"]');
  for (const id of ['space', 'hush']) await page.evaluate(([id]) => { const s = window.__studio; s.addTool(s.project.tracks[1].id, id); }, [id]);
  await page.waitForTimeout(500);
  await page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id) && s.engine.result(t.id)); }, null, {timeout: 120000});
  await page.evaluate(() => { window.__studio.ui.pos = 48000 * 3.9; });
  for (const id of ['magnet', 'ride', 'eq', 'ess', 'glue', 'push', 'space', 'hush']) {
    await page.click(`.tool-sticker[data-tool="${id}"] img`);
    await page.waitForTimeout(250);
    await page.locator('.rack').screenshot({path: `${out}/tool-${id}.png`});
  }
  await page.click('.tool-sticker[data-tool="magnet"] img');
  await page.screenshot({path: `${out}/main-magnet.png`});
  for (const [btn, name, close] of [['#btnPrivacy', 'privacy', '#privacyClose'], ['#btnLegal', 'legal', '#legalClose'], ['#saveChip', 'data', '#dataClose'], ['#btnExport', 'export', '#exportClose']]) {
    await page.click(btn); await page.waitForTimeout(300); await page.screenshot({path: `${out}/dlg-${name}.png`}); await page.click(close);
  }
  await page.click('#latChip'); await page.waitForTimeout(200);
  await page.screenshot({path: `${out}/latency-dialog.png`});
} finally { await browser.close(); site.close(); }
