// SPDX-License-Identifier: AGPL-3.0-only
// 沿用 web/app/tools.mjs 的九款，前面加上降噪 hush，情境換成錄音室自己的。
// 舊的「壓縮強度、混合、遠近」換算成真正的門檻、比例、Wet／Dry，聲音不變（最大差 1e-7 左右；混合只有 0.1% 的那一邊當成關掉，差不到 -60 dBFS）。
import {TOOLS as BASE, ORDER as REST, PRESETS as SCENES} from '../../../web/app/tools.mjs';

const P = (id, min, max, def, step, unit, show = 'main') => ({id, min, max, def, step, unit, show, type: 'range'});
export const TOOLS = {
  hush: {name: 'Denoise', params: [P('amount', 0, 30, 14, .1, 'dB'), P('protect', 0, 100, 70, 1, '%'), P('level', -70, -30, -40, 1, 'dB', 'more')]},
  ...BASE
};
const NAMES = {click: 'De-click', room: 'De-reverb', magnet: 'Pitch', ride: 'Vocal Rider', eq: 'EQ', ess: 'De-esser', glue: 'Compressor', space: 'Reverb', push: 'Limiter'};
for (const [id, name] of Object.entries(NAMES)) TOOLS[id] = {...TOOLS[id], name};
// 降噪放最前面，壓縮才不會把底噪推大。
export const ORDER = ['hush', ...REST];
// 音準可以逐音開關；核心一直都有，九款的表沒列。
TOOLS.magnet.params = [...TOOLS.magnet.params, ...Array.from({length: 12}, (_, i) => ({...P('key' + i, 0, 1, 1, 1, '', 'more'), type: 'toggle'}))];
// 同一軌可以放好幾個同款：key 分辨是哪一個，沒寫就是 id（第一個）。
export const keyOf = s => s.key ?? s.id;
export const defaults = id => Object.fromEntries(TOOLS[id].params.map(p => [p.id, p.def]));

const dbOf = x => x <= .001 ? -60 : 20 * Math.log10(x);
export function modern(id, v) {
  if (id === 'glue' && !v.direct) {
    const a = v.amount / 100, m = v.mix / 100;
    return {...v, direct: 1, amount: 45, mix: 100, ratio: 1 + a * (v.ratio - 1), threshold: v.threshold + (.45 - a) * 18, wet: dbOf(m), dry: dbOf(1 - m)};
  }
  if (id === 'space' && !v.direct) { const k = v.distance * Math.PI / 200; return {...v, direct: 1, distance: 18, wet: dbOf(Math.sin(k)), dry: dbOf(Math.cos(k))}; }
  return v;
}
// 新加的效果器從這裡開始：數字照實，不自動補償；等化第 1 段是關著的低切。
const FRESH = {
  glue: {direct: 1, makeup: 0, ratio: 3, threshold: -20, knee: 6}, space: {direct: 1, wet: -14, dry: 0},
  eq: {type1: 3, freq1: 80, q1: .71, type2: 1, freq2: 150, q2: .71, type8: 2, freq8: 10000, q8: .71}
};
export const fresh = id => ({...defaults(id), ...FRESH[id]});

const low = {on1: 1, type1: 3, freq1: 80, q1: .7};
// 數值照 -20 LUFS 的人聲調，渲染前會先拉到這個音量。
export const PRESETS = {
  // 雲間清唱：乾淨通透
  cloud: {on: ['click', 'ride', 'eq', 'ess', 'glue', 'space', 'push'], set: {
    click: {repair: 80, plosive: 60}, ride: {range: 6, speed: 240},
    eq: {...low, on3: 1, freq3: 300, gain3: -2.5, q3: .9, on6: 1, freq6: 3600, gain6: 2.5, q6: .8, on8: 1, type8: 2, freq8: 10000, gain8: 2.5, q8: .7},
    ess: {amount: 7}, glue: {amount: 40}, space: {size: 30, decay: 1, distance: 9, brightness: 62, lowcut: 200, predelay: 22}, push: {drive: 1}
  }},
  // 九天仙闕：寬廣殘響、亮高音，古風和戲腔
  palace: {on: ['click', 'ride', 'eq', 'ess', 'glue', 'space', 'push'], set: {
    click: {repair: 80, plosive: 60}, ride: {range: 6, speed: 260},
    eq: {...low, freq1: 100, on3: 1, freq3: 320, gain3: -3, q3: .9, on6: 1, freq6: 4200, gain6: 2.5, q6: .8, on8: 1, type8: 2, freq8: 9500, gain8: 4, q8: .7},
    ess: {amount: 10, sense: 58}, glue: {amount: 42, attack: 15}, space: {size: 78, decay: 3.2, distance: 30, brightness: 70, lowcut: 240, predelay: 48}, push: {drive: 1}
  }},
  // 雨夜高閣：溫暖貼耳，抒情和哄睡
  rain: {on: ['click', 'ride', 'eq', 'ess', 'glue', 'space', 'push'], set: {
    click: {repair: 90, plosive: 75}, ride: {range: 7, speed: 300},
    eq: {...low, freq1: 65, on2: 1, type2: 1, freq2: 200, gain2: 2.5, q2: .7, on6: 1, freq6: 3500, gain6: -1.5, q6: .9, on8: 1, type8: 2, freq8: 9000, gain8: -1.5, q8: .7},
    ess: {amount: 9, sense: 55}, glue: {amount: 60, ratio: 3.5, attack: 20, release: 180}, space: {size: 36, decay: 1.5, distance: 14, brightness: 36, lowcut: 160, predelay: 28}, push: {drive: 1, release: 150}
  }},
  // 鎮水降噪：只處理底噪和低頻，不動音色
  calm: {on: ['hush', 'click', 'eq', 'push'], set: {hush: {amount: 18, protect: 65}, click: {repair: 70, plosive: 60}, eq: {...low, freq1: 90}, push: {drive: 0}}},
  muffled: SCENES.muffled, uneven: SCENES.uneven, hissy: SCENES.hissy, roomy: SCENES.roomy, pitchy: SCENES.pitchy
};
