// SPDX-License-Identifier: AGPL-3.0-only
// 工具鏈＋工具面板：獨立元件，動作全部用 onAction 丟出去。
// createToolRack(root, {defs, text, art, graphs, onAction})
//   defs：{工具: {name, params: [{id,min,max,def,step,unit,show,type}]}}（web/app/tools.mjs 的 TOOLS）
//   text：{tools: {工具: {nick, role, params}}, eqTypes, roots, scales, ui: {...}}
//   art：工具 → 圖片網址；graphs：GRAPHS（graphs.mjs）
//   回傳 {render(view), tick(live)}
//   動作和 open 裡的 id 都是 keyOf 的值，同款的也分得開。
//   view：{mode: 'all' 總覽卡片｜'one' 細調一個, send: {value, text, on, auto}, chain: [{id,key,on,values,auto}], open, bypassAll, band, more, busy, progress, curve, focus}
//   live：{frame, rate, series(toolId, k)}
import {icon} from './help.mjs';
import {PANELS, NO_GAIN, fxName, formatValue, parseValue, toPos, fromPos, mainParams} from './fx-layout.mjs';
import {MIX, height, level} from '../core/automation.mjs';
import {keyOf} from '../core/tools.mjs';
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const fill = (s, a, b) => String(s).replace('{a}', a).replace('{b}', b);

