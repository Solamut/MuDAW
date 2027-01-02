// SPDX-License-Identifier: AGPL-3.0-only
// 平台介面（見 PLATFORM.md）：聲卡、麥克風、檔案、儲存、背景運算都從這裡進出，
// 其他地方不直接碰這些 API。
import {lagOf} from '../core/latency.mjs';

const blobUrl = (code, type = 'text/javascript') => URL.createObjectURL(new Blob([code], {type}));

// IndexedDB 包成 get/put/del/keys，連線被關掉時自動重開一次。
function idb(name = 'mujiu-studio', store = 'draft') {
  let opening = null, opened = 0, api = null;
  const open = () => opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onerror = () => reject(req.error ?? new Error('indexedDB'));
    req.onblocked = () => reject(new Error('indexedDB blocked'));
    req.onsuccess = () => { req.result.onclose = () => { opening = null; }; if (opened++) api?.onReopen?.(); resolve(req.result); };
  }).catch(e => { opening = null; throw e; });
  const once = async (mode, fn) => {
    const db = await open();
    return new Promise((ok, bad) => {
      const tx = db.transaction(store, mode), r = fn(tx.objectStore(store));
      tx.oncomplete = () => ok(r?.result);
      tx.onabort = tx.onerror = () => bad(tx.error ?? r?.error ?? new Error('transaction'));
    });
  };
  const run = async (mode, fn) => {
    try { return await once(mode, fn); } catch (e) { if (e?.name !== 'InvalidStateError') throw e; opening = null; return once(mode, fn); }
  };
  return open().then(() => api = {
    get: k => run('readonly', s => s.get(k)),
    put: (k, v) => run('readwrite', s => s.put(v, k)).then(() => undefined),
    del: k => run('readwrite', s => s.delete(k)).then(() => undefined),
    keys: () => run('readonly', s => s.getAllKeys()).then(k => k.map(String))
  });
}

// localStorage 的小設定。和沐玖 APP 同網域，所以名稱帶前綴。
const note = {
  get(k) { try { return localStorage.getItem(`mujiu-studio-${k}`); } catch { return null; } },
  set(k, v) { try { if (v) localStorage.setItem(`mujiu-studio-${k}`, v); else localStorage.removeItem(`mujiu-studio-${k}`); return true; } catch { return false; } }
};

