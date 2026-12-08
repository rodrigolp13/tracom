// Small DOM helpers. Text is always inserted as text nodes, never as HTML.
import { t } from './i18n.js';
import { KINDS } from './core.js';

export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b);
    else if (k === 'value' || k === 'checked' || k === 'hidden') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter(k => k != null && k !== false && k !== ''));
  return el;
}
export const svg = (tag, props, ...kids) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props ?? {})) el.setAttribute(k, v);
  el.append(...kids.flat());
  return el;
};

const ICONS = {
  trip: 'M4 8h16v12H4zM9 8V4h6v4M9 8v12M15 8v12', money: 'M3 6h18v13H3zM3 10h18M7 15h4', plan: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
  guide: 'M4 4h7a1 1 0 011 1v16a2 2 0 00-2-2H4zM20 4h-7a1 1 0 00-1 1v16a2 2 0 012-2h6z',
  pin: 'M12 21s7-6.500 7-12a7 7 0 10-14 0c0 5.500 7 12 7 12zM12 11.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', check: 'M5 12.500l4.500 4.500L19 7.500',
  more: 'M5.500 11.500v1M12 11.500v1M18.500 11.500v1', tune: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M10 15v4', list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  people: 'M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM2.500 20c0-3.500 3-6 6.500-6s6.500 2.500 6.500 6M16 4.500a3.500 3.500 0 010 6.500M18 14.500c2 .8 3.500 2.800 3.500 5.500',
  nav: 'M20 4L4 11l7 2 2 7z', locate: 'M12 19a7 7 0 100-14 7 7 0 000 14zM12 2v3M12 19v3M2 12h3M19 12h3', warn: 'M12 4l9 16H3zM12 10v4M12 17v.01',
  see: 'M3 8l9-5 9 5zM6 8v10M12 8v10M18 8v10M3 20h18', nature: 'M12 21v-6M12 3l6 8h-3l4 5H5l4-5H6z', food: 'M7 3v18M4 3v5a3 3 0 006 0V3M17 21v-8M17 13c-2 0-3-2-3-5s1-5 3-5z',
  buy: 'M5 8h14l1 13H4zM9 8V6a3 3 0 016 0v2', ticket: 'M3 7h18v3a2 2 0 000 4v3H3v-3a2 2 0 000-4zM14 7v10', stay: 'M3 18V6M3 15h18v3M21 15v-3a3 3 0 00-3-3h-8v6M6.500 11.500h.01',
  move: 'M6 4h12v12H6zM6 10h12M9 20l-2 1M15 20l2 1M8 16l-1 4M16 16l1 4M9 13h.01M15 13h.01', flight: 'M3 11l18-8-6 18-3-8zM12 13l9-10', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  phone: 'M7 3h10v18H7zM11 18h2', computer: 'M3 4h18v12H3zM9 20h6M12 16v4', globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  cloud: 'M7 18h10a4 4 0 00.600-7.950A6 6 0 006.200 9.500 4.300 4.300 0 007 18z', off: 'M4 4l16 16M9 6.500a6 6 0 018.600 3.550A4 4 0 0119.500 17M15.500 18H7a4.300 4.300 0 01-.8-8.500',
  share: 'M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1', copy: 'M9 9h11v12H9zM5 15H4V3h11v1', key: 'M8 19a4 4 0 100-8 4 4 0 000 8zM11 12l8-8M16 7l3 3M13.500 9.500l2 2',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',
  route: 'M6 19a2 2 0 100-4 2 2 0 000 4zM18 9a2 2 0 100-4 2 2 0 000 4zM6 15V9a4 4 0 014-4h2M18 9v6a4 4 0 01-4 4h-2', search: 'M10.500 17a6.500 6.500 0 100-13 6.500 6.500 0 000 13zM15.500 15.500L20 20',
  walk: 'M13 5.500a1.500 1.500 0 100-3 1.500 1.500 0 000 3zM10 21l2-6 2 2v4M12 15l-1-6 3 1 2 3M11 9l-3 2v3', bus: 'M5 4h14v13H5zM5 11h14M8 17v3M16 17v3M8 14h.01M16 14h.01',
  train: 'M7 3h10a2 2 0 012 2v10a2 2 0 01-2 2H7a2 2 0 01-2-2V5a2 2 0 012-2zM5 10h14M9 14h.01M15 14h.01M8 21l1.500-4M16 21l-1.500-4', ferry: 'M3 15l2 5h14l2-5zM6 15V9h12v6M12 9V4M9 4h6',
  cable: 'M3 5l18-2M12 4v4M7 8h10v9H7zM7 12h10', other: 'M12 4l2.500 5 5.500.8-4 3.900.9 5.500-4.900-2.600-4.900 2.600.9-5.500-4-3.900 5.500-.8z',
};
export const icon = name => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
export const btn = (label, onclick, cls = '') => h('button' + (cls && '.' + cls), { type: 'button', onclick }, label);
export const iconBtn = (name, label, onclick, cls = '') => h('button.icon-btn' + (cls && '.' + cls), { type: 'button', 'aria-label': label, title: label, onclick }, icon(name));
// Coloured icon; the same kind looks the same on every screen.
export const badge = (name, kind = name, cls = '') => h('span.badge.k-' + kind + (cls && '.' + cls), null, icon(name));
export const kindLabel = k => ({ see: t('Sights'), nature: t('Nature'), food: t('Food'), buy: t('Shopping'), ticket: t('Activities'), stay: t('Stay'), move: t('Transport'), flight: t('Flight'), shield: t('Insurance'), phone: t('Phone'), other: t('Other') })[k];

