// SPDX-License-Identifier: AGPL-3.0-only
// 自動化曲線：疊在音軌的片段上，桌機和手機共用。
// 點空白處加點、拖曳移動、點兩下或 Delete 刪除；方向鍵也能調。
// createAutoLane({root, project, text, change, settle, revert, locked, snap, total, keyOf, name, onEdit, onPick})
//   full()：點太多了；onPick(音軌)：選了這軌；onEdit(音軌, 參數)：曲線改了
//   root：手勢掛在這裡；total()：畫面寬度代表幾個樣本；keyOf(音軌)：這軌現在顯示哪個參數
import {autoOf, setAuto} from '../core/edit.mjs';
import {MAX_POINTS, height, level, rideable} from '../core/automation.mjs';
import {track} from '../core/project.mjs';
import {keyOf as slotKey} from '../core/tools.mjs';
import {formatValue} from './fx-layout.mjs';

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const RATE = 48000;
const clock = f => `${Math.floor(f / RATE / 60)}:${(f / RATE % 60).toFixed(1).padStart(4, '0')}`;
export function formatAuto(key, q, v) {
  if (key === 'pan') { const n = Math.round(v * 50); return n === 0 ? 'C' : n < 0 ? `L${-n}` : `R${n}`; }
  if (key === 'vol' || key === 'send') return v <= -60 ? '-inf' : `${v >= 0 ? '+' : ''}${v.toFixed(1)} dB`;
  return formatValue(q, v);
}
const round = (q, v) => { const s = q.type === 'log' ? v >= 1000 ? 10 : 1 : q.step; return Math.max(q.min, Math.min(q.max, Math.round(Math.round(v / s) * s * 1000) / 1000)); };

// 參數選單：音軌的三種，再來是每個效果器。等化只列開著的頻段和已經有自動化的。
// toolName(slot)、paramName(slot, 參數)
export function autoChoices(t, {text, toolName, paramName}) {
  return [{name: text.autoTrack, items: [['vol', text.autoVol], ['pan', text.autoPan], ['send', text.send]]},
    ...t.chain.map(s => ({name: toolName(s), items: rideable(s.id).filter(p => s.id !== 'eq' || !/\d$/.test(p.id) || s.values['on' + p.id.at(-1)] || s.auto?.[p.id]).map(p => [`${slotKey(s)}/${p.id}`, paramName(s.id, p.id)])}))]
    .filter(g => g.items.length).map(g => ({...g, items: g.items.map(([key, name]) => ({key, name, on: !!autoOf(t, key)?.points.length}))}));
}
export const autoOptions = (t, now, o) => autoChoices(t, o).map(g => `<optgroup label="${esc(g.name)}">${g.items.map(i => `<option value="${esc(i.key)}"${i.key === now ? ' selected' : ''}>${i.on ? '● ' : ''}${esc(i.name)}</option>`).join('')}</optgroup>`).join('');

