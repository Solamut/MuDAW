// SPDX-License-Identifier: AGPL-3.0-only
// Performance and memory: four minutes, one backing and four vocals with nine tools each. Run from studio/:
//   node web-studio/tests/perf.mjs
import {writeFileSync} from 'node:fs';
import {execSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launch} from './browser-lib.mjs';

const SECONDS = Number(process.env.SECONDS ?? 240);
const mb = n => Math.round(n / 1048576);
function edgeMemory() { // Includes any Edge the user has open, so only the increase matters.
  try { return Number(execSync('powershell -NoProfile -c "(Get-Process msedge -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum"').toString().trim()) || 0; } catch { return 0; }
}
function systemUsed() {
  try { return Number(execSync('powershell -NoProfile -c "$o=Get-CimInstance Win32_OperatingSystem; [math]::Round(100-($o.FreePhysicalMemory/$o.TotalVisibleMemorySize*100),1)"').toString().trim()); } catch { return NaN; }
}
const report = {seconds: SECONDS, startedAt: new Date().toISOString(), systemBefore: systemUsed()};
// System memory must stay below 75%: start only under 66% and abort at 74%.
const START_MAX = Number(process.env.START_MAX ?? 66), STOP_AT = Number(process.env.STOP_AT ?? 74);
if (report.systemBefore > START_MAX) { console.log(`memory in use ${report.systemBefore}% is above ${START_MAX}%, not running`); process.exit(2); }
const base = edgeMemory();
const browser = await launch();
const peak = {edgeMB: 0, systemPct: 0};
let aborted = null;
const sampler = setInterval(() => {
  const e = mb(edgeMemory() - base), sys = systemUsed();
  peak.edgeMB = Math.max(peak.edgeMB, e); peak.systemPct = Math.max(peak.systemPct, sys);
  if (sys >= STOP_AT && !aborted) { aborted = `System memory reached ${sys}%, aborting`; console.log(aborted); browser.close().catch(() => {}); }
}, 1000);
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.goto(`${pathToFileURL(resolve('web-studio/dist/index.html')).href}?mute&nostorage&lang=zh-TW`);
  await page.waitForFunction(() => window.__studio);
  report.idle = {edgeMB: mb(edgeMemory() - base)};
  // Synthetic audio: chords plus noise for the backing, harmonics plus sibilance for the vocals.
  const setup = await page.evaluate(SECONDS => {
    const s = window.__studio, R = 48000, n = SECONDS * R;
    let seed = 7;
    const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296 - .5; };
    const bk = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; ++i) { const t = i / R, beat = (t * 2) % 1; const v = .12 * (Math.sin(2 * Math.PI * 110 * t) + Math.sin(2 * Math.PI * 165 * t) + Math.sin(2 * Math.PI * 220 * t)) + .3 * Math.exp(-beat * 30) * rnd(); bk[0][i] = v; bk[1][i] = v * .9 + .02 * rnd(); }
    s.engine.addSource('bk', bk);
    const vox = k => { const x = new Float32Array(n); let ph = 0; const notes = [220, 247, 262, 294, 330, 294].map(f => f * (k % 2 ? 1.5 : 1)); for (let i = 0; i < n; ++i) { const t = i / R, bar = Math.floor(t / .6), u = t / .6 - bar; ph += notes[(bar + k) % 6] * (1 + .01 * Math.sin(2 * Math.PI * 5 * t)) / R; ph -= Math.floor(ph); let tone = 0; for (let h = 1; h < 8; ++h) tone += Math.sin(2 * Math.PI * h * ph) / h; const env = bar % 8 === 7 ? 0 : Math.min(1, u * 20) * Math.min(1, (1 - u) * 5); x[i] = (.25 + .2 * ((bar >> 1) % 3)) * (.4 * env * tone + (u < .1 ? .3 * rnd() : 0)) + .001 * rnd(); } return x; };
    s.doc.change('perf', p => {
      p.sources.bk = {frames: n, channels: 2, name: 'backing'};
      p.tracks[0].clips = [{id: 'cbk', source: 'bk', at: 0, offset: 0, length: n, name: 'backing'}];
      while (p.tracks.filter(t => t.kind === 'vocal').length < 4) p.tracks.push({...structuredClone(p.tracks[1]), id: 'v' + p.tracks.length, arm: false, clips: []});
    });
    const t0 = performance.now();
    s.doc.change('perf2', p => {
      p.tracks.filter(t => t.kind === 'vocal').forEach((t, k) => {
        const id = 'vx' + k, x = vox(k);
        s.engine.addSource(id, [x]);
        p.sources[id] = {frames: n, channels: 1, name: id};
        t.clips = [{id: 'c' + k, source: id, at: 0, offset: 0, length: n, name: id}];
      });
    });
    return {made: performance.now() - t0};
  }, SECONDS).catch(e => ({error: String(e)}));
  report.setup = setup;
  const t0 = Date.now();
  await page.evaluate(async () => {
    const s = window.__studio;
    for (const t of s.project.tracks.filter(t => t.kind === 'vocal')) for (const id of ['click', 'room', 'magnet', 'ride', 'eq', 'ess', 'glue', 'space', 'push']) s.addTool(t.id, id);
    await new Promise(r => setTimeout(r, 300));
    await s.engine.sync(s.project);
  });
  report.renderAllSec = (Date.now() - t0) / 1000;
  const sample = async label => {
    const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
    report[label] = {jsHeapMB: mb(m.JSHeapUsedSize), edgeMB: mb(edgeMemory() - base), systemPct: systemUsed()};
    if (aborted) throw new Error(aborted);
  };
  await page.waitForTimeout(6000); // Idle workers are released after 5 seconds.
  await sample('afterRender');
  report.chains = await page.evaluate(() => window.__studio.project.tracks.map(t => `${t.kind}:${t.chain.filter(s => s.on).length}`).join(' '));
  report.renderTimes = await page.evaluate(() => window.__studio.project.tracks.map(t => { const r = window.__studio.engine.result(t.id); return {track: t.id, tools: r?.tools?.map(x => `${x.id}:${Math.round(x.ms)}`).join(' '), ms: Math.round(r?.ms ?? 0)}; }));
  // Turn one control: time until the preview is audible and until the full render completes.
  report.knob = [];
  for (const [label, tool, key, value] of [['glue, first', 'glue', 'amount', 70], ['glue, second', 'glue', 'amount', 30], ['glue, third', 'glue', 'ratio', 5], ['room (early in the chain)', 'room', 'amount', 50]]) {
    report.knob.push({label, ...await page.evaluate(async ([tool, key, value]) => {
      const s = window.__studio, id = s.project.tracks[1].id;
      s.ui.sel = id; s.ui.pos = 48000 * 60;
      const t0 = performance.now();
      s.doc.change('k', p => { p.tracks[1].chain.find(x => x.id === tool).values[key] = value; });
      let previewSec = null;
      for (;;) {
        await new Promise(r => setTimeout(r, 20));
        if (s.ui.busy[id]?.preview && previewSec === null) previewSec = (performance.now() - t0) / 1000;
        if (performance.now() - t0 > 300 && !s.engine.jobs.has(id)) break;
      }
      return {previewSec, doneSec: (performance.now() - t0) / 1000, startedAt: s.engine.result(id).start};
    }, [tool, key, value])});
  }
  await sample('afterKnobs');
  // Only one track changed, so the others must not re-render.
  const t1 = Date.now();
  const single = await page.evaluate(async () => {
    const s = window.__studio, v = s.project.tracks[2], before = new Map(s.project.tracks.map(t => [t.id, s.engine.result(t.id)]));
    s.doc.change('one', p => { p.tracks[2].chain.find(x => x.id === 'glue').values.amount = 70; });
    await s.engine.sync(s.project);
    return s.project.tracks.filter(t => s.engine.result(t.id) !== before.get(t.id)).map(t => t.id);
  });
  report.singleTrackSec = (Date.now() - t1) / 1000;
  report.singleTrackChanged = single;
  // Check from the playhead speed that the AudioWorklet keeps up.
  const play = await page.evaluate(async () => {
    const s = window.__studio;
    await s.ensureAudio();
    s.play(48000 * 60);
    await new Promise(r => setTimeout(r, 400));
    const a = s.ui.pos, t = performance.now();
    await new Promise(r => setTimeout(r, 3000));
    const b = s.ui.pos, dt = (performance.now() - t) / 1000;
    s.stop();
    return {speed: (b - a) / 48000 / dt};
  });
  report.playbackSpeed = play.speed;
  await sample('afterPlay');
  const t2 = Date.now();
  // Export the same way the interface does.
  await page.evaluate(() => { document.getElementById('btnExport').disabled = false; }); // Clips were added by script, so the button is still disabled.
  await page.click('#btnExport');
  const [dl] = await Promise.all([page.waitForEvent('download', {timeout: 120000}), page.click('#exportGo')]);
  report.export = {file: dl.suggestedFilename(), status: await page.textContent('#exportStatus')};
  report.exportSec = (Date.now() - t2) / 1000;
  await sample('afterExport');
} catch (e) {
  report.error = aborted ?? String(e?.message ?? e);
} finally {
  clearInterval(sampler);
  await browser.close().catch(() => {});
}
report.peak = peak;
report.systemAfter = systemUsed();
console.log(JSON.stringify(report, null, 1));
writeFileSync(resolve('web-studio/dist/perf-report.json'), JSON.stringify(report, null, 1));
