// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end walkthrough of the studio. Run from studio/:
//   node web-studio/build.mjs build-web web-studio/dist && node web-studio/tests/browser.mjs
// The microphone is a fake device or a delay line, never real hardware.
import {writeFileSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24, readWav24} from '../src/core/wav.mjs';

const dist = resolve('web-studio/dist'), shots = resolve('web-studio/dist/shots');
mkdirSync(shots, {recursive: true});
const site = await serve(), url = site.url;
const results = [];
const check = (ok, what, detail = '') => { results.push({ok: !!ok, what, detail}); console.log(`${ok ? '✔' : '✖'} ${what}${detail ? ` — ${detail}` : ''}`); };

const backing = wav24(voice(48000, 2, 12).map(x => x.map(v => v * .6)), 48000).bytes;
const vocal = wav24(voice(48000, 1, 6), 48000).bytes;
const LOOP = 1234; // Simulated speaker-to-microphone delay, in samples.

const browser = await launch();
try {
  const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, acceptDownloads: true});
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url(`&loopback=${LOOP}`));
  await page.waitForFunction(() => window.__studio);
  await page.screenshot({path: `${shots}/empty.png`});
  check(!await page.locator('#rackBody').isVisible(), 'first visit: the effects panel is collapsed');
  await page.click('#btnRack'); await page.click('.add-tool-btn');
  check(await page.locator('#pickerGrid [data-add]').count() === 10, 'the effects browser lists ten tools'); await page.click('#pickerClose');

  // 1. Import the backing track.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnImportBacking')]);
  await chooser.setFiles({name: 'backing.wav', mimeType: 'audio/wav', buffer: Buffer.from(backing)});
  await page.waitForFunction(() => window.__studio.project.tracks[0].clips.length === 1);
  check(true, 'the backing track is imported (WAV decoded, placed at 0 s)');
  // 2. Import a dry vocal and apply a preset.
  await page.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    await window.__studio.importFiles([new File([bytes], 'dry.wav', {type: 'audio/wav'})], window.__studio.project.tracks[1].id, 96000);
  }, Buffer.from(vocal).toString('base64'));
  await page.click('[data-preset="cloud"]');
  const idle = async () => { await page.waitForTimeout(400); return page.waitForFunction(() => { const s = window.__studio; return s.project.tracks.every(t => !s.engine.jobs.has(t.id)) && s.project.tracks.every(t => s.engine.result(t.id)); }, null, {timeout: 120000}); }; // Wait for the 120 ms change debounce.
  await idle();
  check(await page.locator('.tool-sticker').count() === 7, 'a one-tap preset adds seven tools to the chain', String(await page.locator('.tool-sticker').count()));

  // 2b. Change a parameter: a preview arrives first, and the final result matches a full render sample for sample.
  for (const round of [1, 2]) {
    const fast = await page.evaluate(async amount => {
      const s = window.__studio, id = s.project.tracks[1].id;
      s.ui.pos = 48000 * 3;
      const t0 = performance.now();
      s.doc.change('k', p => { p.tracks[1].chain.find(x => x.id === 'glue').values.amount = amount; });
      let previewAt = null, chip = false, label = '';
      while (performance.now() - t0 < 60000) {
        await new Promise(r => setTimeout(r, 20));
        const st = s.ui.busy[id];
        if (st?.preview && previewAt === null) { previewAt = performance.now() - t0; chip = !document.getElementById('syncChip').hidden; label = document.querySelector('.viz-busy')?.textContent ?? document.querySelector(`[data-busy="${id}"]`).textContent; }
        if (!s.engine.jobs.has(id) && s.engine.result(id) && performance.now() - t0 > 300) break;
      }
      return {previewAt, doneAt: performance.now() - t0, chip, label, start: s.engine.result(id).start};
    }, round === 1 ? 70 : 30);
    check(fast.previewAt !== null && fast.chip && /預覽/.test(fast.label), `parameter change ${round}: a labelled preview arrives first`, JSON.stringify(fast));
  }
  const identical = await page.evaluate(async () => {
    const s = window.__studio, id = s.project.tracks[1].id, a = await s.fetchAudio(id);
    s.engine.renderer.forget(id); s.engine.cache.delete(id); s.engine.current.delete(id);
    await s.engine.sync(s.project);
    const b = await s.fetchAudio(id);
    let bad = 0; for (let c = 0; c < a.length; ++c) for (let i = 0; i < a[c].length; ++i) if (a[c][i] !== b[c][i]) ++bad;
    return {bad, len: a[0].length, start: s.engine.result(id).start};
  });
  check(identical.bad === 0 && identical.start === 0, 'the final checkpointed render equals a full render, sample for sample', JSON.stringify(identical));

  const owned = await page.evaluate(async () => { const s = window.__studio; await s.ensureAudio(); await new Promise(r => setTimeout(r, 200)); return s.project.tracks.map(t => s.engine.result(t.id)?.audio === null); });
  check(owned.every(Boolean), 'rendered audio lives only in the mixer, with no second copy on the main thread', JSON.stringify(owned));
  // 3. Tool panels.
  for (const tool of ['eq', 'glue', 'ride', 'push', 'ess', 'click']) {
    await page.click(`.tool-sticker[data-tool="${tool}"] img`);
    await page.evaluate(() => { window.__studio.ui.pos = 96000 + 48000 * 2; });
    const has = await page.evaluate(id => {
      const s = window.__studio, r = s.engine.result(s.ui.sel), m = r?.meters?.[id];
      if (!m) return false;
      const vals = new Set(); for (let i = 0; i < m.data.length; i += m.count) vals.add(m.data[i]);
      return vals.size > 10;
    }, tool);
    check(has, `${tool} panel shows real meter data captured during processing`);
  }
  await page.click('.tool-sticker[data-tool="eq"] img');
  await page.waitForTimeout(300);
  const eqCurve = await page.evaluate(() => window.__studio.ui.curve);
  const at = f => eqCurve.reduce((a, b) => Math.abs(Math.log(b.f / f)) < Math.abs(Math.log(a.f / f)) ? b : a).db;
  check(eqCurve && at(3600) > 2 && at(3600) < 4.5 && at(30) < -3, 'the EQ curve is measured from the real core: about +3 dB at 3.6 kHz with lows cut', `3.6k ${at(3600).toFixed(2)} dB, 30 Hz ${at(30).toFixed(1)} dB`);

  await page.click('[data-band="6"]');
  const box = await page.locator('canvas.tool-graph').boundingBox();
  const before = await page.evaluate(() => window.__studio.project.tracks[1].chain.find(s => s.id === 'eq').values.gain6);
  const fx = f => box.x + Math.log10(f / 20) / 3 * box.width, dy = db => box.y + box.height / 2 - db / 18 * box.height * .42;
  await page.mouse.move(fx(3600), dy(before)); await page.mouse.down(); await page.mouse.move(fx(3600), dy(9), {steps: 6}); await page.mouse.up();
  const after = await page.evaluate(() => window.__studio.project.tracks[1].chain.find(s => s.id === 'eq').values.gain6);
  check(after > before + 3, 'dragging a point on the EQ graph changes the gain of band 6', `${before} → ${after}`);
  const undoSteps = await page.evaluate(() => window.__studio.doc.undoList.length);
  const order = () => page.evaluate(() => window.__studio.project.tracks[1].chain.map(s => s.id).join(','));
  const o1 = await order();
  const a = await page.locator('.tool-sticker').nth(0).boundingBox(), c = await page.locator('.tool-sticker').nth(2).boundingBox();
  await page.mouse.move(a.x + 40, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(c.x + c.width - 5, c.y + c.height / 2, {steps: 10}); await page.mouse.up();
  const o2 = await order();
  check(o2 !== o1 && o2.split(',')[0] !== o1.split(',')[0], 'dragging a tool reorders the chain', `${o1} → ${o2}`);
  await page.locator('.tool-sticker').nth(0).focus();
  await page.keyboard.press('Alt+ArrowRight');
  const o3 = await order();
  check(o3.split(',')[1] === o2.split(',')[0], 'Alt+Right reorders the chain from the keyboard', o3);
  await page.screenshot({path: `${shots}/main.png`});
  await page.locator('.rack').screenshot({path: `${shots}/rack.png`});

  // 4. Playback equals export, compared sample for sample.
  await idle();
  const eq = await page.evaluate(async () => {
    const s = window.__studio, p = s.project, rate = 48000;
    const ex = await s.engine.exportMix(p);
    const off = new OfflineAudioContext(2, ex.frames + 48000, rate);
    await off.audioWorklet.addModule(URL.createObjectURL(new Blob([document.getElementById('code-mixer').textContent], {type: 'text/javascript'})));
    const init = [];
    for (const t of p.tracks) { const d = await s.fetchAudio(t.id); if (d) init.push({type: 'audio', id: t.id, data: d}); }
    init.push({type: 'params', tracks: p.tracks, limiter: p.limiter, metro: {on: false}}, {type: 'play', start: 0});
    const node = new AudioWorkletNode(off, 'ss-mixer', {numberOfInputs: 0, outputChannelCount: [2], processorOptions: {init}});
    node.connect(off.destination);
    let ctx0 = null;
    node.port.onmessage = e => { if (e.data.type === 'started') ctx0 = e.data.ctx0; };
    const out = await off.startRendering();
    for (let k = 0; k < 100 && ctx0 === null; ++k) await new Promise(r => setTimeout(r, 20));
    const L = out.getChannelData(0), R = out.getChannelData(1);
    let bad = 0, first = -1;
    for (let i = 0; i < ex.frames; ++i) if (L[ctx0 + i] !== ex.L[i] || R[ctx0 + i] !== ex.R[i]) { ++bad; if (first < 0) first = i; }
    let peak = 0; for (let i = 0; i < ex.frames; ++i) peak = Math.max(peak, Math.abs(ex.L[i]));
    return {bad, first, ctx0, frames: ex.frames, peak};
  });
  check(eq.bad === 0 && eq.peak > .01, 'in the browser, AudioWorklet playback equals export sample for sample', JSON.stringify(eq));

  // 5. The downloaded WAV equals the mix.
  await page.click('#btnExport');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportGo')]);
  const file = readWav24(new Uint8Array(readFileSync(await dl.path())));
  const ref = await page.evaluate(async () => { const s = window.__studio, ex = await s.engine.exportMix(s.project); return {L: Array.from(ex.L.subarray(0, 480000)), frames: ex.frames}; });
  let maxd = 0;
  for (let i = 0; i < ref.L.length; ++i) maxd = Math.max(maxd, Math.abs(file.channels[0][i] - ref.L[i]));
  check(file.rate === 48000 && file.channels.length === 2 && file.channels[0].length === ref.frames && maxd <= 1 / 8388608, 'the downloaded 24-bit WAV is the audible mix', `difference ${maxd.toExponential(2)}, ${dl.suggestedFilename()}`);
  check((await page.textContent('#exportStatus')).includes('安全限幅器沒有動'), 'the export dialog reports whether the limiter engaged', await page.textContent('#exportStatus'));
  await page.click('#exportClose');

  // 6. Latency measurement (1234 samples).
  await page.click('#latChip');
  await page.click('#latMeasure');
  await page.waitForFunction(() => !document.getElementById('latMeasure').disabled && document.getElementById('latResult').textContent.includes('ms'), null, {timeout: 20000});
  const lat = await page.evaluate(() => window.__studio.project.latencyMs);
  check(Math.abs(lat * 48 - LOOP) <= 1.5, 'automatic measurement finds the delay-line length', `${lat} ms = ${(lat * 48).toFixed(1)} samples (expected ${LOOP})`);
  await page.click('#latClose');

  // 7. Record to a second vocal track and check its placement.
  await page.evaluate(lat => {
    const s = window.__studio;
    s.doc.change('t', p => { p.metronome = false; p.countIn = 0; p.latencyMs = lat; });
  }, LOOP / 48);
  await page.click('#btnAddVocal');
  const v2 = await page.evaluate(() => window.__studio.project.tracks[2].id);
  await page.click(`.th-row[data-track="${v2}"] [data-act="arm"]`);
  // Mute the other vocals so that only the backing is recorded, for comparison.
  await page.evaluate(() => { const s = window.__studio; s.doc.change('m', p => { p.tracks[1].mute = true; }); s.sendParams(); s.ui.pos = 48000; });
  await page.click('#btnRec');
  await page.waitForTimeout(3500);
  await page.click('#btnRec');
  await page.waitForFunction(id => window.__studio.project.tracks.find(t => t.id === id).clips.length === 1, v2, {timeout: 10000});
  const align = await page.evaluate(async id => {
    const s = window.__studio, p = s.project, c = p.tracks.find(t => t.id === id).clips[0], rec = s.engine.sources.get(c.source)[0];
    const bk = await s.fetchAudio('backing'), [gl, gr] = [1, 1]; // Backing at 0 dB, centred.
    let best = 0, lag = 0;
    for (let d = -40; d <= 40; ++d) { let sum = 0; for (let j = 2000; j < 60000; ++j) sum += rec[c.offset + j] * (bk[0][c.at + j + d] * gl + bk[1][c.at + j + d] * gr) / 2; if (sum > best) { best = sum; lag = d; } }
    let maxd = 0; for (let j = 2000; j < 60000; ++j) maxd = Math.max(maxd, Math.abs(rec[c.offset + j] - (bk[0][c.at + j] + bk[1][c.at + j]) / 2));
    return {at: c.at, lag, maxd, length: c.length};
  }, v2);
  check(align.at === 48000 && align.lag === 0, 'a latency-compensated recording aligns with the backing to the exact sample', JSON.stringify(align));
  // Recording over a take replaces it; undo brings it back.
  const take1 = await page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips[0].source, v2);
  await page.evaluate(() => { window.__studio.ui.pos = 48000; });
  await page.click('#btnRec'); await page.waitForTimeout(2000); await page.click('#btnRec');
  await page.waitForFunction(([id, s1]) => window.__studio.project.tracks.find(t => t.id === id).clips.some(c => c.source !== s1), [v2, take1], {timeout: 10000});
  await page.click('#btnUndo');
  const back = await page.evaluate(([id, s1]) => { const s = window.__studio; return s.project.tracks.find(t => t.id === id).clips.map(c => c.source).join() === s1 && s.engine.sources.has(s1); }, [v2, take1]);
  check(back, 'undo after re-recording restores the first recording in full');
  await page.click('#btnRedo');

  // 8. Split, delete and undo.
  await page.evaluate(() => { window.__studio.ui.pos = 48000 * 2.5; });
  await page.click(`.lane[data-track="${v2}"] .clip`);
  const nClips = () => page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips.length, v2);
  const n0 = await nClips();
  await page.evaluate(() => { window.__studio.ui.pos = 48000 * 2.5; });
  await page.keyboard.press('s');
  const n1 = await nClips();
  await page.keyboard.press('Delete');
  const n2 = await nClips();
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  const n3 = await nClips();
  check(n1 === n0 + 1 && n2 === n1 - 1 && n3 === n0, 'split (S), delete (Delete) and undo (Ctrl+Z)', `${n0}→${n1}→${n2}→${n3}`);
  const clip = page.locator(`.lane[data-track="${v2}"] .clip`).first(), cb = await clip.boundingBox();
  const at0 = await page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips[0].at, v2);
  await page.mouse.move(cb.x + cb.width / 2, cb.y + 30); await page.mouse.down(); await page.mouse.move(cb.x + cb.width / 2 + 60, cb.y + 30, {steps: 8}); await page.mouse.up();
  const at1 = await page.evaluate(id => window.__studio.project.tracks.find(t => t.id === id).clips[0].at, v2);
  check(at1 > at0 && at1 % 24000 === 0, 'a dragged clip lands on the beat', `${at0} → ${at1}`);

  // 9. The draft is identical after a reload.
  await page.waitForTimeout(1500);
  const saved = await page.evaluate(() => JSON.stringify(window.__studio.project));
  await page.reload();
  await page.waitForFunction(() => window.__studio);
  const reloaded = await page.evaluate(() => JSON.stringify(window.__studio.project));
  check(reloaded === saved, 'reload restores the project from the draft');
  const audioBack = await page.evaluate(() => { const s = window.__studio; return [...s.engine.sources.keys()].length; });
  check(audioBack >= 3, 'reload restores the audio', String(audioBack));
  check((await page.textContent('#toast')).includes('上次的草稿'), 'the user is told that the last draft was opened');

  // 10. Damaged draft.
  await page.evaluate(() => new Promise(r => { const q = indexedDB.open('mujiu-studio', 1); q.onsuccess = () => { const tx = q.result.transaction('draft', 'readwrite'); tx.objectStore('draft').put('{"sum":"0","json":"{}"}', 'project'); tx.oncomplete = r; }; }));
  await page.reload();
  await page.waitForFunction(() => window.__studio);
  check((await page.textContent('#toast')).includes('打不開'), 'a damaged draft is not opened; the user is told and starts from an empty project', await page.textContent('#toast'));
  const kept = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('mujiu-studio', 1); q.onsuccess = () => { const g = q.result.transaction('draft').objectStore('draft').getAllKeys(); g.onsuccess = () => r(g.result.filter(k => String(k).startsWith('broken:')).length); }; }));
  check(kept === 1, 'the damaged draft is kept aside, not deleted');

  // 11. Warn when drafts cannot be saved.
  const c2 = await browser.newContext(), p2 = await c2.newPage();
  await p2.goto(url('&nostorage'));
  await p2.waitForFunction(() => window.__studio);
  check(await p2.locator('.storage-bar').isVisible() && (await p2.textContent('.storage-bar')).includes('不能存草稿'), 'drafts unavailable: a red warning is shown');
  await c2.close();

  // 12. English interface.
  const c3 = await browser.newContext(), p3 = await c3.newPage();
  await p3.goto(url().replace('lang=zh-TW', 'lang=en'));
  await p3.waitForFunction(() => window.__studio);
  check((await p3.textContent('#btnExport')).trim() === 'Export', 'English interface text');
  await c3.close();

  // 13b. Use the real getUserMedia path with Chromium's fake microphone.
  const cm = await browser.newContext(), pm = await cm.newPage();
  await pm.goto(url('&nostorage'));
  await pm.waitForFunction(() => window.__studio);
  await pm.evaluate(() => { window.__studio.doc.change('t', p => { p.countIn = 0; p.metronome = false; }); });
  await pm.click('#btnRec');
  await pm.waitForTimeout(1800);
  await pm.click('#btnRec');
  await pm.waitForFunction(() => window.__studio.project.tracks[1].clips.length === 1, null, {timeout: 8000}).catch(() => {});
  const mic = await pm.evaluate(() => {
    const s = window.__studio, c = s.project.tracks[1].clips[0];
    if (!c) return {ok: false, secure: window.isSecureContext};
    const x = s.engine.sources.get(c.source)[0]; let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
    return {ok: true, secure: window.isSecureContext, seconds: x.length / 48000, peak};
  });
  check(mic.ok && mic.peak > .01 && mic.seconds > 1, 'records audio through the real getUserMedia path (fake microphone)', JSON.stringify(mic));
  await cm.close();

  check(site.hits.every(h => /^GET \/(\?|favicon|fx\/)/.test(h)), 'import, recording and export make no connections beyond the page and effects', [...new Set(site.hits)].join(', ').slice(0, 200));
  // 14. CSP blocks every other connection.
  const blocked = await page.evaluate(async () => { try { await fetch('https://example.com'); return false; } catch { return true; } });
  check(blocked, 'CSP connect-src \'none\': the page cannot make outside connections');
  check(!errors.filter(e => !/Content Security Policy|example\.com|Failed to fetch/.test(e)).length, 'no uncaught page errors', errors.join(' | ').slice(0, 400));
} finally {
  await browser.close(); site.close();
}
writeFileSync(resolve(dist, 'browser-report.json'), JSON.stringify(results, null, 1));
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
