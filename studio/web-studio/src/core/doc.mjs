// SPDX-License-Identifier: AGPL-3.0-only
// 專案文件＋復原／重做。每一步存一份完整的專案 JSON，音檔另外放，
// 等「目前、復原、重做」都沒人用才丟掉。
import {check, stamp, usedSources} from './project.mjs';

export class Doc {
  constructor(project, {limit = 200, onChange = () => {}} = {}) {
    this.project = check(stamp(structuredClone(project)));
    this.undoList = []; this.redoList = [];
    this.limit = limit; this.onChange = onChange;
  }
  // fn 改的是複本，檢查不過就不算數。merge：同一個 key 連續改只記一步。
  change(label, fn, merge = null) {
    const next = structuredClone(this.project);
    const out = fn(next);
    if (out === false) return false;
    check(stamp(next));
    const last = this.undoList[this.undoList.length - 1];
    if (!(merge && last?.merge === merge)) {
      this.undoList.push({label, merge, json: JSON.stringify(this.project)});
      if (this.undoList.length > this.limit) this.undoList.shift();
    }
    this.redoList = [];
    this.project = next;
    this.onChange(this.project, label);
    return true;
  }
  // 手勢結束：下一次同樣的修改另外算一步。
  settle() { const last = this.undoList.at(-1); if (last) last.merge = null; }
  // 取消手勢：退回之前，不留紀錄。
  revert(merge) {
    const last = this.undoList[this.undoList.length - 1];
    if (!merge || last?.merge !== merge) return false;
    this.undoList.pop(); this.project = JSON.parse(last.json);
    this.onChange(this.project, last.label);
    return true;
  }
  // 不進復原紀錄，但會存進草稿（例如打開哪個工具）。
  quiet(fn) { const next = structuredClone(this.project); fn(next); check(stamp(next)); this.project = next; this.onChange(this.project, null); }
  get canUndo() { return this.undoList.length > 0; }
  get canRedo() { return this.redoList.length > 0; }
  undo() { return this.step(this.undoList, this.redoList); }
  redo() { return this.step(this.redoList, this.undoList); }
  step(from, to) {
    const e = from.pop();
    if (!e) return false;
    to.push({label: e.label, json: JSON.stringify(this.project)});
    this.project = JSON.parse(e.json);
    this.onChange(this.project, e.label);
    return true;
  }
  // 永久刪掉這些音檔：復原紀錄裡的錄音清單一起拿掉；當時還在成品裡用到的那一步和更早的就不能再復原。
  forget(ids) {
    const strip = list => {
      const out = [];
      for (const e of [...list].reverse()) {
        const p = JSON.parse(e.json);
        if (p.tracks.some(t => t.clips.some(c => ids.has(c.source)))) break;
        for (const t of p.tracks) if (t.takes) t.takes = t.takes.filter(c => !ids.has(c.source));
        out.unshift({...e, json: JSON.stringify(stamp(p))});
      }
      return out;
    };
    this.undoList = strip(this.undoList); this.redoList = strip(this.redoList);
  }
  referenced() {
    const keep = usedSources(this.project);
    for (const e of [...this.undoList, ...this.redoList]) for (const id of usedSources(JSON.parse(e.json))) keep.add(id);
    return keep;
  }
}
