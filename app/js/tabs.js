import { h } from './ui.js';
import { S } from './state.js';
export const tabs = (key, items, current, cls = '') => h('div.tabs' + (cls && '.' + cls), { role: 'group' }, items.map(([v, label]) =>
  h('button', { type: 'button', 'aria-pressed': String(v === current), onclick: () => { S.view[key] = v; S.render(); } }, label)));