let radioId = 0;
// Radio buttons drawn as chips (with icons) or as one bar. options: [[value, label, kind?]]
export function choices(options, value, cls, label) {
  const name = 'choice' + radioId++;
  const el = h('div.' + cls, { role: 'radiogroup', 'aria-label': label }, options.map(([v, text, kind]) =>
    h('label', null, h('input', { type: 'radio', name, value: v, checked: v === value }), h('span', null, kind && badge(kind), text))));
  return { el, get: () => el.querySelector('input:checked')?.value ?? '', set: v => { const r = el.querySelector(`input[value="${v}"]`); if (r) r.checked = true; } };
}

let toastTimer;
export function toast(text, action) {
  const box = document.getElementById('toast');
  clearTimeout(toastTimer);
  box.replaceChildren(h('span', null, text), ...(action ? [btn(action.label, action.run)] : []));
  box.hidden = false;
  if (!action) toastTimer = setTimeout(() => { box.hidden = true; }, 5000);
}

export function showDialog(d) {
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.showModal();
  return d;
}

// choices: [[value, label, class]] -> chosen value, or null when dismissed
export const ask = (title, text, options) => new Promise(ok => {
  let picked = null;
  const d = h('dialog', { 'aria-label': title }, h('h2', null, title), h('p.pre', null, text), h('div.actions', null,
    btn(t('Cancel'), () => d.close()), options.map(([v, label, cls]) => btn(label, () => { picked = v; d.close(); }, cls ?? 'primary'))));
  d.addEventListener('close', () => ok(picked));
  showDialog(d);
});
export const confirmDelete = what => ask(t('Delete?'), t('“{x}” will be deleted. This cannot be undone.', { x: what }), [[true, t('Delete'), 'danger']]);

// items: [[label, icon, kind, run]]
export function menu(title, items) {
  const d = h('dialog', { 'aria-label': title }, h('h2', null, title), items.filter(Boolean).map(([label, ic, kind, run]) =>
    h('button.row.menu', { type: 'button', onclick: () => { d.close(); run(); } }, badge(ic, kind), h('span.grow', null, label))),
    h('div.actions', null, btn(t('Cancel'), () => d.close())));
  showDialog(d);
}

// Window with Cancel, title and Save on top. save() returns an error message, or nothing when saved.
export function editor(title, kids, save, onDelete, cls = '') {
  const error = h('p.error', { role: 'alert', hidden: true });
  const ok = h('button.text-btn.strong', { type: 'submit' }, t('Save'));
  const body = h('form', { novalidate: true, onsubmit: async ev => {
    ev.preventDefault();
    if (ok.disabled) return;
    ok.disabled = true;
    let msg;
    try { msg = await save(); } catch (e) { console.error(e); msg = e.userMessage ?? t('That didn’t work. Nothing was changed.'); }
    ok.disabled = false;
    if (msg) { error.textContent = msg; error.hidden = false; error.scrollIntoView({ block: 'center' }); } else d.close();
  } }, h('header.editor-top', null, btn(t('Cancel'), () => d.close(), 'text-btn'), h('h2', null, title), ok), error, kids,
    onDelete && btn(t('Delete'), async () => { if (await onDelete()) d.close(); }, 'danger.wide'));
  const d = showDialog(h('dialog.editor' + cls, { 'aria-label': title }, body));
}

