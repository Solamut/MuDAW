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

export function browserPlatform({wasm, code, test = {}}) {
  let ctx = null, mixer = null, recorder = null, mic = null, micSource = null, loop = null;
  const listeners = {mixer: new Set(), recorder: new Set(), lost: new Set()};
  const lost = why => listeners.lost.forEach(f => f(why));
  const workers = new Map();
  let serial = 0;

  // 聲卡一直不回應的話，不能讓畫面停在「準備中」。
  const wake = () => Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('audio'), {code: 'stuck'})), 8000))]);
  const audio = {
    get rate() { return ctx?.sampleRate ?? 48000; },
    get running() { return ctx?.state === 'running'; },
    async start() {
      if (ctx) { if (ctx.state !== 'running') await wake(); return; }
      if (!window.AudioContext || !window.AudioWorkletNode) throw Object.assign(new Error('old'), {code: 'old'});
      ctx = new AudioContext({sampleRate: 48000, latencyHint: 'interactive'});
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
      ctx.onstatechange = () => { if (ctx.state !== 'running') lost('audio'); };
      if (ctx.state !== 'running') await wake();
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
    async openMic({processing = false} = {}) {
      await audio.start();
      if (test.loopback !== undefined) {
        if (!loop) { loop = ctx.createDelay(5); loop.delayTime.value = test.loopback / ctx.sampleRate; mixer.connect(loop).connect(recorder); }
        return {label: 'loopback'};
      }
      if (mic && mic.processing === processing && mic.getAudioTracks()[0]?.readyState === 'live') return {label: mic.getAudioTracks()[0].label};
      audio.closeMic();
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('mic'), {code: window.isSecureContext === false ? 'nosecure' : 'nomic'});
      try {
        mic = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: processing, noiseSuppression: processing, autoGainControl: processing, channelCount: {ideal: 1}}});
      } catch (e) {
        throw Object.assign(new Error('mic'), {code: e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'nomic'});
      }
      mic.processing = processing;
      for (const t of mic.getAudioTracks()) { t.onended = () => lost('mic'); t.onmute = () => lost('mute'); t.onunmute = () => lost('unmute'); } // 自己呼叫 stop() 不會觸發 ended
      micSource = ctx.createMediaStreamSource(mic);
      micSource.connect(recorder);
      return {label: mic.getAudioTracks()[0]?.label ?? ''};
    },
    closeMic() {
      micSource?.disconnect(); micSource = null;
      mic?.getTracks().forEach(t => t.stop()); mic = null;
    }
  };

  const files = {
    // 回傳 File 陣列；使用者取消就是空陣列。
    pick({accept = 'audio/*,.wav,.mp3,.m4a', multiple = false} = {}) {
      return new Promise(resolve => {
        const input = Object.assign(document.createElement('input'), {type: 'file', accept, multiple});
        input.onchange = () => resolve([...input.files]);
        input.oncancel = () => resolve([]);
        input.click();
      });
    },
    // 解碼成 48 kHz（和專案一樣），回傳 Float32Array[]。
    async decode(file) {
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

  // 一軌一個背景執行緒，同時算好幾軌。
  const workerFor = track => {
    let w = workers.get(track);
    if (!w) {
      w = {worker: new Worker(blobUrl(code.worker)), jobs: new Map()};
      w.worker.postMessage({type: 'wasm', modules: wasm});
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
    parallel: Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, (navigator.deviceMemory ?? 4) >= 8 ? 2 : 1)),
    render({track, rate, audio: input, slots, input: inputId, keepAt, preview, onPreview, stale, progress}) {
      if (!slots.length) { renderer.forget(track); return Promise.resolve({audio: input, meters: {}, latency: 0, gain: 1, tools: [], ms: 0}); }
      const w = workerFor(track), id = ++serial;
      clearTimeout(w.idle);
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

  // Safari 開著防跨站追蹤時，一週沒來這個網站就可能清掉資料。
  const ua = navigator.userAgent, shortLived = /Safari\//.test(ua) && !/Chrom(e|ium)|Edg|Firefox|FxiOS|CriOS/.test(ua);
  return {audio, files, storage, renderer, shortLived, reload: () => location.reload(), kind: 'browser'};
}