export const formatParam = formatValue;
const syncRange = i => { i.style.setProperty('--attr-min', i.min || 0); i.style.setProperty('--attr-max', i.max || 100); i.style.setProperty('--control-value', i.value); };
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function createToolRack(root, {defs, text, art, graphs, onAction}) {
  root.classList.add('ss-toolrack');
  root.innerHTML = '<div class="chain-strip scroller" role="list"></div><div class="tool-editor-wrap"></div><div class="sr-only" aria-live="polite"></div>';
  const strip = root.children[0], wrap = root.children[1], say = root.children[2];
  let view = null, canvas = null, drag = null, sticker = null, lastLive = null;
  const T = text.ui;
  const slotOf = key => view.chain.find(s => keyOf(s) === key);
  const nameOf = s => fxName(view.chain, s, text.tools[s.id].fn);
  const label = (toolId, pid) => text.tools[toolId]?.params?.[pid.replace(/\d+$/, '')] ?? pid;

  function render(v) {
    const was = view?.open, left = strip.scrollLeft, all = v.mode === 'all', f = strip.contains(document.activeElement) && document.activeElement, back = f && (f.dataset.dial ? `[data-dial="${f.dataset.dial}"]` : f.dataset.tune ? `[data-tune="${f.dataset.tune}"]` : f.dataset.toggle ? `[data-toggle="${f.dataset.toggle}"]` : null);
    view = v;
    const chips = [];
    v.chain.forEach((s, i) => {
      if (i) chips.push('<span class="chain-arrow" aria-hidden="true"></span>');
      const on = s.on && !v.bypassAll, key = keyOf(s), open = !all && v.open === key, name = esc(nameOf(s));
      chips.push(`<div class="tool-sticker${all ? ' fx-card' : ''}${on ? '' : ' off'}${open ? ' active' : ''}" role="listitem" tabindex="0" draggable="false" data-tool="${key}" data-index="${i}" aria-current="${open}" aria-label="${i + 1}. ${name}：${on ? T.on : T.off}" data-help="tool:${s.id}">
        ${all ? '<div class="fc-head">' : ''}<img src="${art[s.id]}" alt="" draggable="false"><span class="ts-nick">${name}${all ? `<small>${esc(text.tools[s.id].nick)}</small>` : ''}</span>
        <button type="button" class="ts-power" data-toggle="${key}" data-help="toolPower" role="switch" aria-checked="${s.on}" aria-label="${name}">${icon('power')}</button>${all ? `</div>
        <div class="fc-dials">${mainParams(s).map(pid => dial(s, pid)).join('')}</div>
        <div class="fc-foot"><button type="button" class="fx-btn" data-tune="${key}" aria-label="${esc(`${T.tune}：${nameOf(s)}`)}">${esc(T.tune)}</button><button type="button" class="ic-btn danger" data-drop="${key}" data-help="removeTool" aria-label="${esc(`${T.remove}：${nameOf(s)}`)}">${icon('trash')}</button></div>` : ''}
      </div>`);
    });
    chips.push(`<button type="button" class="add-tool-btn" data-add data-help="addTool" aria-label="${esc(T.addTool)}">${icon('plus')}${all ? `<span>${esc(T.addTool)}</span>` : ''}</button>`);
    if (!all && v.mode) chips.unshift(`<button type="button" class="fx-btn chain-all" data-all aria-label="${esc(T.allFx)}">${icon('back')}<span>${esc(T.allFx)}</span></button>`);
    if (all && v.send) chips.push(sendCard(v.send));
    strip.innerHTML = chips.join('');
    root.classList.toggle('overview', all);
    strip.scrollLeft = left;
    // 換了一款就把它捲進畫面。
    const act = strip.querySelector('.active');
    if (act && was !== v.open && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = act.offsetLeft - strip.offsetLeft - (strip.clientWidth - act.offsetWidth) / 2;
    if (v.focus) strip.querySelector(`[data-tool="${v.focus}"]`)?.focus();
    if (back) strip.querySelector(back)?.focus({preventScroll: true});
    if (all) { canvas = null; wrap.innerHTML = ''; } else renderPanel();
  }

  // 旋鈕：看得到的是圓盤，底下是一般的滑桿，鍵盤和讀屏照用。上下拖，Shift 微調，點兩下恢復預設。
  const face = (u, attrs, name, value, off, extra = '') => `<div class="dial-box"><span class="dial-name">${name}</span><div class="dial${off ? ' rides' : ''}" style="--u:${(u / 1000).toFixed(4)}"${extra}><input type="range" min="0" max="1000" step="1" value="${u}" ${attrs} aria-label="${name}" aria-valuetext="${value}"${off ? ' disabled' : ''}><i></i></div>${off ? off : `<output>${value}</output>`}</div>`;
  const byAuto = (key, pid, name) => `<button type="button" class="fx-auto" data-auto-param="${key}/${pid}" data-help="fxAuto" aria-label="${esc(`${T.autoBtn}：`)}${name}">${esc(T.autoBtn)}</button>`;
  const short = n => /[一-鿿]/.test(n) ? n.replace(/ [\x20-\x7e]+$/, '') : n; // 卡片窄，中文介面只寫中文
  function dial(s, pid) {
    const p = paramOf(s.id, pid), key = keyOf(s), v = s.values[pid], band = s.id === 'eq' && pid !== 'output' ? pid.at(-1) : '';
    const name = esc(band ? formatValue(paramOf('eq', 'freq' + band), s.values['freq' + band]) : short(label(s.id, pid)));
    return face(Math.round(toPos(p, v)), `data-dial="${key}/${pid}"`, name, esc(formatValue(p, v)), s.auto?.[pid] ? byAuto(key, pid, name) : '', ' data-help="fxDial"');
  }
  const sendText = v => v <= MIX.send.min ? T.sendOff : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
  const sendCard = x => `<div class="send-card" role="listitem"><b>${esc(T.send)}</b>${face(Math.round(1000 * height(MIX.send, x.value)), 'data-dial="send"', esc(T.sendAmount), esc(sendText(x.value)), x.auto ? byAuto('mix', 'send', esc(T.sendAmount)) : '', ' data-help="send"')}<button type="button" class="fx-btn" data-reverb>${esc(T.reverbBtn)}</button></div>`;

  const paramOf = (tool, pid) => defs[tool].params.find(p => p.id === pid);
  // 一列一個參數：名稱、滑桿、可以直接打字的數字。
  function control(s, pid, vertical = false) {
    const p = paramOf(s.id, pid), v = s.values[pid], name = esc(label(s.id, pid));
    if (p.type === 'toggle') return `<div class="fx-row"><span class="fx-name">${name}</span><button type="button" class="ts-sw" data-ptoggle="${pid}" role="switch" aria-checked="${!!v}" aria-label="${name}">${v ? T.on : T.off}</button></div>`;
    if (p.type === 'select') {
      const list = p.id === 'root' ? text.roots : p.id === 'scale' ? text.scales : text.eqTypes;
      return `<label class="fx-row"><span class="fx-name">${name}</span><select class="param-select" data-pselect="${pid}">${list.map((x, i) => i < p.min || i > p.max ? '' : `<option value="${i}"${i === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`;
    }
    if (s.auto?.[pid]) return `<div class="${vertical ? 'fx-fader' : 'fx-row'}"><span class="fx-name">${name}</span>${vertical ? '' : '<span></span>'}${byAuto(keyOf(s), pid, name)}</div>`;
    const idle = s.id === 'eq' && /^gain/.test(pid) && NO_GAIN.has(s.values['type' + view.band]);
    return `<div class="${vertical ? 'fx-fader' : 'fx-row'}"><span class="fx-name">${name}</span><input type="range" class="ss-range" data-prange="${pid}" data-help="fxSlider" min="0" max="1000" step="1" value="${toPos(p, v)}" aria-label="${name}" aria-valuetext="${esc(formatValue(p, v))}"${vertical ? ' aria-orientation="vertical"' : ''}${idle ? ' disabled' : ''}><input type="text" class="fx-num" data-pnum="${pid}" data-help="fxNum" value="${esc(idle ? '—' : formatValue(p, v))}" aria-label="${name}" autocomplete="off" spellcheck="false" enterkeyhint="done"${idle ? ' disabled' : ''}></div>`;
  }
  const METER = {in: 'IN', gr: 'GR', out: 'OUT'};
  const meter = k => `<div class="fx-meter ${k}" data-fxm="${k}" role="img" aria-label="${METER[k]}"><i><b></b></i><span>${METER[k]}</span><em>—</em></div>`;

  function renderPanel() {
    const v = view, s = slotOf(v.open) ?? v.chain[0], keep = document.activeElement?.closest?.('.tool-card') && [document.activeElement.dataset.prange, document.activeElement.dataset.pnum, document.activeElement.dataset.band];
    canvas = null; peaks = {};
    if (!s) { wrap.innerHTML = `<p class="tc-none">${esc(T.noToolYet)}</p>`; return; }
    const key = keyOf(s), name = esc(nameOf(s)), L = PANELS[s.id], isEq = !!L.bands, b = v.band, m = L.meters ?? [];
    const groups = isEq ? [['type' + b, 'freq' + b, 'gain' + b, 'q' + b], ['range' + b, 'threshold' + b]] : L.groups;
    const status = v.busy && !v.live ? `<span class="viz-busy${v.preview ? ' preview' : ''}">${esc(v.busyText ?? fill(T.busy, Math.round((v.progress ?? 0) * 100)))}</span>` : !s.on || v.bypassAll ? `<span class="viz-busy off">${esc(T.offTool)}</span>` : '';
    const mon = v.monitor?.id === key, listen = isEq ? 'solo' : L.listen;
    wrap.innerHTML = `<div class="tool-card" data-tool="${key}">
      <div class="tc-bar"><div class="tc-head"><button type="button" class="ts-power" data-power role="switch" aria-checked="${s.on}" aria-label="${name}">${icon('power')}</button><b class="tc-nick">${name}<small>${esc(text.tools[s.id].nick)}</small></b></div>
        ${isEq ? `<div class="band-chips" role="group" data-help="band">${[1, 2, 3, 4, 5, 6, 7, 8].map(i => `<button type="button" class="band-chip${s.values['on' + i] ? ' lit' : ''}" data-band="${i}" aria-pressed="${i === b}">${i}</button>`).join('')}</div><button type="button" class="ts-sw" data-ptoggle="on${b}" role="switch" aria-checked="${!!s.values['on' + b]}" aria-label="${esc(fill(T.band, b))}">${s.values['on' + b] ? T.on : T.off}</button>` : ''}
        ${listen ? `<button type="button" class="fx-btn" data-listen data-help="fxListen" aria-pressed="${mon}">${esc(isEq ? T.soloBand : T.listenOnly)}</button>` : ''}
        <span class="tc-gap"></span><span class="fx-live" data-help="fxLive"${v.live ? '' : ' hidden'}>LIVE</span>
        <button type="button" class="fx-btn" data-input data-help="fxInput">${esc(v.input ?? '')}</button>
        <button type="button" class="fx-btn ab" data-ab data-help="fxAb" aria-label="A/B">${v.ab?.side === 'B' ? 'A<b>B</b>' : '<b>A</b>B'}</button>
        <button type="button" class="ic-btn" data-reset data-help="reset" aria-label="${esc(T.reset)}">${icon('reset')}</button>
        <button type="button" class="ic-btn danger" data-remove data-help="removeTool" aria-label="${esc(T.remove)}">${icon('trash')}</button></div>
      <div class="tc-body">
        <div class="eq-viz-box"><canvas class="tool-graph" tabindex="0" data-help="${isEq ? 'graphEq' : 'graph'}" aria-label="${name}"></canvas><span class="eq-viz-tag"></span>${status}</div>
        ${L.left ? `<div class="fx-col">${m.includes('in') ? meter('in') : ''}${control(s, L.left, true)}</div>` : m.includes('in') ? `<div class="fx-col">${meter('in')}</div>` : ''}
        <div class="tc-controls scroller">${groups.map(g => `<div class="fx-group">${g.map(pid => control(s, pid)).join('')}</div>`).join('')}
          ${L.keys ? `<div class="fx-keys" role="group" aria-label="${esc(label(s.id, 'key0'))}" data-help="fxKeys">${NOTE.map((n, i) => `<button type="button" class="fx-key${n[1] ? ' black' : ''}" data-ptoggle="key${i}" aria-pressed="${!!s.values['key' + i]}">${n}</button>`).join('')}</div>` : ''}</div>
        ${m.includes('gr') || m.includes('out') || L.right ? `<div class="fx-col">${m.includes('gr') ? meter('gr') : ''}${m.includes('out') ? meter('out') : ''}${(L.right ?? []).map(pid => control(s, pid, true)).join('')}</div>` : ''}
      </div></div>`;
    wrap.querySelectorAll('input[type=range]').forEach(syncRange);
    canvas = wrap.querySelector('canvas');
    if (keep) wrap.querySelector(keep[0] ? `[data-prange="${keep[0]}"]` : keep[1] ? `[data-pnum="${keep[1]}"]` : keep[2] ? `[data-band="${keep[2]}"]` : '[data-reset]')?.focus();
    draw();
  }
  // 電平錶：上升馬上到，下降每秒約 20 dB；數字是最高值，點一下歸零。
  let peaks = {};
  function paintMeters(live) {
    const s = slotOf(view?.open) ?? view?.chain[0];
    if (!s) return;
    for (const el of wrap.querySelectorAll('[data-fxm]')) {
      const k = el.dataset.fxm, f = live?.series?.(keyOf(s), {in: 0, out: 1, gr: 2}[k]), v = live?.active || live?.playing ? f?.(live.frame) : null, p = peaks[k] ??= {now: k === 'gr' ? 0 : -60, top: null};
      if (v !== null && v !== undefined && Number.isFinite(v)) {
        const x = k === 'gr' ? Math.abs(v) : v;
        p.now = k === 'gr' ? Math.max(x, p.now - .7) : Math.max(x, p.now - .7);
        if (p.top === null || x > p.top) p.top = x;
      } else p.now = k === 'gr' ? Math.max(0, p.now - 1) : Math.max(-60, p.now - 1.5);
      el.style.setProperty('--v', k === 'gr' ? Math.min(1, p.now / 24) : Math.max(0, Math.min(1, (p.now + 60) / 60)));
      el.classList.toggle('hot', k !== 'gr' && p.top !== null && p.top >= -.05);
      const t = p.top === null ? '—' : k === 'gr' ? `-${p.top.toFixed(1)}` : p.top <= -60 ? '-inf' : p.top.toFixed(1), em = el.querySelector('em');
      if (em.textContent !== t) em.textContent = t;
    }
  }

  function graphCtx(live) {
    const s = slotOf(view.open) ?? view.chain[0], def = defs[s.id];
    return {values: s.values, band: view.band, curve: view.curve, rate: live?.rate ?? 48000, frame: live?.frame ?? 0, on: s.on && !view.bypassAll, scope: live?.scope?.tool === keyOf(s) && live.active ? live.scope : null,
      series: k => live?.series?.(keyOf(s), k) ?? null, text: {...T, band: i => fill(T.band, i)},
      fmtParam: id => formatValue(def.params.find(p => p.id === id), s.values[id])};
  }
  function size() {
    if (!canvas) return null;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return null;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return {g, w, h};
  }
  function draw(live = lastLive) {
    lastLive = live;
    const s = slotOf(view?.open) ?? view?.chain[0], gr = s && graphs[s.id], z = size();
    if (!gr || !z) return;
    const ctx = graphCtx(live);
    gr.draw(z.g, z.w, z.h, ctx);
    const tag = wrap.querySelector('.eq-viz-tag');
    if (tag) tag.textContent = gr.tag(ctx);
    paintMeters(live);
  }

  // 連續拖拉只算一步復原。
  const handleAt = e => {
    const s = slotOf(view.open) ?? view.chain[0], gr = graphs[s.id], r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const hs = gr.handles(r.width, r.height, graphCtx(lastLive));
    let best = null, d = e.pointerType === 'touch' ? 30 : 16; // 手指比較粗
    for (const h of hs) { const k = Math.hypot(h.x - x, h.y - y); if (k < d) { d = k; best = h; } }
    return {best, x, y, s, hs};
  };
  wrap.addEventListener('pointerdown', e => {
    if (e.target !== canvas) return;
    const {best, s} = handleAt(e);
    if (!best) return;
    if (best.band && best.band !== view.band) onAction({type: 'band', band: best.band});
    canvas.focus({preventScroll: true});
    drag = {tool: s.id, slot: keyOf(s), handle: best, key: `graph:${keyOf(s)}:${Date.now()}`, index: (handleAt(e).hs).indexOf(best)};
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  wrap.addEventListener('pointermove', e => {
    if (!canvas || e.target !== canvas) return;
    if (!drag) { canvas.style.cursor = handleAt(e).best ? 'grab' : ''; return; }
    const r = canvas.getBoundingClientRect(), hs = graphs[drag.tool].handles(r.width, r.height, graphCtx(lastLive));
    const h = hs[drag.index] ?? drag.handle;
    const values = h.drag(e.clientX - r.left, e.clientY - r.top);
    onAction({type: 'params', id: drag.slot, values, merge: drag.key});
  });
  const endDrag = () => { if (drag) { drag = null; onAction({type: 'commit'}); } };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);

  const now = () => slotOf(view.open) ?? view.chain[0];
  let touch = false;
  wrap.addEventListener('pointerdown', e => { touch = e.pointerType === 'touch'; }, true);
  // 在圖上點兩下：空白處啟用一段，節點上停用那段。
  wrap.addEventListener('dblclick', e => {
    const s = now(), range = e.target.closest('[data-prange]') ?? (!e.target.closest('input,button,select') && e.target.closest('.fx-row,.fx-fader')?.querySelector('[data-prange]:not(:disabled)'));
    if (range) { const p = paramOf(s.id, range.dataset.prange); return apply(s, p, view.defaults?.(s.id)[p.id] ?? p.def, true); }
    if (e.target !== canvas || s.id !== 'eq') return;
    const {best, x, y} = handleAt(e);
    if (best && touch) return; // 手指常會連點，停用請按「開」
    if (best && s.values['on' + best.band]) return onAction({type: 'params', id: keyOf(s), values: {['on' + best.band]: 0}});
    const free = [2, 3, 4, 5, 6, 7, 8, 1].find(i => !s.values['on' + i]);
    if (!free) return;
    const r = canvas.getBoundingClientRect(), a = graphs.eq.axes(r.width, r.height);
    onAction({type: 'band', band: free});
    onAction({type: 'params', id: keyOf(s), values: {['on' + free]: 1, ['type' + free]: 0, ['q' + free]: 1, ['freq' + free]: Math.round(a.xf(x) * 10) / 10, ['gain' + free]: Math.max(-24, Math.min(24, Math.round(a.yd(y) * 10) / 10))}});
  });
  function apply(s, p, v, done, merge) {
    const n = wrap.querySelector(`[data-pnum="${p.id}"]`), r = wrap.querySelector(`[data-prange="${p.id}"]`);
    if (r) { r.value = toPos(p, v); r.setAttribute('aria-valuetext', formatValue(p, v)); syncRange(r); }
    if (n && n !== document.activeElement) n.value = formatValue(p, v);
    onAction({type: 'params', id: keyOf(s), values: {[p.id]: v}, merge: merge ?? `slider:${keyOf(s)}:${p.id}`});
    if (done) onAction({type: 'commit'});
  }
  wrap.addEventListener('click', e => {
    const s = now(), hit = e.target.closest('[data-fxm]');
    if (hit) { peaks[hit.dataset.fxm].top = null; return; }
    const b = e.target.closest('button');
    if (!s || !b) return;
    if (b.matches('[data-power]')) onAction({type: 'toggle', id: keyOf(s)});
    else if (b.dataset.autoParam) onAction({type: 'auto', key: b.dataset.autoParam});
    else if (b.matches('[data-reset]')) onAction({type: 'reset', id: keyOf(s)});
    else if (b.matches('[data-remove]')) onAction({type: 'remove', id: keyOf(s)});
    else if (b.matches('[data-listen]')) onAction({type: 'listen', id: keyOf(s)});
    else if (b.matches('[data-input]')) onAction({type: 'input'});
    else if (b.matches('[data-ab]')) onAction({type: 'ab', id: keyOf(s)});
    else if (b.dataset.band) onAction({type: 'band', band: Number(b.dataset.band)});
    else if (b.dataset.ptoggle) onAction({type: 'params', id: keyOf(s), values: {[b.dataset.ptoggle]: s.values[b.dataset.ptoggle] ? 0 : 1}});
  });
  wrap.addEventListener('input', e => {
    const r = e.target.closest('[data-prange]');
    if (!r) return;
    const s = now(), p = paramOf(s.id, r.dataset.prange);
    apply(s, p, fromPos(p, Number(r.value)));
  });
  wrap.addEventListener('change', e => {
    const sel = e.target.closest('[data-pselect]'), n = e.target.closest('[data-pnum]');
    if (sel) onAction({type: 'params', id: keyOf(now()), values: {[sel.dataset.pselect]: Number(sel.value)}});
    else if (n) { const s = now(), p = paramOf(s.id, n.dataset.pnum), v = parseValue(p, n.value); if (v !== null) apply(s, p, v, true); n.value = formatValue(p, v ?? s.values[p.id]); }
    else if (e.target.closest('[data-prange]')) onAction({type: 'commit'});
  });
  // Shift 拖曳是微調：從按下的地方算，只動十分之一。
  let fine = null, wheelEnd = 0;
  wrap.addEventListener('pointerdown', e => {
    // 手機的滑桿不直接接手指（mobile.css），改成橫著拖多少就變多少：捲頁時碰到不會改到數值。
    const loose = !e.target.closest('input,button,select,canvas') && e.target.closest('.fx-row,.fx-fader')?.querySelector('[data-prange]');
    if (loose && !loose.disabled && getComputedStyle(loose).pointerEvents === 'none') {
      const p = paramOf(now().id, loose.dataset.prange);
      fine = {r: loose, p, at: e.clientX, from: toPos(p, now().values[p.id]), size: loose.getBoundingClientRect().width, span: 1000, wait: true, merge: `drag:${p.id}:${e.timeStamp}`, pointer: e.pointerId};
      return;
    }
    const r = e.target.closest('[data-prange]');
    if (!r || !e.shiftKey || r.disabled) return;
    e.preventDefault(); r.focus(); r.setPointerCapture(e.pointerId);
    const box = r.getBoundingClientRect(), tall = r.getAttribute('aria-orientation') === 'vertical';
    fine = {r, p: paramOf(now().id, r.dataset.prange), at: tall ? e.clientY : e.clientX, tall, from: toPos(paramOf(now().id, r.dataset.prange), now().values[r.dataset.prange]), size: tall ? -box.height : box.width, merge: `fine:${r.dataset.prange}:${e.timeStamp}`};
  });
  wrap.addEventListener('pointermove', e => {
    if (!fine) return;
    if (fine.wait) { if (Math.abs(e.clientX - fine.at) < 6) return; fine.wait = false; fine.at = e.clientX; wrap.setPointerCapture(fine.pointer); }
    apply(now(), fine.p, fromPos(fine.p, fine.from + ((fine.tall ? e.clientY : e.clientX) - fine.at) / fine.size * (fine.span ?? 100)), false, fine.merge);
  });
  for (const t of ['pointerup', 'pointercancel']) wrap.addEventListener(t, () => { if (fine) { const moved = !fine.wait; fine = null; if (moved) onAction({type: 'commit'}); } });
  // 滾輪只在點過的控制項上有效，捲面板時才不會誤改。圖上滾輪調選取那段的 Q。
  wrap.addEventListener('wheel', e => {
    const el = document.activeElement, s = now();
    if (!s || !el || !(e.target === el || e.target === canvas && el === canvas) || !e.deltaY) return;
    const pid = el.dataset.prange ?? el.dataset.pnum ?? (el === canvas && s.id === 'eq' ? 'q' + view.band : null);
    if (!pid) return;
    e.preventDefault();
    const p = paramOf(s.id, pid);
    if (el.dataset.pnum) el.blur();
    apply(s, p, fromPos(p, toPos(p, s.values[pid]) - Math.sign(e.deltaY) * (e.shiftKey ? 2 : 12)), false, `wheel:${pid}`);
    clearTimeout(wheelEnd); wheelEnd = setTimeout(() => onAction({type: 'commit'}), 600);
  }, {passive: false});
  wrap.addEventListener('keydown', e => {
    const n = e.target.closest('[data-pnum]');
    if (!n) return;
    const s = now(), p = paramOf(s.id, n.dataset.pnum);
    if (e.key === 'Enter') { e.preventDefault(); n.blur(); }
    else if (e.key === 'Escape') { e.stopPropagation(); n.value = formatValue(p, s.values[p.id]); n.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const v = fromPos(p, toPos(p, parseValue(p, n.value) ?? s.values[p.id]) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 10));
      apply(s, p, v); n.value = formatValue(p, v); n.select();
    }
  });
  wrap.addEventListener('focusin', e => { if (e.target.matches('[data-pnum]')) e.target.select(); });

  // 點一下打開、小標切換開關、拖拉或 Alt＋左右鍵換順序。
  strip.addEventListener('click', e => {
    if (sticker?.moved) return;
    if (e.target.closest('[data-add]')) return onAction({type: 'add'});
    const b = e.target.closest('button');
    if (b?.matches('[data-all]')) return onAction({type: 'overview'});
    if (b?.matches('[data-reverb]')) return onAction({type: 'reverb'});
    if (b?.dataset.drop) return onAction({type: 'remove', id: b.dataset.drop});
    if (b?.dataset.tune) return onAction({type: 'open', id: b.dataset.tune});
    if (b?.dataset.autoParam) return onAction({type: 'auto', key: b.dataset.autoParam.replace('mix/', '')});
    const sw = e.target.closest('[data-toggle]');
    if (sw) return onAction({type: 'toggle', id: sw.dataset.toggle});
    const st = e.target.closest('.tool-sticker');
    if (st && (!st.matches('.fx-card') || e.target.closest('.fc-head'))) onAction({type: 'open', id: st.dataset.tool});
  });
  // ===== 旋鈕 =====
  let spin = null, spun = 0, hit = null;
  function turnTo(i, u, merge, done = false) {
    const k = i.dataset.dial, v = Math.max(0, Math.min(1000, u));
    if (k === 'send') { const x = v <= 2 ? MIX.send.min : Math.round(level(MIX.send, v / 1000) * 10) / 10; setFace(i, v, sendText(x)); onAction({type: 'send', value: x, merge}); }
    else { const [key, pid] = k.split('/'), s = slotOf(key), p = s && paramOf(s.id, pid); if (!p) return; const x = fromPos(p, v); setFace(i, v, formatValue(p, x)); onAction({type: 'params', id: key, values: {[pid]: x}, merge}); }
    if (done) onAction({type: 'commit'});
  }
  function setFace(i, u, value) { i.value = u; i.setAttribute('aria-valuetext', value); i.parentElement.style.setProperty('--u', (u / 1000).toFixed(4)); const o = i.closest('.dial-box').querySelector('output'); if (o) o.textContent = value; }
  strip.addEventListener('pointerdown', e => {
    const d = e.target.closest('.dial'), i = d?.querySelector('input');
    if (!i || i.disabled || e.button) return;
    e.preventDefault(); i.focus({preventScroll: true});
    // 按住時游標歸這一排管，瀏覽器的 dblclick 對不到旋鈕，自己算
    const now = performance.now(), twice = hit?.k === i.dataset.dial && now - hit.at < 400;
    hit = twice ? null : {k: i.dataset.dial, at: now};
    if (twice) return dialBack(i);
    spin = {i, y: e.clientY, u: Number(i.value), pointer: e.pointerId, merge: `dial:${i.dataset.dial}:${++spun}`, moved: false};
    strip.setPointerCapture(e.pointerId);
  });
  strip.addEventListener('pointermove', e => {
    if (!spin || e.pointerId !== spin.pointer) return;
    const d = spin.y - e.clientY; if (!spin.moved && Math.abs(d) < 2) return;
    spin.moved = true; hit = null; spin.y = e.clientY; spin.u = Math.max(0, Math.min(1000, spin.u + d * (e.shiftKey ? .6 : 6)));
    turnTo(spin.i, spin.u, spin.merge);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) strip.addEventListener(ev, () => { if (!spin) return; const m = spin.moved; spin = null; if (m) onAction({type: 'commit'}); });
  function dialBack(i) {
    const k = i.dataset.dial;
    if (k === 'send') return turnTo(i, 0, null, true);
    const [key, pid] = k.split('/'), s = slotOf(key), p = paramOf(s.id, pid); turnTo(i, toPos(p, view.defaults?.(s.id)[pid] ?? p.def), null, true);
  }
  strip.addEventListener('input', e => { if (e.target.dataset.dial) turnTo(e.target, Number(e.target.value), `dial:${e.target.dataset.dial}`); });
  strip.addEventListener('change', e => { if (e.target.dataset.dial) onAction({type: 'commit'}); });
  strip.addEventListener('wheel', e => {
    const i = e.target.closest('.dial')?.querySelector('input');
    if (!i || i !== document.activeElement || !e.deltaY) return;
    e.preventDefault(); turnTo(i, Number(i.value) - Math.sign(e.deltaY) * (e.shiftKey ? 2 : 15), `dial-wheel:${i.dataset.dial}`);
  }, {passive: false});
  strip.addEventListener('keydown', e => {
    const st = e.target.closest('.tool-sticker');
    if (e.target.matches('input')) { if (/^(Arrow|Page|Home|End)/.test(e.key)) e.stopPropagation(); return; }
    if (!st) return;
    const i = Number(st.dataset.index);
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const to = i + (e.key === 'ArrowLeft' ? -1 : 1);
      if (to < 0 || to >= view.chain.length) return;
      e.preventDefault();
      onAction({type: 'move', from: i, to, focus: st.dataset.tool});
      say.textContent = fill(T.moved, nameOf(slotOf(st.dataset.tool)), to + 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (e.target.closest('button')) return;
      e.preventDefault(); onAction({type: 'open', id: st.dataset.tool});
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      strip.querySelector(`[data-index="${i + (e.key === 'ArrowLeft' ? -1 : 1)}"]`)?.focus();
    }
  });
  strip.addEventListener('pointerdown', e => {
    const st = e.target.closest('.tool-sticker');
    if (!st || e.target.closest('button,.dial') || e.button !== 0) return;
    sticker = {el: st, from: Number(st.dataset.index), x0: e.clientX, moved: false, pointer: e.pointerId};
  });
  strip.addEventListener('pointermove', e => {
    if (!sticker || e.pointerId !== sticker.pointer) return;
    const dx = e.clientX - sticker.x0;
    if (!sticker.moved && Math.abs(dx) < 6) return;
    if (!sticker.moved) { sticker.moved = true; sticker.el.setPointerCapture(e.pointerId); sticker.el.classList.add('dragging'); }
    sticker.el.style.transform = `translateX(${dx}px) `;
    const others = [...strip.querySelectorAll('.tool-sticker')];
    let to = 0;
    for (const o of others) { if (o === sticker.el) continue; const r = o.getBoundingClientRect(); if (e.clientX > r.left + r.width / 2) ++to; }
    sticker.to = to;
    others.forEach(o => o.classList.toggle('drop-before', o !== sticker.el && Number(o.dataset.index) === (to >= sticker.from ? to + 1 : to)));
  });
  const endSticker = () => {
    if (!sticker) return;
    const s = sticker;
    s.el.classList.remove('dragging'); s.el.style.transform = '';
    strip.querySelectorAll('.drop-before').forEach(o => o.classList.remove('drop-before'));
    if (s.moved && s.to !== undefined && s.to !== s.from) onAction({type: 'move', from: s.from, to: s.to, focus: s.el.dataset.tool});
    setTimeout(() => { sticker = null; });
  };
  strip.addEventListener('pointerup', endSticker);
  strip.addEventListener('pointercancel', endSticker);

  // 拖拉中用：不重建 DOM，不然會打斷拖拉。
  function update(v) {
    view = v;
    if (v.mode === 'all') return; // 正在轉的那顆自己會動
    const s = slotOf(v.open) ?? v.chain[0];
    if (!s) return;
    for (const r of wrap.querySelectorAll('[data-prange]')) {
      const p = paramOf(s.id, r.dataset.prange), n = wrap.querySelector(`[data-pnum="${p.id}"]`);
      if (r !== document.activeElement) { r.value = toPos(p, s.values[p.id]); syncRange(r); }
      if (n && n !== document.activeElement && !n.disabled) n.value = formatValue(p, s.values[p.id]);
    }
    if (s.id === 'eq') wrap.querySelectorAll('[data-band]').forEach(b => b.classList.toggle('lit', !!s.values['on' + b.dataset.band]));
    draw();
  }
  // 就地更新重剪進度。
  // preview：換顏色，提醒聽到的不是最終版。
  function status({busy, progress, text, preview}) {
    if (view?.live) busy = false; // 聽到的已經是新的
    const box = wrap.querySelector('.eq-viz-box');
    if (!box) return;
    let el = box.querySelector('.viz-busy:not(.off)');
    if (!busy) { el?.remove(); return; }
    if (!el) { el = document.createElement('span'); el.className = 'viz-busy'; box.append(el); }
    el.classList.toggle('preview', !!preview);
    el.textContent = text ?? fill(T.busy, Math.round((progress ?? 0) * 100));
  }

  function live(on) { if (view) view.live = on; const el = wrap.querySelector('.fx-live'); if (el) el.hidden = !on; if (on) wrap.querySelector('.viz-busy:not(.off)')?.remove(); }
  return {render, update, status, live, tick: draw, get view() { return view; }};
}
