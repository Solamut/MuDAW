// SPDX-License-Identifier: AGPL-3.0-only
// Live monitoring in a real browser. Run from studio/ after building.
// Uses a delay line or Chromium's fake microphone, so it checks the signal path, not real hardware latency.
import {launch, serve} from './browser-lib.mjs';
import {voice} from '../../web/signal.mjs';
import {wav24} from '../src/core/wav.mjs';

const site = await serve(), browser = await launch(), results = [], errors = [];
const check = (ok, what, detail = '') => { results.push(!!ok); console.log(`${ok ? '✔' : '✖'} ${what}${detail ? ` — ${detail}` : ''}`); };
// Taps everything that reaches the speakers. The browser itself is muted.
const tap = () => {
  const Real = window.AudioContext, connect = AudioNode.prototype.connect;
  window.AudioContext = class extends Real { constructor(o) { super(o); window.__ac = this; window.__hint = o.latencyHint; this.tap = new AnalyserNode(this, {fftSize: 32768}); } };
  AudioNode.prototype.connect = function (to, ...a) { const t = window.__ac?.tap; if (t && to === window.__ac.destination) connect.call(this, t); return connect.call(this, to, ...a); };
  const off = AudioNode.prototype.disconnect;
  AudioNode.prototype.disconnect = function (to, ...a) { if (to && to === window.__ac?.destination) try { off.call(this, window.__ac.tap); } catch { /* not tapped */ } return to === undefined ? off.call(this) : off.call(this, to, ...a); };
  window.__heard = () => { const x = new Float32Array(32768); window.__ac.tap.getFloatTimeDomainData(x); return x.reduce((m, v) => Math.max(m, Math.abs(v)), 0); };
};
async function open(query = '', before = () => {}) {
  const c = await browser.newContext({viewport: {width: 1440, height: 900}}), p = await c.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(tap); await p.addInitScript(before);
  await p.goto(site.url(query).replace('?mute&', '?')); await p.waitForFunction(() => window.__studio);
  await p.evaluate(() => window.__studio.doc.change('t', q => { q.countIn = 0; q.metronome = false; }));
  return p;
}
const turnOn = async p => { if (await p.getAttribute('#btnMon', 'aria-pressed') === 'true') return; await p.click('#btnMon'); if (await p.isVisible('#askDlg')) await p.click('#askYes'); };
const on = p => p.evaluate(() => window.__studio.platform.audio.monitor.on);
const live1 = p => p.waitForFunction(() => window.__studio.platform.audio.monitor.on, null, {timeout: 8000});
const bars = p => p.evaluate(() => { const v = e => parseFloat(e.style.getPropertyValue('--lvl')) || 0, s = window.__studio; return [v(document.getElementById('btnMon')), v(document.querySelector(`[data-meter="${s.project.tracks[1].id}"]`)), parseFloat(document.getElementById('mBarL').style.width) || 0]; });
// The fake microphone beeps, so keep the highest reading over a while.
const highest = async p => { let top = [0, 0, 0]; for (let i = 0; i < 30; ++i) { const b = await bars(p); top = top.map((v, k) => Math.max(v, b[k])); await p.waitForTimeout(50); } return top; };
const clips = (p, n) => p.waitForFunction(k => window.__studio.project.tracks[1].clips.length === k, n, {timeout: 8000});