// phone：手機要另外處理靜音鍵、麥克風與喇叭切換、解碼和螢幕休眠。
export function browserPlatform({fx, code, test = {}, phone = false}) {
  let ctx = null, mixer = null, recorder = null, mic = null, micSource = null, micAt = 0, loop = null, sink = null;
  const listeners = {mixer: new Set(), recorder: new Set(), lost: new Set(), devices: new Set(), monitor: new Set()};
  const lost = why => listeners.lost.forEach(f => f(why));
  const workers = new Map();
  let serial = 0, awake = null, switching = 0;
  // 選好的裝置（空字串＝系統預設）。
  const chosen = {in: note.get('mic') ?? '', out: note.get('out') ?? ''};
  const low = () => phone ? note.get('low') === '1' : note.get('low') !== '0'; // 電腦預設開，手機沒有監聽，預設關
  const canOut = () => !!window.AudioContext && 'setSinkId' in AudioContext.prototype;
  const listed = async () => {
    const all = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    const of = kind => all.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').map(d => ({id: d.deviceId, label: d.label}));
    const inputs = of('audioinput'), outputs = of('audiooutput');
    return {inputs, outputs, named: inputs.some(d => d.label), canOut: canOut(), chosen: {...chosen}};
  };
  // 選好的裝置不在就用系統預設，接回來再換過去。
  // 一次只換一個，慢的那次才不會把後來的蓋掉。
  const limit = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);
  const applyOut = async () => {
    if (!canOut()) return !chosen.out;
    if (!ctx) return true; // 開聲卡時會套用
    const id = chosen.out && (await limit(listed(), 3000))?.outputs.some(d => d.id === chosen.out) ? chosen.out : '';
    if ((ctx.sinkId || '') !== id) {
      monitor.close('route');
      ++switching; // 換裝置時聲卡會停一下，不算斷線
      try { await ctx.setSinkId(id).catch(() => ctx.setSinkId('')); } catch { /* 維持原本的裝置 */ }
      finally { if (ctx.state !== 'running' && ctx.state !== 'closed') await limit(ctx.resume().catch(() => {}), 2000); --switching; }
    }
    // 兩次都換不成，聲音還在原本那個裝置上，不能說成系統預設。
    return (ctx.sinkId || '') === chosen.out || (ctx.sinkId ? 'kept' : false);
  };
  let route = Promise.resolve();
  // 回傳 true 用到選的、false 改用預設、'kept' 還在原本那個、null 還沒換完。
  const useOut = async () => { route = route.then(applyOut, applyOut); return await limit(route, 5000) ?? null; };
  // 麥克風一次只給一個流程用。closeMic() 會讓等授權的那次放棄，晚到的串流直接關掉。
  let gen = 0, temp = null, held = null, asking = null;
  const drops = new Set(), shut = s => s?.getTracks().forEach(t => t.stop());
  const live = s => s?.getAudioTracks()[0]?.readyState === 'live';
  const cut = code => Object.assign(new Error('mic'), {code});
  const grab = async asked => {
    const mine = gen;
    let quit;
    const off = new Promise((_, no) => { quit = () => no(cut('cancelled')); drops.add(quit); });
    asked.then(s => { if (gen !== mine) shut(s); }, () => {});
    try { return await Promise.race([asked, off]); } finally { drops.delete(quit); }
  };
  navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
    monitor.close('moved'); // 耳機可能拔掉了，聲音會改從喇叭出來
    const before = ctx?.sinkId || '';
    if (!mic) await useOut(); // 錄完再換
    listeners.devices.forEach(f => f({outLost: !!before && !(ctx?.sinkId || '')}));
  });
  // iOS：playback 讓靜音鍵不影響聲音，錄音前要換成 play-and-record。
  const session = type => { if (phone && navigator.audioSession) try { navigator.audioSession.type = type; } catch { /* 舊版沒有這個值 */ } };

  // 聲卡不回應時，不能一直停在「準備中」。
  const wake = () => Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('audio'), {code: 'stuck'})), 8000))]);
  async function request(want, processing) {
    const mine = gen;
    session('play-and-record');
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('mic'), {code: window.isSecureContext === false ? 'nosecure' : 'nomic'});
    const plain = {echoCancellation: processing, noiseSuppression: processing, autoGainControl: processing, channelCount: {ideal: 1}, ...(audio.low ?? low() ? {latency: {ideal: 0}} : {})};
    const ask = c => navigator.mediaDevices.getUserMedia({audio: c}), refused = e => ['OverconstrainedError', 'NotFoundError', 'TypeError'].includes(e?.name);
    let gone = false, got;
    try {
      // 不在就用系統預設；有些手機不收細項，最後退到只要有麥克風就好。
      got = await grab((want ? ask({...plain, deviceId: {exact: want}}).catch(e => { if (!refused(e) || gen !== mine) throw e; gone = true; return ask(plain); }) : ask(plain))
        .catch(e => { if (phone && refused(e) && gen === mine) return ask(true); throw e; }));
    } catch (e) {
      if (gen !== mine) throw cut('cancelled');
      session('playback');
      throw Object.assign(new Error('mic'), {code: e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'nomic', why: e?.name ?? ''});
    }
    return {got, gone};
  }
  // 監聽：麥克風 → 效果器 → 和混音相加 → 耳機。錄音器自己另外接麥克風，這裡壞掉不影響錄音。
  // 開著時混音器改接進監聽，不留第二條直達的路，最後的保護才管得到全部。
  let mon = null, monLoad = null, monSerial = 0, monWait = null, monQuit = null, monTurn = 0;
  // Chromium 接麥克風的暫存區只會變長：卡一下就多積一段，之後每一句都跟著晚，重接才會清掉。
  // 所以監聽自己接一條，隔一陣子接一條新的來比；舊的比較晚就換過去。
  let ear = null, spare = null, side = 0, trimTimer = 0, pairWait = null;
  const SLOT = [0, 2], LATE = 96; // 監聽處理器收麥克風的兩個輸入；晚 2 ms 以上才換
  const quiet = () => { clearTimeout(trimTimer); pairWait = null; for (const s of [ear, spare]) s?.disconnect(); ear = spare = null; side = 0; };
  const trimLater = (ms, every) => { clearTimeout(trimTimer); trimTimer = setTimeout(() => trim(every).catch(() => {}), ms); };
  async function trim(every) {
    const serial = monitor.serial, gone = () => serial !== monitor.serial || !monitor.on || !ear;
    if (gone()) return;
    const next = spare = ctx.createMediaStreamSource(mic);
    next.connect(mon.node, 0, SLOT[1 - side]);
    await nap(300);
    if (gone()) return;
    const pair = await limit(new Promise(r => { pairWait = r; mon.node.port.postMessage({type: 'compare', serial}); }), 2000);
    if (gone()) return;
    pairWait = null;
    const late = pair ? lagOf(pair.now, pair.next) : 0;
    spare = null;
    if (late < LATE) { next.disconnect(); return trimLater(every, every); }
    const old = ear; ear = next; side = 1 - side; monitor.trimmed += late;
    mon.node.port.postMessage({type: 'side', serial, side});
    setTimeout(() => old.disconnect(), 100); // 淡完再拆
    trimLater(every, Math.min(every * 2, 120000)); // 一直積的裝置別一直換，每次換都可能缺一小段
  }
  const unplug = () => { quiet(); for (const s of [loop]) try { s?.disconnect(mon.node); } catch { /* 沒有接著 */ } };
  const unroute = () => { if (!mon) return; unplug(); mon.node.disconnect(); if (mon.routed) { mixer.disconnect(mon.node); mixer.connect(sink); mon.routed = false; } };
  const monitorNode = () => {
    const node = new AudioWorkletNode(ctx, 'ss-monitor', {numberOfInputs: 3, outputChannelCount: [2]});
    node.port.onmessage = ({data: m}) => {
      if (m.type.startsWith('probe')) return listeners.mixer.forEach(f => f(m));
      if (m.serial !== monSerial) return;
      if (m.type === 'monitor-level') return listeners.mixer.forEach(f => f(m));
      if (m.type === 'monitor-pair') return pairWait?.(m);
      if (monWait) monWait(m.type === 'monitor-ready'); else if (m.type === 'monitor-failed') monitor.close('failed');
    };
    // 整個處理器掛掉就不會再出聲，要馬上把伴奏接回去。還在開的話，由 open() 回報失敗。
    node.onprocessorerror = () => { if (mon?.node !== node) return; unroute(); mon = null; if (monWait) monWait(false); else monitor.close('failed'); };
    return {node, routed: false};
  };
  const monitor = {
    on: false, serial: 0, trimmed: 0, // trimmed：這次監聽清掉了多少個樣本的堆積。 serial：開好的那一次，關掉就是 0
    // plan：core/monitor.mjs 的 monitorPlan。measure：只走測試音，不接麥克風。
    async open(plan, {ids = [], level = 1, measure = false} = {}) {
      monitor.close();
      const serial = ++monSerial, off = new Promise((_, no) => { monQuit = () => no(cut('cancelled')); }), or = (p, ms) => Promise.race([limit(p, ms), off]);
      off.catch(() => {});
      try {
        // 用到才載入：載不到只是不能監聽，錄音和播放照常。
        monLoad ??= ctx.audioWorklet.addModule(blobUrl(code.monitor)).then(() => true, e => { monLoad = null; throw e; });
        const got = await or(Promise.all([monLoad, ...ids.map(k => renderer.core(k))]), 10000);
        if (!got) throw cut('fx');
        mon ??= monitorNode();
        const ready = new Promise(r => { monWait = r; });
        mon.node.port.postMessage({type: 'open', serial, level, measure, slots: plan.slots, gain: plan.gain, back: plan.back, modules: Object.fromEntries(ids.map((k, i) => [k, got[i + 1]]))});
        const ok = await or(ready, 5000);
        monWait = null;
        if (!ok || !mon) throw cut('failed');
      } catch (e) { if (serial === monSerial) monitor.close(); throw e; }
      unroute(); // 前一次留下的線（量測和錄音接法不同）全部拆掉再接
      mixer.disconnect(sink); mixer.connect(mon.node, 0, 1); mon.node.connect(sink); mon.routed = true;
      if (measure) { if (loop) mon.node.connect(loop); } else if (loop) loop.connect(mon.node, 0, 0); else if (mic) { ear = ctx.createMediaStreamSource(mic); ear.connect(mon.node, 0, 0); }
      monitor.on = !measure; monitor.serial = serial; monitor.trimmed = 0;
      if (ear) trimLater(700, 5000); // 剛打開時最容易卡
      if (!measure) listeners.monitor.forEach(f => f({on: true}));
    },
    // 監聽中改了效果器：不斷線直接換。
    async update(plan, ids = []) {
      if (!monitor.on) return;
      const serial = monitor.serial, turn = ++monTurn, got = await limit(Promise.all(ids.map(k => renderer.core(k))), 10000).catch(() => null);
      if (serial !== monitor.serial || turn !== monTurn) return;
      if (!got || !mon) return monitor.close('failed');
      mon.node.port.postMessage({type: 'plan', serial, slots: plan.slots, gain: plan.gain, back: plan.back, modules: Object.fromEntries(ids.map((k, i) => [k, got[i]]))});
    },
    probe(id, data) { mon?.node.port.postMessage({type: 'probe', id, data, serial: monitor.serial}); },
    level(v) { if (monitor.on) mon?.node.port.postMessage({type: 'level', level: v}); },
    // why：'moved' 裝置接上、拔掉或改選（沒在監聽也要通知，之前確認過的耳機不算數了）；
    // 'route' 聲卡停了或換輸出、'failed' 出錯；自己關的沒有。
    close(why = '') {
      const serial = ++monSerial, was = monitor.on; monitor.on = false; monitor.serial = 0; monWait = null; monQuit?.(); monQuit = null;
      if (mon) { mon.node.port.postMessage({type: 'off'}); setTimeout(() => { if (serial === monSerial) unroute(); }, 50); } // 淡出之後再拆線
      if (was || why === 'moved') listeners.monitor.forEach(f => f({on: false, why, was}));
    },
    onState(f) { listeners.monitor.add(f); }
  };
  const audio = {
    get rate() { return ctx?.sampleRate ?? 48000; },
    get running() { return ctx?.state === 'running'; },
    async start() {
      if (ctx) { if (ctx.state !== 'running') await wake(); return; }
      if (!window.AudioContext || !window.AudioWorkletNode) throw Object.assign(new Error('old'), {code: 'old'});
      if (!held) session('playback');
      ctx = new AudioContext({sampleRate: 48000, latencyHint: low() ? 0 : 'interactive'}); // 0：這個裝置做得到的最小緩衝。Windows 只有這樣才會用小緩衝
      audio.low = low();
      if (phone) ctx.resume().catch(() => {}); // iOS 要在手指按下的當下叫醒
      // 不是 48 kHz 的話，位置會全部算錯，寧可不開。
      if (ctx.sampleRate !== 48000) { ctx.close(); ctx = null; throw Object.assign(new Error('rate'), {code: 'rate'}); }
      await ctx.audioWorklet.addModule(blobUrl(code.mixer));
      await ctx.audioWorklet.addModule(blobUrl(code.recorder));
      mixer = new AudioWorkletNode(ctx, 'ss-mixer', {numberOfInputs: 0, outputChannelCount: [2]});
      sink = ctx.destination;
      if (test.gain !== undefined) { sink = ctx.createGain(); sink.gain.value = test.gain; sink.connect(ctx.destination); }
      mixer.connect(sink);
      recorder = new AudioWorkletNode(ctx, 'ss-recorder', {numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1]});
      const sinkGain = ctx.createGain(); sinkGain.gain.value = 0; recorder.connect(sinkGain).connect(ctx.destination); // 要接上才會被處理，但不出聲
      mixer.port.onmessage = e => listeners.mixer.forEach(f => f(e.data));
      recorder.port.onmessage = e => listeners.recorder.forEach(f => f(e.data));
      mixer.onprocessorerror = recorder.onprocessorerror = () => lost('engine');
      ctx.onstatechange = () => { if (ctx.state !== 'running') monitor.close('route'); if (ctx.state !== 'running' && !switching) lost('audio'); };
      if (ctx.state !== 'running') await wake();
      if (chosen.out) await useOut();
    },
    toMixer(m, transfer = []) { mixer?.port.postMessage(m, transfer); },
    toRecorder(m) { recorder?.port.postMessage(m); },
    onMixer(f) { listeners.mixer.add(f); return () => listeners.mixer.delete(f); },
    onRecorder(f) { listeners.recorder.add(f); return () => listeners.recorder.delete(f); },
    // 錄音中途斷線：'mic' 麥克風、'audio' 聲卡、'engine' 處理器。
    onLost(f) { listeners.lost.add(f); return () => listeners.lost.delete(f); },
    // 瀏覽器回報的延遲（毫秒），通常偏小，只當初始值。
    guessMs() {
      const input = mic?.getAudioTracks()[0]?.getSettings?.().latency ?? 0;
      return Math.round(((ctx?.outputLatency ?? 0) + (ctx?.baseLatency ?? 0) + input) * 1000);
    },
    // 預設關掉降噪、回音消除、自動音量。測試時用延遲線代替真的麥克風。
    // gone：選好的那支不在，錄之前要先問。outOk：聲音有沒有送到選好的裝置。
    async openMic({processing = false} = {}) {
      await audio.start();
      if (test.loopback !== undefined) {
        if (!loop) { loop = ctx.createDelay(5); loop.delayTime.value = test.loopback / ctx.sampleRate; mixer.connect(loop).connect(recorder); }
        return {label: 'loopback', outOk: true};
      }
      // 換好播放裝置後，再確認沒有被取消、麥克風也還在。
      const ready = async () => {
        const at = gen, m = mic, outOk = await useOut(); // 有了麥克風權限，瀏覽器才肯給播放裝置
        if (gen !== at) throw cut('cancelled');
        const bad = await audio.micReady();
        if (gen !== at) throw cut('cancelled');
        if (bad) { audio.closeMic(); throw cut(bad); }
        return {label: m.getAudioTracks()[0].label, gone: m.gone, outOk};
      };
      const want = chosen.in; // 等授權時可能又換一支，從頭到尾認同一個
      if (mic && mic.processing === processing && mic.picked === want && live(mic)) return ready();
      const early = held && held.processing === processing && held.picked === want && live(held.got) ? held : null;
      if (early) held = null;
      audio.closeMic(!!early);
      const mine = gen, {got, gone} = early ?? await request(want, processing);
      if (chosen.in !== want) { shut(got); return audio.openMic({processing}); } // 途中換了就重來
      mic = got; mic.processing = processing; mic.picked = want; mic.gone = gone;
      for (const t of mic.getAudioTracks()) { t.onended = () => { monitor.close('route'); lost('mic'); }; t.onmute = () => lost('mute'); t.onunmute = () => lost('unmute'); } // 自己呼叫 stop() 不會觸發 ended
      micSource = ctx.createMediaStreamSource(mic); micAt = performance.now();
      micSource.connect(recorder);
      // iOS 跳出詢問時會暫停聲卡，允許之後要再叫醒。
      if (phone && ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
      if (gen !== mine) throw cut('cancelled');
      return ready();
    },
    // iOS 只在手指按下的當下才肯問，所以先要麥克風、再等聲卡。拿到的先留著給 openMic；還在問就共用同一次。
    async askFirst({processing = false} = {}) {
      if (test.loopback !== undefined || live(mic)) return;
      const want = chosen.in, same = x => x?.processing === processing && x.picked === want;
      if (same(held) && live(held.got)) return;
      if (same(asking)) return asking.done;
      audio.closeMic();
      const mine = asking = {processing, picked: want};
      mine.done = request(want, processing).then(got => { if (asking === mine) held = {...got, processing, picked: want}; }).finally(() => { if (asking === mine) asking = null; });
      return mine.done;
    },
    // 錄之前再確認一次，聲卡最多等 6 秒。
    // 回傳空字串可以開始、'audioBusy' 聲卡還沒恢復、'micCut' 麥克風不在了。
    async micReady() {
      const at = gen, end = performance.now() + 6000;
      while (ctx.state !== 'running' && gen === at && performance.now() < end) { ctx.resume().catch(() => {}); await nap(100); }
      return ctx.state !== 'running' ? 'audioBusy' : test.loopback !== undefined || live(mic) ? '' : 'micCut';
    },
    // 量測和錄音前把麥克風重接一次，清掉積在瀏覽器裡的聲音，兩邊的延遲才會一樣。
    async settle() {
      if (phone || !micSource) return;
      const at = gen, wait = 400 - (performance.now() - micAt); // 剛打開會卡一下，過了再接
      if (wait > 0) await nap(wait);
      if (gen !== at || !micSource) return;
      micSource.disconnect(); micSource = ctx.createMediaStreamSource(mic); micSource.connect(recorder);
      await nap(100);
    },
    closeMic(keep = false) {
      monitor.close();
      ++gen; for (const f of [...drops]) f();
      shut(temp); temp = null; shut(held?.got); held = asking = null;
      micSource?.disconnect(); micSource = null;
      shut(mic); mic = null;
      if (!keep) session('playback');
      if (chosen.out) useOut();
    },
    // 沒給過麥克風權限時，瀏覽器不會說有哪些裝置（named 是 false）。
    devices: listed,
    // 要一次權限來列出裝置，拿到就關掉。
    async askDevices() {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('mic'), {code: window.isSecureContext === false ? 'nosecure' : 'nomic'});
      if (!mic) session('play-and-record');
      const mine = gen;
      try {
        temp = await grab(navigator.mediaDevices.getUserMedia({audio: true}));
        return await limit(listed(), 3000) ?? await Promise.reject(new Error('list'));
      } catch (e) { throw cut(gen !== mine ? 'cancelled' : e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'nomic'); }
      finally { if (gen === mine) { shut(temp); temp = null; if (!mic) session('playback'); } }
    },
    // kind：'in' 或 'out'；id 空字串是系統預設。used 是 null 表示還沒換完。
    async choose(kind, id) {
      monitor.close('moved');
      chosen[kind] = id;
      const saved = note.set(kind === 'in' ? 'mic' : 'out', id);
      const used = kind === 'in' || await useOut();
      return {used, saved, late: chosen[kind] !== id}; // late：等待時又選了別的
    },
    onDevices(f) { listeners.devices.add(f); return () => listeners.devices.delete(f); },
    monitor,
    simulated: test.loopback !== undefined,
    // 聲音現在真的送到選好的裝置。
    onChosen: () => (ctx?.sinkId || '') === chosen.out,
    // 低延遲：下次開聲卡才生效。low 是現在這張聲卡開成哪一種，還沒開是 null。
    low: null, get wantLow() { return low(); }, setLow: on => note.set('low', on ? '1' : '0'),
    micMissing: () => test.loopback === undefined && !navigator.mediaDevices?.getUserMedia,
    // 螢幕關了，麥克風和聲卡都會停。
    async keepAwake(on) {
      audio.wantAwake = on;
      try {
        if (!on) { const w = awake; awake = null; await w?.release(); }
        else if (!awake || awake.released) { const w = await navigator.wakeLock?.request('screen') ?? null; if (audio.wantAwake) awake = w; else await w?.release(); }
      } catch { awake = null; }
    }
  };

  const files = {
    // 使用者取消就回傳空陣列。
    pick({accept = 'audio/*,.wav,.mp3,.m4a', multiple = false} = {}) {
      return new Promise(resolve => {
        const input = Object.assign(document.createElement('input'), {type: 'file', accept, multiple});
        input.onchange = () => { resolve([...input.files]); if (phone) input.remove(); };
        input.oncancel = () => { resolve([]); if (phone) input.remove(); };
        if (phone) { input.hidden = true; document.body.append(input); } // iOS：選檔鈕沒掛在頁面上，選完有時收不到通知
        input.click();
      });
    },
    // 解碼成 48 kHz 的 Float32Array[]。
    async decode(file) {
      // 手機用離線解碼器，iOS 選檔時會停掉聲卡。
      if (phone) {
        const b = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await file.arrayBuffer());
        return Array.from({length: Math.min(2, b.numberOfChannels)}, (_, c) => b.getChannelData(c).slice());
      }
      await audio.start();
      const data = await file.arrayBuffer();
      const b = await ctx.decodeAudioData(data);
      return Array.from({length: Math.min(2, b.numberOfChannels)}, (_, c) => b.getChannelData(c).slice());
    },
    // bytes：一塊資料，或一串片段。
    save(name, bytes, type = 'audio/wav') {
      const a = document.createElement('a'), url = URL.createObjectURL(new Blob(Array.isArray(bytes) ? bytes : [bytes], {type}));
      a.href = url; a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
    // 手機的分享面板；不支援就回傳 null。
    shareable(name, bytes, type = 'audio/wav') {
      try { const f = new File([bytes], name, {type}); return navigator.canShare?.({files: [f]}) ? () => navigator.share({files: [f]}) : null; } catch { return null; }
    }
  };

  const storage = {
    async open() { if (test.noStorage) throw new Error('storage disabled for test'); return idb(); },
    // 只准一個分頁編輯，不然會互相蓋掉草稿。
    // 回傳 true 拿到、false 別的分頁在用、null 做不到（畫面要提醒）。
    // wait：等到別的分頁關掉，之後要重新載入。
    lock({wait = false, name = 'mujiu-studio-editor'} = {}) {
      if (!navigator.locks) return Promise.resolve(null);
      if (wait) return navigator.locks.request(name, () => {});
      return new Promise(resolve => {
        navigator.locks.request(name, {ifAvailable: true}, l => { resolve(!!l); return l ? new Promise(() => {}) : undefined; }).catch(() => resolve(null));
      });
    },
    async persist() { try { return await navigator.storage?.persist?.(); } catch { return false; } },
    async estimate() { try { return await navigator.storage?.estimate?.(); } catch { return null; } }
  };

  // 效果器核心：用到才下載，瀏覽器會核對雜湊。
  const cores = new Map(), nap = ms => new Promise(r => setTimeout(r, ms));
  const download = id => new Promise((ok, no) => {
    const s = document.createElement('script'), end = f => { clearTimeout(late); s.remove(); f(); };
    const fail = () => end(() => no(Object.assign(new Error(`fx ${id}`), {code: 'fx'}))), late = setTimeout(fail, 30000);
    s.onerror = fail;
    s.onload = () => { const b64 = self.mujiuFx?.[id]; if (!b64) return fail(); delete self.mujiuFx[id]; end(() => ok(Uint8Array.from(atob(b64), c => c.charCodeAt(0)))); };
    s.integrity = fx[id].sri; s.src = new URL(fx[id].src, document.baseURI).href;
    document.head.append(s);
  });
  // 這一批的下載進度，全部結束就歸零。
  const batch = {done: 0, total: 0, tell: new Set()}, tell = () => batch.tell.forEach(f => f({done: batch.done, total: batch.total}));
  const counted = p => { ++batch.total; tell(); return p.finally(() => { ++batch.done; tell(); if (batch.done === batch.total) { batch.done = batch.total = 0; tell(); } }); };
  const core = id => {
    if (!cores.has(id)) cores.set(id, counted(download(id).catch(() => nap(800).then(() => download(id)))).catch(e => { cores.delete(id); throw e; }));
    return cores.get(id);
  };

  // 一軌一個背景執行緒。
  const workerFor = track => {
    let w = workers.get(track);
    if (!w) {
      w = {worker: new Worker(blobUrl(code.worker)), jobs: new Map()};
      w.has = new Set();
      // 掛掉或一分鐘沒回音：等它的工作都要收到失敗，名額才會還回去。
      const fail = why => { clearTimeout(w.watch); const jobs = [...w.jobs.values()]; w.jobs.clear(); renderer.drop(track, w); for (const j of jobs) j.reject(new Error(why)); };
      w.beat = () => { clearTimeout(w.watch); if (w.jobs.size) w.watch = setTimeout(() => fail('worker-timeout'), 60000); };
      w.worker.onerror = e => { e.preventDefault?.(); fail(e.message || 'worker'); };
      w.worker.onmessageerror = () => fail('worker-message');
      w.worker.onmessage = ({data: m}) => {
        w.beat();
        const job = w.jobs.get(m.serial);
        if (!job) return;
        if (m.type === 'progress') return job.progress(m.value);
        if (m.type === 'preview') return job.preview(m.patch);
        w.jobs.delete(m.serial); w.beat();
        // 閒置就收掉，還回記憶體。
        // 留著存檔點的多等 2 分鐘，其他 5 秒。
        if (m.type === 'done') w.keeps = m.result.kept >= 0;
        clearTimeout(w.idle);
        if (!w.jobs.size) w.idle = setTimeout(() => { if (!w.jobs.size) renderer.drop(track); }, w.keeps ? 120000 : 5000);
        if (m.type === 'done') job.resolve(m.result);
        else if (m.type === 'cancelled') job.reject({cancelled: true});
        else job.reject(new Error(m.message));
      };
      workers.set(track, w);
    }
    return w;
  };
  const renderer = {
    // 依記憶體與核心數決定；九款全開時一軌約多用 300 MB。
    parallel: Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, (navigator.deviceMemory ?? 4) >= 8 && !phone ? 2 : 1)),
    core, // EQ 曲線在主畫面量
    onLoading(f) { batch.tell.add(f); }, // total 是 0 表示沒有在下載
    onOnline(f) { window.addEventListener('online', f); },
    async render({track, rate, audio: input, slots, input: inputId, gain, fixed, ref, limit, keepAt, preview, onPreview, stale, progress}) {
      if (!slots.length) { renderer.forget(track); return {audio: input, meters: {}, latency: 0, gain: 1, tools: [], ms: 0}; }
      const need = [...new Set(slots.map(s => s.id))], got = await Promise.all(need.map(core));
      if (stale()) throw {cancelled: true};
      const w = workerFor(track), id = ++serial, fresh = need.map((k, i) => [k, got[i]]).filter(([k]) => !w.has.has(k));
      clearTimeout(w.idle);
      if (fresh.length) { w.worker.postMessage({type: 'wasm', modules: Object.fromEntries(fresh)}); for (const [k] of fresh) w.has.add(k); }
      return new Promise((resolve, reject) => {
        w.jobs.set(id, {resolve, reject, progress: v => { if (!stale()) progress(v); }, preview: p => { if (!stale()) onPreview?.(p); }});
        w.worker.postMessage({type: 'render', serial: id, rate, audio: input, slots, input: inputId, gain, fixed, ref, limit, keepAt, preview}, [...new Set([...input, ...ref ?? []].map(x => x.buffer))]);
        w.beat();
      });
    },
    // 不再編輯這軌：連存檔點一起放掉。
    forget(track) { const w = workers.get(track); if (!w) return; if (w.jobs.size) w.worker.postMessage({type: 'forget'}); else renderer.drop(track); },
    drop(track, only = null) { const w = workers.get(track); if (w && (!only || w === only)) { clearTimeout(w.idle); clearTimeout(w.watch); w.worker.terminate(); workers.delete(track); for (const j of w.jobs.values()) j.reject({cancelled: true}); w.jobs.clear(); } }
  };

  // 使用者選過才記，沒選過是 null。
  const language = {
    saved: () => note.get('lang'),
    // 網址的 ?lang= 優先，選了之後要拿掉，重新整理才會照選的。
    keep(id) {
      const u = new URL(location.href);
      if (u.searchParams.has('lang')) { u.searchParams.delete('lang'); history.replaceState(null, '', u); }
      return note.set('lang', id);
    },
    prefers: () => navigator.languages ?? [navigator.language]
  };

  // Safari 開著防跨站追蹤時，一週沒來就可能清掉資料。
  const ua = navigator.userAgent, shortLived = /Safari\//.test(ua) && !/Chrom(e|ium)|Edg|Firefox|FxiOS|CriOS/.test(ua);
  const forget = () => { for (const k of ['lang', 'mic', 'out', 'low']) note.set(k, null); };
  return {audio, files, storage, renderer, language, forget, shortLived, reload: () => location.reload(), kind: 'browser'};
}