export function createAutoLane(h) {
  const {root} = h;
  let picked = null, drag = null, turns = 0, tap = null, onPt = false, touch = false; // picked：{track, key, i} 選到的點
  const at = (t, key) => picked?.track === t.id && picked.key === key ? picked.i : -1;
  const show = (q, v) => (1 - height(q, v)) * 100;
  function html(t) {
    const key = h.keyOf(t), a = autoOf(t, key), all = h.total(), x = f => f / all * 100, pts = a.points, y = v => show(a.q, v).toFixed(3);
    const line = pts.length ? `M0 ${y(pts[0][1])}${pts.map(([f, v]) => `L${x(f).toFixed(4)} ${y(v)}`).join('')}L100 ${y(pts.at(-1)[1])}` : `M0 ${y(a.base)}L100 ${y(a.base)}`;
    return `<div class="auto${pts.length ? '' : ' none'}" data-auto="${t.id}" data-help="autoLane"><div class="auto-in"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${line}"/></svg>${pts.map(([f, v], i) => `<button type="button" class="auto-pt${at(t, key) === i ? ' on' : ''}" data-i="${i}" role="slider" aria-orientation="vertical" aria-label="${esc(`${h.name(t, key)} ${clock(f)}`)}" aria-valuemin="${a.q.min}" aria-valuemax="${a.q.max}" aria-valuenow="${v}" aria-valuetext="${esc(formatAuto(key, a.q, v))}" style="left:${x(f)}%;top:${y(v)}%"></button>`).join('')}${bubble(t, key, a, x)}</div></div>`;
  }
  const bubble = (t, key, a, x) => { const p = a.points[at(t, key)]; return p ? `<output class="auto-tip${show(a.q, p[1]) < 45 ? ' under' : ''}" style="left:${x(p[0])}%;top:${show(a.q, p[1])}%">${esc(formatAuto(key, a.q, p[1]))}</output>` : ''; };
  // 只換這一條，不動別的，拖到一半才不會斷。
  function repaint(id, focus = false) {
    const el = root.querySelector(`[data-auto="${id}"]`), t = track(h.project(), id);
    if (!el || !t) return;
    const had = focus || el.contains(document.activeElement), box = document.createElement('div');
    box.innerHTML = html(t); el.replaceWith(box.firstChild);
    if (had && picked?.track === id) root.querySelector(`[data-auto="${id}"] [data-i="${picked.i}"]`)?.focus({preventScroll: true});
  }
  const write = (id, key, points, merge) => { const ok = h.change('auto', p => setAuto(p, id, key, points), merge); if (ok) h.onEdit(id, key); return ok; };
  function add(id, f, v, merge) {
    const t = track(h.project(), id), key = h.keyOf(t), a = autoOf(t, key), pts = a.points.filter(x => x[0] !== f).concat([[f, round(a.q, v)]]).sort((x, y) => x[0] - y[0]);
    if (pts.length > MAX_POINTS) { h.full(); return false; }
    if (!write(id, key, pts, merge)) return false;
    picked = {track: id, key, i: pts.findIndex(x => x[0] === f)}; return true;
  }
  function move(f, v, merge) {
    const {track: id, key, i} = picked, t = track(h.project(), id), a = t && autoOf(t, key), pts = a?.points.map(x => [...x]);
    if (!pts?.[i]) return;
    // 不能越過前後的點
    pts[i] = [Math.round(Math.max((pts[i - 1]?.[0] ?? -1) + 1, Math.min((pts[i + 1]?.[0] ?? Infinity) - 1, f))), round(a.q, v)];
    write(id, key, pts, merge);
  }
  function remove() {
    if (!picked || h.locked()) return false;
    drop();
    const {track: id, key, i} = picked, t = track(h.project(), id), a = t && autoOf(t, key);
    if (!a?.points[i]) return false;
    const pts = a.points.filter((_, k) => k !== i);
    // 最後一點拿掉就留下那個值，音量才不會跳。
    h.change('auto', p => setAuto(p, id, key, pts, pts.length ? undefined : a.points[0][1]));
    picked = pts.length ? {track: id, key, i: Math.min(i, pts.length - 1)} : null;
    h.onEdit(id, key); repaint(id, true);
    return true;
  }
  function spot(e, el) {
    const r = el.querySelector('.auto-in').getBoundingClientRect(), t = track(h.project(), el.dataset.auto), a = autoOf(t, h.keyOf(t));
    return {t, a, r, f: Math.max(0, Math.round(h.snap((e.clientX - r.left) / r.width * h.total(), e))), v: level(a.q, 1 - (e.clientY - r.top) / r.height)};
  }
  const begin = (e, id, i) => { const a = autoOf(track(h.project(), id), picked.key), p = a.points[i]; drag = {id, x: e.clientX, y: e.clientY, f: p[0], h: height(a.q, p[1]), q: a.q, r: root.querySelector(`[data-auto="${id}"] .auto-in`).getBoundingClientRect(), pointer: e.pointerId}; root.setPointerCapture(e.pointerId); };
  root.addEventListener('pointerdown', e => {
    const el = e.target.closest?.('.auto');
    if (!el) return;
    e.stopPropagation();
    if (e.button || h.locked() || drag) return;
    const id = el.dataset.auto, pt = e.target.closest('.auto-pt'), key = h.keyOf(track(h.project(), id));
    h.onPick(id);
    // 點兩下刪除：第一下就重畫了，瀏覽器的 dblclick 對不到同一個點，自己算。
    onPt = !!pt; touch = e.pointerType === 'touch';
    const now = performance.now(), twice = pt && tap && tap.what === `${id}/${key}/${pt.dataset.i}` && now - tap.at < 400;
    tap = pt && !twice ? {what: `${id}/${key}/${pt.dataset.i}`, at: now} : null;
    if (twice) { e.preventDefault(); picked = {track: id, key, i: Number(pt.dataset.i)}; remove(); return; }
    if (pt) { picked = {track: id, key, i: Number(pt.dataset.i)}; begin(e, id, picked.i); drag.merge = `auto:${++turns}`; repaint(id, true); e.preventDefault(); return; }
    if (touch) return; // 手指可能是要捲動，放開才算
    e.preventDefault();
    const s = spot(e, el), merge = `auto:${++turns}`;
    if (!add(id, s.f, s.v, merge)) return;
    repaint(id, true); begin(e, id, picked.i); Object.assign(drag, {merge, moved: true, fresh: true});
  }, true);
  root.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    if (h.locked()) return end(true);
    drag.moved = true; tap = null;
    // 左右幾乎沒動就只改值，時間不會被順手拖歪。
    const f = Math.abs(dx) < 3 ? drag.f : h.snap(drag.f + dx / drag.r.width * h.total(), e);
    move(f, level(drag.q, drag.h - dy / drag.r.height * (e.shiftKey ? .15 : 1)), drag.merge); repaint(drag.id);
  });
  // 復原或刪除之後，手上的編號可能已經是別的點，不能再拖。
  function drop() { if (drag) { drag = null; h.settle(); } }
  function end(cancel = false) {
    if (!drag) return;
    const d = drag; drag = null;
    if (cancel && d.moved) { h.revert(d.merge); picked = null; h.onEdit(d.id); } else h.settle();
    repaint(d.id); h.onEdit(d.id);
  }
  root.addEventListener('pointerup', e => { if (drag?.pointer === e.pointerId) end(); });
  for (const ev of ['pointercancel', 'lostpointercapture']) root.addEventListener(ev, e => { if (drag?.pointer === e.pointerId) end(ev === 'pointercancel'); });
  root.addEventListener('click', e => {
    const el = e.target.closest?.('.auto');
    if (!el) return;
    e.stopPropagation();
    // iOS 的 click 不會說自己是 touch（WebKit 282988），看按下時記的。
    const byTouch = touch; touch = false;
    if (!byTouch || onPt || h.locked()) return; // 剛刪掉的點，放開時底下已經是空白處
    const s = spot(e, el);
    if (add(el.dataset.auto, s.f, s.v)) repaint(el.dataset.auto, true);
  }, true);
  root.addEventListener('focusin', e => {
    const pt = e.target.closest?.('.auto-pt'), id = pt?.closest('.auto').dataset.auto;
    if (!pt || drag) return;
    const key = h.keyOf(track(h.project(), id)), i = Number(pt.dataset.i);
    if (picked?.track === id && picked.key === key && picked.i === i) return;
    const old = picked?.track; picked = {track: id, key, i}; if (old && old !== id) repaint(old); repaint(id, true); h.onEdit(id, key);
  });
  root.addEventListener('keydown', e => {
    if (drag && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return end(true); }
    const pt = e.target.closest?.('.auto-pt');
    if (!pt || e.ctrlKey || e.metaKey || e.altKey || !picked) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); remove(); return; }
    const way = {ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]}[e.key];
    if (!way) return;
    e.preventDefault(); e.stopPropagation();
    if (h.locked()) return;
    const a = autoOf(track(h.project(), picked.track), picked.key), p = a.points[picked.i];
    if (!p) return;
    const up = level(a.q, height(a.q, p[1]) + way[1] * (e.shiftKey ? .005 : .02)), v = way[1] && round(a.q, up) === p[1] ? p[1] + way[1] * a.q.step : up;
    move(p[0] + way[0] * RATE * (e.shiftKey ? .01 : .1), v, `auto-key:${picked.track}:${picked.key}:${picked.i}`); repaint(picked.track, true);
  }, true);
  return {html, repaint, remove, add, drop, get picked() { const t = picked && track(h.project(), picked.track), a = t && h.keyOf(t) === picked.key && autoOf(t, picked.key); return a?.points[picked.i] ? picked : null; }, clear() { drop(); picked = null; }};
}