async function measured(loop) {
  {
    const want = loop === 200 ? 'pass' : 'fail';
    const p = await open(`&nostorage&loopback=${loop}`);
    await p.click('#latChip'); await p.click('#monMeasure');
    await p.waitForFunction(() => !document.getElementById('monMeasure').disabled, null, {timeout: 20000});
    const r = await p.evaluate(() => ({...window.__studio.ui.monMs, text: document.getElementById('monResult').textContent, lat: window.__studio.project.latencyMs}));
    check(Math.abs(r.ms * 48 - loop) <= 1.5 && Math.abs(r.ms - r.bare) * 48 <= 1.5, `test with all three effects reads the ${loop}-sample device delay and nothing more`, JSON.stringify(r));
    check(r.verdict === (loop === 200 ? 'good' : 'bad') && r.lat === 0 && /模擬/.test(r.text), `verdict is right, labelled as simulated, and take alignment is untouched (${want})`, r.text);
    await p.context().close();
  }
}
async function live() {
  const p = await open('&nostorage');
  await p.click('#btnMon');
  check(await p.isVisible('#askDlg') && !await on(p), 'first use asks about headphones before anything is heard');
  await p.click('#askNo'); check(await p.getAttribute('#btnMon', 'aria-pressed') === 'false', 'declining keeps monitoring off');
  // Without recording: one press is enough to hear yourself and see the level.
  await p.evaluate(() => { const md = navigator.mediaDevices, g = md.getUserMedia.bind(md); window.__mics = []; md.getUserMedia = async q => { const s = await g(q); window.__mics.push(...s.getTracks()); return s; }; });
  const openMics = () => p.evaluate(() => window.__mics.filter(t => t.readyState === 'live').length);
  await turnOn(p); await live1(p); const top = await highest(p), early = await p.evaluate(() => window.__heard());
  check(early > .01 && !await p.evaluate(() => window.__studio.ui.rec), 'one press is enough to hear yourself, without recording', `${early}`);
  check(top.every(v => v > 20), 'the button, the track and the master meter all move with the voice', top.map(v => v.toFixed(0)).join());
  await p.waitForFunction(() => parseFloat(document.getElementById('btnMon').style.getPropertyValue('--lvl')) > 50, null, {polling: 20});
  await p.screenshot({path: 'web-studio/dist/shots/monitor-on.png'});
  // Changes are heard without reconnecting.
  const serial = await p.evaluate(() => window.__studio.platform.audio.monitor.serial); await p.evaluate(() => window.__studio.doc.change('t', q => { q.tracks[1].input = -24; })); await p.waitForTimeout(1500);
  const low = await p.evaluate(() => window.__heard()); await p.evaluate(() => { window.__studio.doc.undo(); window.__studio.addTool(window.__studio.project.tracks[1].id, 'eq'); }); await p.waitForTimeout(1800);
  const back = await p.evaluate(() => window.__heard()); check(low < early / 5 && back > .01 && await p.evaluate(() => window.__studio.platform.audio.monitor.serial) === serial, 'changing the input gain or adding an effect is heard at once, without a reconnect', `${early} → ${low} → ${back}`);
  // Silence is pointed out.
  await p.evaluate(() => { window.__mics.forEach(t => { t.enabled = false; }); }); await p.waitForTimeout(4600);
  check(/沒有收到聲音/.test(await p.textContent('#toast')) && Math.max(...await bars(p)) === 0, 'a silent microphone is reported and the meters stay still');
  await p.click('#btnMon'); await p.waitForTimeout(900);
  check(await p.evaluate(() => window.__heard()) === 0 && await openMics() === 0, 'switching off silences it and releases the microphone');
  await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec); await p.waitForTimeout(1500);
  const quiet = await p.evaluate(() => window.__heard()); check(quiet === 0, 'monitoring off: the microphone is not heard', `${quiet}`);
  await turnOn(p); await p.waitForFunction(() => window.__studio.platform.audio.monitor.on, null, {timeout: 8000}); await p.waitForTimeout(1500);
  const loud = await p.evaluate(() => window.__heard()); check(loud > .01, 'monitoring on during a take: the microphone is heard', `${loud}`);
  await p.click('#btnMon'); await p.waitForTimeout(1000);
  const after = await p.evaluate(() => window.__heard()); check(after === 0 && await p.evaluate(() => !!window.__studio.ui.rec), 'switching off silences it and the take goes on', `${after}`);
  await turnOn(p); await p.waitForFunction(() => window.__studio.platform.audio.monitor.on);
  await p.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange'))); await p.waitForTimeout(900);
  check(!await on(p) && await p.evaluate(() => window.__heard()) === 0 && await p.evaluate(() => !!window.__studio.ui.rec), 'a device change silences the monitor at once and keeps recording', await p.textContent('#toast'));
  await p.click('#btnRec'); await clips(p, 1);
  // Between takes: headphones confirmed earlier no longer count once a device changes.
  await turnOn(p); await live1(p); await p.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange'))); await p.waitForTimeout(200);
  const idle = await p.getAttribute('#btnMon', 'aria-pressed') === 'false' && await openMics() === 0 ? 'false' : 'true'; await p.click('#btnMon'); const asked = await p.isVisible('#askDlg'); await p.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange'))); await p.click('#askYes');
  check(idle === 'false' && asked && await p.getAttribute('#btnMon', 'aria-pressed') === 'false', 'a device change between takes, or while asking, needs the headphones confirmed again');
  // Recording again over the first take: the old voice would sound like an echo.
  await turnOn(p); await live1(p); const held = await p.evaluate(() => window.__studio.platform.audio.monitor.serial); await p.evaluate(() => { const au = window.__studio.platform.audio, real = au.toMixer; window.__sent = []; au.toMixer = (m, t) => { if (m.type === 'params') window.__sent.push(m.tracks[1].mute); real(m, t); }; });
  await p.keyboard.press('Home'); await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec); await p.waitForTimeout(700);
  check(await on(p) && await p.evaluate(() => window.__sent.at(-1)) === true, 'monitoring starts with the take and the old take on that track is silent');
  await p.click('#btnRec'); await p.waitForFunction(() => !window.__studio.ui.rec); await p.waitForTimeout(300);
  check(await p.evaluate(() => window.__studio.platform.audio.monitor.serial) === held && await on(p) && await p.evaluate(() => window.__sent.at(-1)) === false && await p.evaluate(() => !window.__studio.project.tracks[1].mute), 'monitoring runs through the take without a break, and stopping brings the track back');
  // Pressed while the take is still being finished.
  await p.click('#btnMon'); await p.keyboard.press('Home'); await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec); await p.waitForTimeout(400);
  await p.evaluate(() => { window.__studio.stopRecording(); document.getElementById('btnMon').click(); }); await live1(p); check(await p.evaluate(() => !window.__studio.ui.rec), 'monitoring pressed while a take is stopping still turns on');
  // No track armed: monitoring follows the selected one.
  const other = await p.evaluate(async () => { const s = window.__studio; document.getElementById('btnAddVocal').click(); s.doc.change('t', q => q.tracks.forEach(t => { t.arm = false; })); const id = s.project.tracks[2].id; s.ui.sel = id; await new Promise(r => setTimeout(r, 400)); return s.ui.monTrack === id; });
  check(other, 'with no track armed, monitoring follows the selected track');
  await p.click('#latChip'); await p.click('#latMeasure'); await p.waitForTimeout(300);
  check(!await on(p) && await p.getAttribute('#btnMon', 'aria-pressed') === 'false', 'a delay test turns monitoring off first, so headphones held to the mic cannot howl'); await p.click('#latClose');
  await p.context().close();
}
async function failing() {
  const p = await open('&nostorage');
  await p.evaluate(() => { const t = window.__studio.project.tracks[1].id; window.__studio.addTool(t, 'glue'); window.__studio.platform.renderer.core = () => Promise.reject(Object.assign(new Error('x'), {code: 'fx'})); });
  await turnOn(p); await p.waitForFunction(() => /監聽打不開/.test(document.getElementById('toast').textContent), null, {timeout: 9000});
  check(!await on(p) && await p.getAttribute('#btnMon', 'aria-pressed') === 'false', 'an effect that cannot load leaves monitoring off and says so');
  await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec, null, {timeout: 15000}); await p.waitForTimeout(900);
  await p.click('#btnRec'); await clips(p, 1); check(true, 'the take is still recorded');
  await p.context().close();
}
// The dry take must be identical with and without monitoring.
async function dry() {
  const wav = wav24(voice(48000, 2, 6).map(x => x.map(v => v * .5)), 48000).bytes, takes = [];
  await Promise.all([false, true].map(async (mon, k) => {
    const p = await open('&nostorage&loopback=480');
    await p.evaluate(async b => { const s = window.__studio; await s.importFiles([new File([new Uint8Array(b)], 'b.wav')], 'backing'); s.doc.change('t', q => { q.latencyMs = 10; }); const t = s.project.tracks[1].id; for (const id of ['eq', 'glue', 'push']) s.addTool(t, id); while (!s.engine.result('backing')) await new Promise(r => setTimeout(r, 20));
      window.__gaps = 0; let last = null; s.platform.audio.onRecorder(m => { if (m.type === 'first') last = null; if (m.type !== 'chunk') return; if (last !== null && m.first !== last) ++window.__gaps; last = m.first + m.data.length; }); await s.ensureAudio(); await new Promise(r => setTimeout(r, 1000)); }, [...wav]);
    await p.keyboard.press('Home'); if (mon) await turnOn(p);
    await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec?.ctx0 != null, null, {timeout: 15000}); await p.waitForTimeout(6000);
    const was = await on(p); await p.click('#btnRec'); await clips(p, 1);
    takes[k] = await p.evaluate(() => { const s = window.__studio, c = s.project.tracks[1].clips[0]; return {at: c.at, x: Array.from(s.engine.sources.get(c.source)[0].subarray(c.offset, c.offset + 192000)), gaps: window.__gaps, json: JSON.stringify(s.project)}; });
    takes[k].was = was; await p.context().close();
  }));
  const [a, b] = takes, diff = a.x.findIndex((v, i) => v !== b.x[i]);
  check(!a.was && b.was && a.at === b.at && diff < 0 && a.x.some(v => Math.abs(v) > .01), 'the recorded take and its position are identical sample for sample with monitoring on', `at ${a.at}/${b.at}, first difference ${diff}`);
  check(a.gaps === 0 && b.gaps === 0, 'six seconds with EQ, compressor and limiter drop no audio', `${a.gaps}/${b.gaps}`);
  check(!/monitor|monDb/.test(b.json), 'monitoring is not written to the project');
}
// Monitoring failures must never cost a take.
const broken = () => { const add = AudioWorklet.prototype.addModule; let n = 0; window.__fixed = false; AudioWorklet.prototype.addModule = function (...a) { return ++n > 2 && !window.__fixed ? Promise.reject(new Error('blocked')) : add.apply(this, a); }; };
async function isolated() {
  const p = await open('&nostorage', broken), rec = async () => { await p.click('#btnRec'); await p.waitForFunction(() => window.__studio.ui.rec?.ctx0 != null, null, {timeout: 15000}); await p.waitForTimeout(700); const live = await on(p), text = await p.textContent('#toast'); await p.click('#btnRec'); await p.waitForFunction(() => !window.__studio.ui.rec); return [live, text]; };
  // arm: Record is pressed before monitoring has connected.
  const arm = () => p.evaluate(() => { window.__studio.ui.mon = true; window.__studio.ui.monTold = true; }), off = () => p.evaluate(() => document.getElementById('btnMon').getAttribute('aria-pressed') === 'true' && document.getElementById('btnMon').click());
  await arm(); const [a, why] = await rec(); await clips(p, 1);
  check(!a && await p.getAttribute('#btnMon', 'aria-pressed') === 'false' && /監聽打不開/.test(why), 'the monitor cannot load: the take is kept and the button shows it is off');
  // The processor dies before it is ready, then recovers on the next try.
  await p.evaluate(() => { window.__fixed = true; const Real = window.AudioWorkletNode; window.AudioWorkletNode = class extends Real { constructor(c, name, o) { super(c, name, o); if (name === 'ss-monitor' && !window.__died) { window.__died = true; this.port.postMessage = () => setTimeout(() => this.onprocessorerror?.(), 20); } } }; });
  await p.keyboard.press('Home'); await arm(); const [b, said] = await rec(); await p.keyboard.press('Home'); await arm(); const [c] = await rec(); await off();
  check(!b && /監聽打不開/.test(said) && c, 'the monitor crashes while starting: it is reported, the take goes on, and the next take can monitor again', `${b}, ${c}`);
  // A device changes while monitoring is starting: the alignment may no longer fit.
  await arm();
  const f = await p.evaluate(async () => { const s = window.__studio, m = s.platform.audio.monitor, real = m.open; m.open = (...a) => { const r = real(...a); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); return r; }; await s.record(); m.open = real; return [!s.ui.rec, document.getElementById('toast').textContent]; });
  check(f[0] && /還沒開始錄/.test(f[1]), 'a device change while monitoring starts: recording does not begin', f[1]);
  // The audio device stops while monitoring is starting: do not record nothing.
  await p.keyboard.press('Home'); await arm();
  const d = await p.evaluate(async () => { const s = window.__studio, m = s.platform.audio.monitor, real = m.open; m.open = async (...a) => { await window.__ac.suspend(); window.__ac.resume = () => Promise.reject(new Error('no')); return real(...a); }; await s.record(); m.open = real; delete window.__ac.resume; const r = !s.ui.rec; await window.__ac.resume(); return r; });
  await arm();
  const e = await p.evaluate(async () => { const s = window.__studio, m = s.platform.audio.monitor, real = m.open; m.open = async (...a) => { const r = real(...a); await window.__ac.suspend(); return r; }; await s.record(); m.open = real; const r = [!!s.ui.rec, m.on, s.ui.mon, document.getElementById('toast').textContent]; await new Promise(k => setTimeout(k, 500)); await s.stopRecording(); return r; });
  check(e[0] && !e[1] && !e[2] && /監聽打不開/.test(e[3]), 'the audio device stops and comes back: the take goes on and the missing monitor is reported', e.join());
  check(d, 'the audio device stops while monitoring starts: recording does not begin');
  await p.context().close();
}
async function moved() {
  const p = await open('&nostorage&loopback=480'), run = (id, when) => p.evaluate(async ([id, when]) => { const s = window.__studio, nap = m => new Promise(r => setTimeout(r, m)); s.doc.change('t', q => { q.latencyMs = 33; }); let ends = 0; const off = s.platform.audio.onMixer(m => { if (m.type === 'probe-end' && ++ends === when) setTimeout(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')), 100); }); document.getElementById('latChip').click(); document.getElementById(id).click(); while (!s.ui.calib) await nap(5); while (s.ui.calib) await nap(30); off(); const t = document.getElementById(id === 'monMeasure' ? 'monResult' : 'latResult').textContent; document.getElementById('latClose').click(); return [t, s.project.latencyMs, s.ui.monMs ?? null]; }, [id, when]);
  const a = await run('monMeasure', 2), b = await run('latMeasure', 1);
  check([a, b].every(r => /裝置有變動/.test(r[0]) && r[1] === 33) && a[2] === null, 'a device change at the very end of a measurement discards it', JSON.stringify([a, b]));
  const c = await run('latMeasure', 9); check(Math.abs(c[1] - 10) < .05, 'measuring again works', `${c[1]}`);
  // Recording right after a measurement must not leave the simulated loop connected.
  const d = await p.evaluate(async () => { const s = window.__studio, m = s.platform.audio.monitor, on = [], real = AudioNode.prototype.connect, cut = AudioNode.prototype.disconnect, key = n => n instanceof DelayNode ? 'loop' : n instanceof AudioWorkletNode ? (n.numberOfInputs === 3 ? 'mon' : 'node') : 'x', links = new Set();
    AudioNode.prototype.connect = function (to, ...a) { links.add(`${key(this)}>${key(to)}`); return real.call(this, to, ...a); }; AudioNode.prototype.disconnect = function (to, ...a) { for (const l of [...links]) if (l.startsWith(`${key(this)}>`) && (to === undefined || l.endsWith(`>${key(to)}`))) links.delete(l); return to === undefined ? cut.call(this) : cut.call(this, to, ...a); };
    const plan = {slots: [], gain: 1, back: 1}; await s.platform.audio.openMic(); await m.open(plan, {measure: true}); const was = links.has('mon>loop'); s.platform.audio.closeMic(); await s.platform.audio.openMic(); await m.open(plan); const now = [...links]; s.platform.audio.closeMic(); AudioNode.prototype.connect = real; AudioNode.prototype.disconnect = cut; return [was, now]; });
  check(d[0] && !d[1].includes('mon>loop') && d[1].includes('loop>mon'), 'switching from a measurement to a take removes the measurement wiring', d[1].join(' '));
  await p.context().close();
}
async function lowLatency() {
  const p = await open('&nostorage');
  await p.evaluate(async () => { const md = navigator.mediaDevices, g = md.getUserMedia.bind(md); window.__want = []; md.getUserMedia = q => { window.__want.push(q.audio.latency?.ideal); return g(q); }; await window.__studio.platform.audio.start(); });
  await p.click('#latChip'); check(await p.isChecked('#lowOn') && await p.evaluate(() => window.__hint) === 0, 'low latency is on by default'); await p.uncheck('#lowOn'); await p.evaluate(async () => { await window.__studio.platform.audio.openMic(); window.__studio.platform.audio.closeMic(); });
  check(await p.evaluate(() => window.__want.at(-1)) === 0 && /重新整理/.test(await p.textContent('#lowNote')), 'low latency changes nothing until the page reloads, for input and output alike'); await p.reload(); await p.waitForFunction(() => window.__studio);
  await p.evaluate(() => window.__studio.platform.audio.start());
  check(await p.evaluate(() => window.__hint) === 'interactive' && await p.evaluate(() => !window.__studio.platform.audio.low), 'turning low latency off is kept');
  await p.evaluate(() => window.__studio.platform.audio.setLow(true)); await p.reload(); await p.waitForFunction(() => window.__studio); await p.evaluate(() => window.__studio.platform.audio.start());
  check(await p.evaluate(() => window.__hint) === 0 && await p.evaluate(() => window.__studio.platform.audio.low), 'low latency is kept and asks for the smallest buffer', `base ${await p.evaluate(() => (window.__ac.baseLatency * 1000).toFixed(1))} ms`);
  await p.click('#latChip'); await p.screenshot({path: 'web-studio/dist/shots/monitor-dialog.png'}); await p.click('#latClose');
  await p.click('#btnMon'); await p.screenshot({path: 'web-studio/dist/shots/monitor-ask.png'});
  await p.context().close();
}
// Chromium's mic buffer never shrinks after a stall. Simulate a backed-up connection and check it is replaced.
async function backlog() {
  const p = await open('&nostorage', () => {
    const make = AudioContext.prototype.createMediaStreamSource; window.__made = 0;
    AudioContext.prototype.createMediaStreamSource = function (s) {
      const src = make.call(this, s); if (++window.__made !== 2) return src; // 1: recorder, 2: monitor
      const d = this.createDelay(1); d.delayTime.value = .06; src.connect(d); return d;
    };
  });
  await turnOn(p); await live1(p);
  await p.waitForFunction(() => window.__studio.platform.audio.monitor.trimmed > 0, null, {timeout: 30000});
  const r = await p.evaluate(() => [window.__studio.platform.audio.monitor.trimmed, window.__studio.platform.audio.monitor.on]);
  check(Math.abs(r[0] - 2880) < 600 && r[1], 'a backed-up microphone is replaced while monitoring stays on', `${(r[0] / 48).toFixed(1)} ms removed`);
  check((await highest(p))[0] > 20, 'the voice is still heard after the switch');
  const made = await p.evaluate(() => window.__made);
  await p.click('#btnMon'); await p.waitForTimeout(6000);
  check(await p.evaluate(() => window.__made) <= made + 1, 'nothing reconnects once monitoring is off');
  await p.context().close();
}
const lane = async (...list) => { for (const [name, f] of list) await f().catch(e => check(false, name, e.message.slice(0, 400))); };
try {
  await Promise.all([lane(['short loop', () => measured(200)], ['low latency', lowLatency]), lane(['long loop', () => measured(1234)], ['failing effect', failing]), lane(['live', live]), lane(['dry take', dry], ['failure isolation', isolated]), lane(['device change', moved], ['backlog', backlog])]);
} finally { await browser.close(); site.close(); }
check(!errors.length, 'no uncaught page errors', errors.join(' | ').slice(0, 400));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exitCode = results.every(Boolean) ? 0 : 1;
