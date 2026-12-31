// SPDX-License-Identifier: AGPL-3.0-only
// 平台介面（見 PLATFORM.md）：聲卡、麥克風、檔案、草稿儲存、背景運算全部從這裡進出。
// 這是唯一的實作（瀏覽器）。畫面、專案模型、復原都不直接碰這些 API，之後桌機版換掉這一個檔就好。
const blobUrl = (code, type = 'text/javascript') => URL.createObjectURL(new Blob([code], {type}));

// IndexedDB 包成 get/put/del/keys。連線被瀏覽器關掉（清空間、休眠）時自動重開一次。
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

// 記在 localStorage 的小設定。和沐玖 APP 同網域，名稱都帶自己的前綴。
const note = {
  get(k) { try { return localStorage.getItem(`mujiu-studio-${k}`); } catch { return null; } },
  set(k, v) { try { if (v) localStorage.setItem(`mujiu-studio-${k}`, v); else localStorage.removeItem(`mujiu-studio-${k}`); return true; } catch { return false; } }
};

// phone：手機瀏覽器（尤其 iOS）另外要顧的事：靜音鍵、麥克風與喇叭切換、解碼不必先開聲卡、螢幕別睡著。
export function browserPlatform({fx, code, test = {}, phone = false}) {
  let ctx = null, mixer = null, recorder = null, mic = null, micSource = null, loop = null;
  const listeners = {mixer: new Set(), recorder: new Set(), lost: new Set(), devices: new Set()};
  const lost = why => listeners.lost.forEach(f => f(why));
  const workers = new Map();
  let serial = 0, awake = null, switching = 0;
  // 使用者選的麥克風與播放裝置（空字串＝系統預設）。編號只有這個網站認得。
  const chosen = {in: note.get('mic') ?? '', out: note.get('out') ?? ''};
  const canOut = () => !!window.AudioContext && 'setSinkId' in AudioContext.prototype;
  const listed = async () => {
    const all = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    const of = kind => all.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').map(d => ({id: d.deviceId, label: d.label}));
    const inputs = of('audioinput'), outputs = of('audiooutput');
    return {inputs, outputs, named: inputs.some(d => d.label), canOut: canOut(), chosen: {...chosen}};
  };
  // 把聲音送到選好的裝置；它不在就先用系統預設，接回來再換過去。
  // 一次只換一個、每次都看最新的選擇，前一次真的結束才換下一次：慢的那次不會把後來的蓋掉。
  const limit = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);
  const applyOut = async () => {
    if (!canOut()) return !chosen.out;
    if (!ctx) return true; // 還沒開聲卡，開的時候會套用
    const id = chosen.out && (await limit(listed(), 3000))?.outputs.some(d => d.id === chosen.out) ? chosen.out : '';
    if ((ctx.sinkId || '') !== id) {
      ++switching; // 換裝置時聲卡會停一下，不算斷線
      try { await ctx.setSinkId(id).catch(() => ctx.setSinkId('')); } catch { /* 維持原本的裝置 */ }
      finally { if (ctx.state !== 'running' && ctx.state !== 'closed') await limit(ctx.resume().catch(() => {}), 2000); --switching; }
    }
    // 兩次都換不成的話，聲音還在原本那個裝置上，不能說成系統預設。
    return (ctx.sinkId || '') === chosen.out || (ctx.sinkId ? 'kept' : false);
  };
  let route = Promise.resolve();
  // 回傳 true 用到選的那個、false 改用系統預設、'kept' 換不過去所以還在原本那個、null 還沒換完（畫面不等了，但下一次仍會排在它後面）。
  const useOut = async () => { route = route.then(applyOut, applyOut); return await limit(route, 5000) ?? null; };
  // 麥克風一次只給一個流程用。closeMic() 會讓還在等授權的那次馬上放棄，晚到的串流直接關掉。
  let gen = 0, temp = null;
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
    const before = ctx?.sinkId || '';
    if (!mic) await useOut(); // 錄音中不動裝置，錄完再換
    listeners.devices.forEach(f => f({outLost: !!before && !(ctx?.sinkId || '')}));
  });
  // iOS 16.4 起：playback 讓靜音鍵不會把聲音關掉，要錄音時得先換成 play-and-record。
  const session = type => { if (phone && navigator.audioSession) try { navigator.audioSession.type = type; } catch { /* 舊版沒有這個值 */ } };

  // 聲卡一直不回應的話，不能讓畫面停在「準備中」。
  const wake = () => Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('audio'), {code: 'stuck'})), 8000))]);
  const audio = {
    get rate() { return ctx?.sampleRate ?? 48000; },
    get running() { return ctx?.state === 'running'; },
    async start() {
      if (ctx) { if (ctx.state !== 'running') await wake(); return; }
      if (!window.AudioContext || !window.AudioWorkletNode) throw Object.assign(new Error('old'), {code: 'old'});
      session('playback');
      ctx = new AudioContext({sampleRate: 48000, latencyHint: 'interactive'});
      if (phone) ctx.resume().catch(() => {}); // iOS 要在手指按下的當下就叫醒，等模組載完才叫會太晚
      // 專案與時間軸都是 48 kHz；瀏覽器不給的話，位置會全部算錯，寧可不開。
      if (ctx.sampleRate !== 48000) { ctx.close(); ctx = null; throw Object.assign(new Error('rate'), {code: 'rate'}); }
      await ctx.audioWorklet.addModule(blobUrl(code.mixer));
      await ctx.audioWorklet.addModule(blobUrl(code.recorder));
      mixer = new AudioWorkletNode(ctx, 'ss-mixer', {numberOfInputs: 0, outputChannelCount: [2]});
      if (test.gain !== undefined) { const g = ctx.createGain(); g.gain.value = test.gain; mixer.connect(g).connect(ctx.destination); } else mixer.connect(ctx.destination);
      recorder = new AudioWorkletNode(ctx, 'ss-recorder', {numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1]});
      const sinkGain = ctx.createGain(); sinkGain.gain.value = 0; recorder.connect(sinkGain).connect(ctx.destination); // 讓它一直被處理，但不出聲
      mixer.port.onmessage = e => listeners.mixer.forEach(f => f(e.data));
      recorder.port.onmessage = e => listeners.recorder.forEach(f => f(e.data));
      mixer.onprocessorerror = recorder.onprocessorerror = () => lost('engine');
      ctx.onstatechange = () => { if (ctx.state !== 'running' && !switching) lost('audio'); };
      if (ctx.state !== 'running') await wake();
      if (chosen.out) await useOut();
    },
    toMixer(m, transfer = []) { mixer?.port.postMessage(m, transfer); },
    toRecorder(m) { recorder?.port.postMessage(m); },
    onMixer(f) { listeners.mixer.add(f); return () => listeners.mixer.delete(f); },
    onRecorder(f) { listeners.recorder.add(f); return () => listeners.recorder.delete(f); },
    // 錄音中途斷線：'mic' 麥克風被拔掉或收回權限、'audio' 聲卡停了、'engine' 處理器壞了。
    onLost(f) { listeners.lost.add(f); return () => listeners.lost.delete(f); },
    // 瀏覽器自己報的延遲（毫秒），通常偏小，只當初始值。
    guessMs() {
      const input = mic?.getAudioTracks()[0]?.getSettings?.().latency ?? 0;
      return Math.round(((ctx?.outputLatency ?? 0) + (ctx?.baseLatency ?? 0) + input) * 1000);
    },
    // 麥克風：預設關掉降噪、回音消除、自動音量。測試時可以用延遲線把播放接回來當麥克風（不碰真的麥克風）。
    // gone：選好的那支不在，拿到的是系統預設的（label 是它的名字），錄之前要先問使用者。outOk：聲音有沒有送到選好的裝置。
    async openMic({processing = false} = {}) {
      await audio.start();
      if (test.loopback !== undefined) {
        if (!loop) { loop = ctx.createDelay(5); loop.delayTime.value = test.loopback / ctx.sampleRate; mixer.connect(loop).connect(recorder); }
        return {label: 'loopback', outOk: true};
      }
      // 都接好了：等換好播放裝置，再確認這段時間沒有被取消、麥克風也還在。
      const ready = async () => {
        const at = gen, m = mic, outOk = await useOut(); // 有了麥克風權限，瀏覽器才肯給播放裝置
        if (gen !== at) throw cut('cancelled');
        const bad = await audio.micReady();
        if (gen !== at) throw cut('cancelled');
        if (bad) { audio.closeMic(); throw cut(bad); }
        return {label: m.getAudioTracks()[0].label, gone: m.gone, outOk};
      };
      const want = chosen.in; // 等授權時使用者可能又換一支，從頭到尾認同一個
      if (mic && mic.processing === processing && mic.picked === want && live(mic)) return ready();
      audio.closeMic();
      const mine = gen;
      session('play-and-record');
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('mic'), {code: window.isSecureContext === false ? 'nosecure' : 'nomic'});
      const plain = {echoCancellation: processing, noiseSuppression: processing, autoGainControl: processing, channelCount: {ideal: 1}};
      const ask = c => navigator.mediaDevices.getUserMedia({audio: c}), refused = e => ['OverconstrainedError', 'NotFoundError', 'TypeError'].includes(e?.name);
      let gone = false, got;
      try {
        // 先要選好的那支；不在就用系統預設（畫面會說）。有些手機瀏覽器不收細項，最後退到只要有麥克風就好。
        got = await grab((want ? ask({...plain, deviceId: {exact: want}}).catch(e => { if (!refused(e) || gen !== mine) throw e; gone = true; return ask(plain); }) : ask(plain))
          .catch(e => { if (phone && refused(e) && gen === mine) return ask(true); throw e; }));
      } catch (e) {
        if (gen !== mine) throw cut('cancelled');
        session('playback');
        throw Object.assign(new Error('mic'), {code: e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'nomic'});
      }
      if (chosen.in !== want) { shut(got); return audio.openMic({processing}); } // 途中換了：重來，不要錄到舊的那支
      mic = got; mic.processing = processing; mic.picked = want; mic.gone = gone;
      for (const t of mic.getAudioTracks()) { t.onended = () => lost('mic'); t.onmute = () => lost('mute'); t.onunmute = () => lost('unmute'); } // 自己呼叫 stop() 不會觸發 ended
      micSource = ctx.createMediaStreamSource(mic);
      micSource.connect(recorder);
      // iOS 跳出詢問視窗時會暫停聲卡，允許之後要再叫醒一次。
      if (phone && ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
      if (gen !== mine) throw cut('cancelled');
      return ready();
    },
    // 開始錄之前再問一次：等使用者回答的時候，麥克風可能拔掉了，聲卡也可能被電話或系統暫停（最多等它 6 秒）。
    // 回傳空字串可以開始、'audioBusy' 聲卡還沒恢復、'micCut' 麥克風不在了。
    async micReady() {
      const at = gen, end = performance.now() + 6000;
      while (ctx.state !== 'running' && gen === at && performance.now() < end) { ctx.resume().catch(() => {}); await nap(100); }
      return ctx.state !== 'running' ? 'audioBusy' : test.loopback !== undefined || live(mic) ? '' : 'micCut';
    },
    closeMic() {
      ++gen; for (const f of [...drops]) f();
      shut(temp); temp = null;
      micSource?.disconnect(); micSource = null;
      shut(mic); mic = null;
      session('playback');
      if (chosen.out) useOut();
    },
    // 可以選的裝置。沒給過麥克風權限時，瀏覽器不會說有哪些（named 是 false）。
    devices: listed,
    // 要一次麥克風權限來列出裝置，拿到就馬上關掉。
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
    // kind：'in' 或 'out'；id 空字串是系統預設。回傳 {used, saved, late}；used 是 null 表示還沒換完。
    async choose(kind, id) {
      chosen[kind] = id;
      const saved = note.set(kind === 'in' ? 'mic' : 'out', id);
      const used = kind === 'in' || await useOut();
      return {used, saved, late: chosen[kind] !== id}; // late：等待時又選了別的，以後來那次為準
    },
    onDevices(f) { listeners.devices.add(f); return () => listeners.devices.delete(f); },
    micMissing: () => test.loopback === undefined && !navigator.mediaDevices?.getUserMedia,
    // 錄音和匯出時別讓手機自己關螢幕（關了麥克風和聲卡都會停）。等待中又改變主意的話，拿到就馬上放掉。
    async keepAwake(on) {
      audio.wantAwake = on;
      try {
        if (!on) { const w = awake; awake = null; await w?.release(); }
        else if (!awake || awake.released) { const w = await navigator.wakeLock?.request('screen') ?? null; if (audio.wantAwake) awake = w; else await w?.release(); }
      } catch { awake = null; }
    }
  };

  const files = {
    // 回傳 File 陣列；使用者取消就是空陣列。
    pick({accept = 'audio/*,.wav,.mp3,.m4a', multiple = false} = {}) {
      return new Promise(resolve => {
        const input = Object.assign(document.createElement('input'), {type: 'file', accept, multiple});
        input.onchange = () => { resolve([...input.files]); if (phone) input.remove(); };
        input.oncancel = () => { resolve([]); if (phone) input.remove(); };
        if (phone) { input.hidden = true; document.body.append(input); } // iOS 沒掛在頁面上的選檔鈕，選完有時收不到通知
        input.click();
      });
    },
    // 解碼成 48 kHz（和專案一樣），回傳 Float32Array[]。
    async decode(file) {
      // 手機：用離線的解碼器，不必等聲卡醒來（iOS 選檔時會把聲卡停掉）。
      if (phone) {
        const b = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await file.arrayBuffer());
        return Array.from({length: Math.min(2, b.numberOfChannels)}, (_, c) => b.getChannelData(c).slice());
      }
      await audio.start();
      const data = await file.arrayBuffer();
      const b = await ctx.decodeAudioData(data);
      return Array.from({length: Math.min(2, b.numberOfChannels)}, (_, c) => b.getChannelData(c).slice());
    },
    // bytes：一塊資料，或一串片段（專案備份檔）。
    save(name, bytes, type = 'audio/wav') {
      const a = document.createElement('a'), url = URL.createObjectURL(new Blob(Array.isArray(bytes) ? bytes : [bytes], {type}));
      a.href = url; a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
    // 手機的分享面板（存到檔案、傳到別的 App）。不支援就回傳 null，畫面只留下載鈕。
    shareable(name, bytes, type = 'audio/wav') {
      try { const f = new File([bytes], name, {type}); return navigator.canShare?.({files: [f]}) ? () => navigator.share({files: [f]}) : null; } catch { return null; }
    }
  };

  const storage = {
    async open() { if (test.noStorage) throw new Error('storage disabled for test'); return idb(); },
    // 同一時間只准一個分頁編輯：兩個分頁會互相蓋掉草稿。拿到鎖就握到分頁關掉為止。
    // 回傳 true 拿到、false 別的分頁在用、null 這個瀏覽器做不到（畫面要提醒）。
    // wait：等到別的分頁關掉才回來（之後要重新載入，不能沿用舊內容）。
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

  // 效果器核心：用到才下載，一款一次。瀏覽器會核對雜湊，內容不對就不執行。
  const cores = new Map(), nap = ms => new Promise(r => setTimeout(r, ms));
  const download = id => new Promise((ok, no) => {
    const s = document.createElement('script'), end = f => { clearTimeout(late); s.remove(); f(); };
    const fail = () => end(() => no(Object.assign(new Error(`fx ${id}`), {code: 'fx'}))), late = setTimeout(fail, 30000);
    s.onerror = fail;
    s.onload = () => { const b64 = self.mujiuFx?.[id]; if (!b64) return fail(); delete self.mujiuFx[id]; end(() => ok(Uint8Array.from(atob(b64), c => c.charCodeAt(0)))); };
    s.integrity = fx[id].sri; s.src = new URL(fx[id].src, document.baseURI).href;
    document.head.append(s);
  });
  // 下載進度：這一批要幾款、好了幾款。全部結束（成功或失敗）就歸零。
  const batch = {done: 0, total: 0, tell: new Set()}, tell = () => batch.tell.forEach(f => f({done: batch.done, total: batch.total}));
  const counted = p => { ++batch.total; tell(); return p.finally(() => { ++batch.done; tell(); if (batch.done === batch.total) { batch.done = batch.total = 0; tell(); } }); };
  const core = id => {
    if (!cores.has(id)) cores.set(id, counted(download(id).catch(() => nap(800).then(() => download(id)))).catch(e => { cores.delete(id); throw e; }));
    return cores.get(id);
  };

  // 一軌一個背景執行緒，同時算好幾軌。
  const workerFor = track => {
    let w = workers.get(track);
    if (!w) {
      w = {worker: new Worker(blobUrl(code.worker)), jobs: new Map()};
      w.has = new Set();
      // 背景執行緒掛掉（記憶體不足、啟動失敗）或一分鐘沒有任何回音：所有等它的工作都要收到失敗，名額才會還回去。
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
        // 閒置就收掉背景執行緒，把它占的記憶體還回去（下次要用再開，編譯核心不到 0.1 秒）。
        // 留著存檔點的那軌（正在編輯）多等 2 分鐘，其他 5 秒。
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
    // 同時算幾軌：依裝置記憶體與核心數決定（瀏覽器回報的記憶體最多 8 GB）。每軌九款全開時一軌約多用 300 MB。
    parallel: Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, (navigator.deviceMemory ?? 4) >= 8 && !phone ? 2 : 1)),
    core, // 單獨要一款的核心（EQ 曲線在主畫面量）
    onLoading(f) { batch.tell.add(f); }, // {done, total}；total 是 0 表示沒有在下載
    onOnline(f) { window.addEventListener('online', f); },
    async render({track, rate, audio: input, slots, input: inputId, keepAt, preview, onPreview, stale, progress}) {
      if (!slots.length) { renderer.forget(track); return {audio: input, meters: {}, latency: 0, gain: 1, tools: [], ms: 0}; }
      const need = [...new Set(slots.map(s => s.id))], got = await Promise.all(need.map(core));
      if (stale()) throw {cancelled: true};
      const w = workerFor(track), id = ++serial, fresh = need.map((k, i) => [k, got[i]]).filter(([k]) => !w.has.has(k));
      clearTimeout(w.idle);
      if (fresh.length) { w.worker.postMessage({type: 'wasm', modules: Object.fromEntries(fresh)}); for (const [k] of fresh) w.has.add(k); }
      return new Promise((resolve, reject) => {
        w.jobs.set(id, {resolve, reject, progress: v => { if (!stale()) progress(v); }, preview: p => { if (!stale()) onPreview?.(p); }});
        w.worker.postMessage({type: 'render', serial: id, rate, audio: input, slots, input: inputId, keepAt, preview}, [...new Set(input.map(x => x.buffer))]);
        w.beat();
      });
    },
    // 不再編輯這軌：沒在算就直接收掉背景執行緒（連存檔點一起放掉）。
    forget(track) { const w = workers.get(track); if (!w) return; if (w.jobs.size) w.worker.postMessage({type: 'forget'}); else renderer.drop(track); },
    drop(track, only = null) { const w = workers.get(track); if (w && (!only || w === only)) { clearTimeout(w.idle); clearTimeout(w.watch); w.worker.terminate(); workers.delete(track); for (const j of w.jobs.values()) j.reject({cancelled: true}); w.jobs.clear(); } }
  };

  // 介面語言：使用者在設定選的才記；沒選過就是 null。
  const language = {
    saved: () => note.get('lang'),
    // 網址上的 ?lang= 優先，所以自己選了之後要拿掉，重新整理才會是選的那個。
    keep(id) {
      const u = new URL(location.href);
      if (u.searchParams.has('lang')) { u.searchParams.delete('lang'); history.replaceState(null, '', u); }
      return note.set('lang', id);
    },
    prefers: () => navigator.languages ?? [navigator.language]
  };

  // Safari 開著防跨站追蹤時，一週沒來這個網站就可能清掉資料。
  const ua = navigator.userAgent, shortLived = /Safari\//.test(ua) && !/Chrom(e|ium)|Edg|Firefox|FxiOS|CriOS/.test(ua);
  // 刪除本機資料時一起清掉的小設定。
  const forget = () => { for (const k of ['lang', 'mic', 'out']) note.set(k, null); };
  return {audio, files, storage, renderer, language, forget, shortLived, reload: () => location.reload(), kind: 'browser'};
}