// One labelled field; `name` lets tests find it.
export const field = (name, label, el, hint, cls = '') => h((el.matches('input, select, textarea') ? 'label' : 'div') + '.field' + cls, { 'data-name': name }, h('span.label', null, label), el, hint && h('small', null, hint));

// fields: { name, label, type, value, options, required, hint, onchange }
// onchange(value, sets) runs when a select changes; sets.get(name)(value) changes another kinds field.
// onSave(values) returns an error message, or nothing when saved.
export function form(title, fields, onSave, onDelete) {
  const inputs = new Map(), sets = new Map();
  const els = fields.map(f => {
    let el, get;
    if (f.type === 'select') {
      el = h('select', null, f.options.map(([v, label]) => h('option', { value: v }, label)));
      el.value = f.value ?? f.options[0]?.[0] ?? '';
      if (el.selectedIndex < 0) el.selectedIndex = 0;
      get = () => el.value;
      if (f.onchange) el.addEventListener('change', () => f.onchange(el.value, sets));
    } else if (f.type === 'kinds') { let set; ({ el, get, set } = choices(KINDS.map(k => [k, kindLabel(k), k]), f.value ?? 'other', 'chips', f.label)); sets.set(f.name, set); }
    else if (f.type === 'group') {   // the groups already in use, or a new one typed in
      const NEW = '\u0001new';
      const sel = h('select', { 'aria-label': f.label }, f.options.map(([v, label]) => h('option', { value: v }, label)), h('option', { value: NEW }, t('New group…')));
      const box = h('input', { type: 'text', maxlength: f.max, autocomplete: 'off', placeholder: t('New group name'), 'aria-label': t('New group name'), hidden: true });
      sel.value = f.value ?? '';
      if (sel.selectedIndex < 0) sel.selectedIndex = 0;
      sel.addEventListener('change', () => { box.hidden = sel.value !== NEW; if (!box.hidden) box.focus(); });
      el = h('div.group-pick', null, sel, box);
      get = () => sel.value === NEW ? box.value.trim() : sel.value;
    }
    else if (f.type === 'textarea') { el = h('textarea', { rows: f.rows ?? 5, value: f.value ?? '' }); get = () => el.value.trim(); }
    else if (f.type === 'checkbox') { el = h('input', { type: 'checkbox', checked: !!f.value }); get = () => el.checked; }
    else if (f.type === 'file') { el = h('input', { type: 'file', accept: f.accept }); get = () => el.files[0] ?? null; }
    else {
      const number = f.type === 'money' || f.type === 'rate';
      el = h('input', { type: number ? 'text' : f.type ?? 'text', inputmode: number ? 'decimal' : null, value: f.value ?? '', maxlength: f.max, autocomplete: 'off' });
      get = () => el.value.trim();
    }
    if (f.required) el.required = true;
    inputs.set(f.name, get);
    return field(f.name, f.label, el, f.hint, f.type === 'checkbox' ? '.inline' : '');
  });
  editor(title, els, async () => {
    const v = Object.fromEntries([...inputs].map(([k, get]) => [k, get()]));
    for (const f of fields) if (f.required && (v[f.name] === '' || v[f.name] == null)) return t('Fill in “{x}”.', { x: f.label });
    return onSave(v);
  }, onDelete);
}

// Plain text with paragraphs, "- " lists and **bold**.
export function richText(text) {
  const bold = s => s.split(/\*\*(.+?)\*\*/g).map((x, i) => i % 2 ? h('strong', null, x) : x);
  const out = [];
  for (const line of text.split('\n')) {
    if (/^\s*[-•] /.test(line)) {
      if (out.at(-1)?.tagName !== 'UL') out.push(h('ul'));
      out.at(-1).append(h('li', null, bold(line.replace(/^\s*[-•] /, ''))));
    } else if (line.trim()) out.push(h('p', null, bold(line)));
    else out.push(null);
  }
  return out.filter(Boolean);
}
