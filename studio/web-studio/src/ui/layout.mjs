// SPDX-License-Identifier: AGPL-3.0-only
// 版面大小：標頭寬、調聲台高、每軌高。只改既有元素的尺寸，不重畫，拖到一半才不會斷。
// 記的是想要的大小，套用時才依視窗夾值；是這台裝置的偏好，不進專案。
const LANE = [32, 240], HEAD_MIN = 150, RACK_MIN = 150, RACK_FIT = 120, LANES_KEEP = 100, TWO_ROWS = 64, EMPTY_MIN = 56;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));
const good = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
// 舊的或壞掉的紀錄就當沒有。
export function readSizes(raw) {
  const out = {rows: {}};
  for (const k of ['head', 'rack', 'lane']) if (good(raw?.[k])) out[k] = raw[k];
  for (const [id, v] of Object.entries(raw?.rows ?? {})) if (good(v)) out.rows[id] = v;
  if (raw?.told) out.told = true;
  return out;
}
// 滾輪換成倍率：依滑動量連續變化，單次有上限。水平為主的滑動不算，回傳 0。
export function wheelStep({deltaX = 0, deltaY = 0, deltaMode = 0, ctrlKey = false, wheelDeltaY = 0}, alone = true) {
  if (!deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return 0;
  const px = deltaY * [1, 16, 400][deltaMode];
  // 觸控板捏合會送出 Ctrl 加很小的量
  const pinch = ctrlKey && Math.abs(px) < 40, step = clamp(-px * (pinch ? .01 : .0015), -.2, .2);
  // 一格一格的滑鼠滾輪：有些系統給的量很小，至少動一成
  // 一格是 120，Chromium 會再除以螢幕縮放比；捏合也報 120，要排除。
  // 觸控板是連續的一串，偶爾剛好湊到 120，所以只認單獨來的
  const tick = alone && !pinch && [1, globalThis.devicePixelRatio ?? 1].some(k => { const n = wheelDeltaY * k / 120; return Math.round(n) && Math.abs(n - Math.round(n)) < .015; });
  return tick ? Math.sign(step) * Math.max(.1, Math.abs(step)) : step;
}

export function createLayout({heads, wrap, rack, tracks, isEmpty, fitRack, name, text, busy, moved, save, onFirst, extra = () => 0}) {
  let want = {rows: {}}, drag = null, anchor = null, raf = 0, sum = 0, saveTimer = 0;
  const root = document.documentElement, byTrack = (sel, id) => document.querySelector(`${sel}[data-track="${CSS.escape(id)}"]`);
  const preset = () => parseFloat(getComputedStyle(root).getPropertyValue('--lane')) || 72;
  const base = () => want.lane ?? preset(), ratio = id => want.rows[id] ?? 1;
  const height = id => Math.round(clamp(base() * ratio(id), isEmpty() ? EMPTY_MIN : LANE[0], LANE[1]));
  const headMax = () => Math.min(420, innerWidth * .45), rackRoom = () => Math.max(37, wrap.offsetHeight + rack.offsetHeight - LANES_KEEP), rackMin = () => Math.min(RACK_MIN, rackRoom());
  // 先拍下現在的：等存的時候可能又拖到一半，而那次會被取消
  const keep = () => { const now = structuredClone(want); clearTimeout(saveTimer); saveTimer = setTimeout(() => save(now), 300); };
  const grips = {head: document.getElementById('gripHead'), rack: document.getElementById('gripRack')};
  const label = (el, what, now, lo, hi) => { el.setAttribute('aria-label', what); el.setAttribute('aria-valuenow', Math.round(now)); el.setAttribute('aria-valuemin', Math.round(lo)); el.setAttribute('aria-valuemax', Math.round(Math.max(lo, hi))); };

  function applyRows() {
    // 右邊的水平捲軸會吃掉高度，左邊要補一樣多，捲到底才對得齊
    heads.style.paddingBottom = `${wrap.offsetHeight - wrap.clientHeight}px`;
    for (const t of tracks()) {
      const row = byTrack('.th-row', t.id), lane = byTrack('.lane', t.id), h = height(t.id);
      if (row) {
        const at = row.contains(document.activeElement) ? document.activeElement : null, grip = row.querySelector('.grip');
        row.style.height = `${h}px`; row.classList.toggle('short', h < TWO_ROWS);
        label(grip, text().sizeRow.replace('{a}', name(t)), h, isEmpty() ? EMPTY_MIN : LANE[0], LANE[1]);
        if (at && !at.offsetParent) grip.focus({preventScroll: true}); // 收起來的控制項不能留著焦點
      }
      if (lane) lane.style.height = `${h}px`;
    }
  }
  const tight = () => rackRoom() < RACK_FIT;
  function applyPanes() {
    fitRack();
    if (want.head) root.style.setProperty('--head', `${Math.round(clamp(want.head, HEAD_MIN, headMax()))}px`); else root.style.removeProperty('--head');
    root.style.setProperty('--rack-max', `${rackRoom()}px`); // 預設高度也要讓出時間軸
    if (want.rack) root.style.setProperty('--rack', `${Math.round(clamp(want.rack, rackMin(), rackRoom()))}px`); else root.style.removeProperty('--rack');
    label(grips.head, text().sizeHead, heads.offsetWidth, HEAD_MIN, headMax());
    if (!rack.classList.contains('closed')) label(grips.rack, text().sizeRack, rack.offsetHeight, rackMin(), rackRoom());
  }
  const apply = () => { applyPanes(); applyRows(); };

  // 縮放前後，讓同一軌的同一處留在同樣高度。內容沒超出畫面時由上往下長。
  function hold(y = wrap.clientHeight / 2) {
    let top = -wrap.scrollTop;
    for (const t of tracks()) { const h = height(t.id), more = extra(t.id); if (y < top + h) return {id: t.id, part: (y - top) / h, y}; if (y < top + h + more) return {id: t.id, part: 1, y, past: y - top - h}; top += h + more; }
    return null;
  }
  function settle(a) {
    if (!a) return;
    let top = 0;
    for (const t of tracks()) { if (t.id === a.id) break; top += height(t.id) + extra(t.id); }
    wrap.scrollTop = heads.scrollTop = top + a.part * height(a.id) + (a.past ?? 0) - a.y;
  }
  function zoom(step, y) {
    if (busy() || drag) return false;
    // 中間捲動過就重新對準
    if (!anchor || anchor.y0 !== y || anchor.top !== wrap.scrollTop || performance.now() - anchor.at > 200) anchor = {hold: hold(y), y0: y};
    anchor.at = performance.now();
    want.lane = clamp(base() * Math.exp(step), isEmpty() ? EMPTY_MIN : LANE[0], LANE[1]);
    applyRows(); settle(anchor.hold); anchor.top = wrap.scrollTop; moved(); keep(); return true;
  }

  // 從哪個分隔線來、現在多大、怎麼設定
  function part(grip) {
    if (grip === grips.head) return {axis: 'x', dir: 1, size: heads.offsetWidth, min: HEAD_MIN, max: headMax(), set: v => { want.head = v; }, clear: () => { delete want.head; }};
    if (grip === grips.rack) return {axis: 'y', dir: -1, size: rack.offsetHeight, min: rackMin(), max: rackRoom(), set: v => { want.rack = v; }, clear: () => { delete want.rack; }};
    const id = grip.closest('.th-row').dataset.track;
    return {axis: 'y', dir: 1, size: height(id), min: LANE[0], max: LANE[1], clear: () => { delete want.rows[id]; },
      set: (v, all) => { if (all) want.lane = clamp(v / ratio(id), ...LANE); else want.rows[id] = v / base(); }};
  }
  const refresh = () => { apply(); moved(); };
  const gripOf = e => e.target.closest?.('.grip');
  // 滑鼠不給焦點：不然接著按 Home 會變成縮到最小
  document.addEventListener('mousedown', e => { if (gripOf(e)) e.preventDefault(); });
  document.addEventListener('pointerdown', e => {
    const g = gripOf(e);
    if (!g || e.button !== 0 || drag || busy()) return;
    const p = part(g);
    drag = {p, pointer: e.pointerId, from: p.axis === 'x' ? e.clientX : e.clientY, was: structuredClone(want), axis: p.axis};
    document.body.classList.add('sizing', `sizing-${p.axis}`);
  });
  // 掛在 window：分隔線被重畫換掉也不會斷
  addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    if (e.pointerType === 'mouse' && !e.buttons) return end();
    const {p} = drag, d = (p.axis === 'x' ? e.clientX : e.clientY) - drag.from;
    if (!drag.moved && Math.abs(d) < 2) return;
    drag.moved = true;
    const was = structuredClone(drag.was); want = was;
    p.set(clamp(p.size + d * p.dir, p.min, p.max), e.ctrlKey || e.metaKey);
    cancelAnimationFrame(raf); raf = requestAnimationFrame(refresh);
  });
  // 放開時可能已經在別的地方上面，不要算成點了那裡
  function eatClick() {
    const eat = e => { e.stopPropagation(); e.preventDefault(); };
    addEventListener('click', eat, {capture: true, once: true}); setTimeout(() => removeEventListener('click', eat, true), 50);
  }
  function end(cancel = false, held = false) {
    if (!drag) return;
    const d = drag; drag = null;
    document.body.classList.remove('sizing', 'sizing-x', 'sizing-y');
    if (cancel) want = d.was;
    if (!d.moved) return;
    // 按 Esc 時滑鼠還沒放開，等放開再吃
    if (held) addEventListener('pointerup', eatClick, {once: true}); else if (!cancel) eatClick();
    cancelAnimationFrame(raf); refresh();
    if (!cancel) keep();
  }
  addEventListener('pointerup', e => { if (drag?.pointer === e.pointerId) end(); });
  addEventListener('pointercancel', e => { if (drag?.pointer === e.pointerId) end(true); });
  addEventListener('blur', () => end());
  addEventListener('keydown', e => { if (drag && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(true, true); } }, true);
  // Mac 的 Ctrl+按一下會叫出選單
  document.addEventListener('contextmenu', e => { if (drag || gripOf(e)) e.preventDefault(); });
  document.addEventListener('dblclick', e => { const g = gripOf(e); if (!g || busy()) return; part(g).clear(); refresh(); keep(); });
  document.addEventListener('keydown', e => {
    const g = gripOf(e);
    if (!g || e.ctrlKey || e.metaKey || e.altKey) return;
    const p = part(g), by = (p.axis === 'x' ? {ArrowLeft: -1, ArrowRight: 1} : {ArrowUp: -1, ArrowDown: 1})[e.key];
    if (by === undefined && !['Home', 'End', 'Enter'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if (busy() || drag) return;
    if (e.key === 'Enter') p.clear(); else p.set(clamp(e.key === 'Home' ? p.min : e.key === 'End' ? p.max : p.size + by * p.dir * (e.shiftKey ? 2 : 10), p.min, p.max));
    refresh(); keep();
  }, true);

  let away = 0, last = 0;
  addEventListener('wheel', e => { if (!heads.contains(e.target)) away = performance.now(); }, {passive: true, capture: true});
  heads.addEventListener('wheel', e => {
    if (e.altKey) { e.preventDefault(); wrap.scrollTop += (e.deltaY || e.deltaX) * [1, 16, 400][e.deltaMode]; return; }
    if (busy() || drag) { if (e.ctrlKey) e.preventDefault(); return; }
    const step = wheelStep(e, performance.now() - last > 80); last = performance.now();
    if (!step) { if (e.ctrlKey) e.preventDefault(); return; }
    e.preventDefault();
    // 在時間軸捲動的慣性滑進來時，不要變成縮放
    if (performance.now() - away < 150) { away = performance.now(); return; }
    const y = e.clientY - heads.getBoundingClientRect().top;
    if (!sum) requestAnimationFrame(() => { const s = sum; sum = 0; if (zoom(s, y) && !want.told) { want.told = true; keep(); onFirst(); } });
    sum += step;
  }, {passive: false});
  // 警示列出現、視窗改變、調聲台開關：重新夾值並補畫
  const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(refresh); };

  return {
    apply, applyRows, zoom, height, tight, short: id => height(id) < TWO_ROWS,
    load: raw => { want = readSizes(raw); apply(); new ResizeObserver(later).observe(wrap); addEventListener('resize', later); },
    // 換一首歌：各軌的比例不沿用
    forget: () => { if (!Object.keys(want.rows).length) return; want.rows = {}; keep(); },
    reset: () => { want = {rows: {}, told: want.told}; refresh(); keep(); }
  };
}
