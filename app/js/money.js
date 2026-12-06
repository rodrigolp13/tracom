// Expenses, who owes whom and charts.
import { h, btn, icon, iconBtn, badge, choices, editor, field, confirmDelete, ask } from './ui.js';
import { t } from './i18n.js';
import { S, go, update, tryUpdate, upsert, removeFrom, fmtMoney, fmtShort, fmtRate, fmtDate, today, editMoney, readMoney, moneyError, dateError, nameOf, stageOptions } from './state.js';
import { uid, SHARED, STATUSES, mainAmount, convert, splitExpense, stageOn, totals, balances, unitBalances, transfers, parseRate, sortedStages } from './core.js';
import { avatar, meter } from './overview.js';
import { tabs } from './tabs.js';
import { counted, choicesOf } from './share.js';

export const statusName = s => ({ planned: t('Planned item'), reserved: t('Reserved'), paid: t('Paid') })[s];
export const payerName = (trip, id) => id === SHARED ? t('Shared fund') : nameOf(trip.travellers, id, t('Not set'));
export const splitName = m => ({ person: t('Equally per person'), unit: t('Equally per couple or group'), shares: t('Custom shares') })[m];

// Short form: amount, description, category, payer and split. Everything else is under "More".
export function editExpense(e) {
  const trip = S.trip, main = trip.currency;
  const codes = [main, ...trip.currencies.map(c => c.code)];
  if (e && !codes.includes(e.currency)) codes.push(e.currency);
  // one rate per currency, so switching back and forth never mixes them up
  const rates = Object.fromEntries(codes.filter(c => c !== main).map(c => [c, String(e?.currency === c ? e.rate : trip.currencies.find(x => x.code === c)?.rate ?? '')]));
  const input = (value, props) => h('input', { type: 'text', autocomplete: 'off', value: value ?? '', ...props });
  const select = (options, value) => { const el = h('select', null, options.map(([v, l]) => h('option', { value: v }, l))); el.value = value ?? ''; if (el.selectedIndex < 0) el.selectedIndex = 0; return el; };

  // `typed` is what the person typed; the box shows it as money whenever it isn't being edited
  let typed = e ? editMoney(e.amount, e.currency) : '';
  const amount = input(typed, { inputmode: 'decimal', placeholder: '0', 'aria-label': t('Actual amount') });
  const pretty = () => { const v = readMoney(typed.trim(), currency.value); if (document.activeElement !== amount) amount.value = v == null ? typed : fmtShort(v, currency.value); };
  for (const type of ['input', 'change']) amount.addEventListener(type, () => { typed = amount.value; });
  // selecting it all means that typing replaces the old amount instead of adding digits to it
  amount.addEventListener('focus', () => { if (amount.value !== typed) { amount.value = typed; amount.select(); } });
  amount.addEventListener('blur', pretty);
  const currency = select(codes.map(c => [c, c]), e?.currency ?? main);
  currency.setAttribute('aria-label', t('Currency'));
  const converted = h('small', { 'aria-live': 'polite' });
  const text = input(e?.text, { maxlength: 500 });
  const category = choices([...trip.categories.map(c => [c.id, c.name, c.icon]), ['', t('None'), 'other']], trip.categories.some(c => c.id === e?.categoryId) ? e.categoryId : '', 'chips', t('Category'));
  const payer = select([['', t('Not set')], ...trip.travellers.map(p => [p.id, p.name]), [SHARED, t('Shared fund')]], e?.payerId);
  const modes = [['person', t('Per person')], ...(trip.units.length || e?.split.mode === 'unit' ? [['unit', allCouples(trip) ? t('Per couple') : t('Per group')]] : []), ['shares', t('Shares')]];
  const mode = choices(modes, e?.split.mode ?? 'person', 'tabs', t('How to split'));
  const status = select(STATUSES.map(s => [s, statusName(s)]), e?.status ?? 'paid');
  const rate = input('', { inputmode: 'decimal' });
  const rateField = field('rate', '', rate);
  const planned = input(e ? editMoney(e.planned, main) : '', { inputmode: 'decimal' });
  const date = input(e ? e.date : today(), { type: 'date' });
  const stage = select(stageOptions(trip, e?.stageId), e ? e.stageId : stageOn(trip, today())?.id);
  const method = input(e?.method, { maxlength: 80 });

  // a person with zero shares isn't part of the split
  const people = trip.travellers.map(p => {
    const w = e?.split.weights[p.id], row = { id: p.id };
    row.on = h('input', { type: 'checkbox', checked: e ? e.split.people.includes(p.id) && !(e.split.mode === 'shares' && !w) : true, 'aria-label': p.name });
    row.w = h('input.weight', { type: 'text', inputmode: 'decimal', value: row.on.checked ? String(w || 1) : '0', 'aria-label': t('Shares for {x}', { x: p.name }) });
    row.on.addEventListener('change', () => { row.w.value = row.on.checked ? '1' : '0'; });
    row.part = h('small');
    const step = by => () => {
      const now = row.on.checked ? Number(row.w.value.replace(',', '.')) || 0 : 0, to = Math.max(0, Math.round((now + by) * 100) / 100);
      row.on.checked = to > 0;
      row.w.value = String(to);
      refresh();
    };
    row.el = h('div.row.person', null, h('label.check', null, row.on, avatar(trip, p), h('span.grow', null, h('b', null, p.name), row.part)),
      h('span.stepper', null, iconBtn('minus', t('Fewer shares for {x}', { x: p.name }), step(-1)), row.w, iconBtn('plus', t('More shares for {x}', { x: p.name }), step(1))));
    return row;
  });
  const readSplit = () => {
    const on = people.filter(r => r.on.checked), m = mode.get();
    return { mode: m, people: on.map(r => r.id), weights: m === 'shares' ? Object.fromEntries(on.map(r => [r.id, Number(r.w.value.trim().replace(',', '.') || NaN)])) : {} };
  };
  const sharesOk = s => { const w = Object.values(s.weights); return s.mode !== 'shares' || (w.every(x => x >= 0 && x <= 1e6) && w.some(x => x > 0)); };
  const list = h('section.card.list.people', null, people.map(r => r.el));
  const catIcon = h('span'), payerIcon = h('span');
  const line = (name, ic, label, el, end) => h('label.line', { 'data-name': name }, ic, h('span.grow', null, h('small', null, label), el), end);
  const more = h('details.more', null, h('summary', null, h('span.grow', null, t('More: date, stage, status, planned amount and payment method')), icon('next')),
    rateField, field('date', t('Date'), date), field('status', t('Status'), status), field('stageId', t('Stage'), stage),
    field('planned', t('Planned amount ({c})', { c: main }), planned), field('method', t('Payment method'), method));
  // opens "More" when the problem is in there
  const inMore = msg => { more.open = true; return msg; };

  let shownCode = '';
  function refresh() {
    const code = currency.value, foreign = code !== main, split = readSplit();
    if (shownCode !== code) { rate.value = foreign ? rates[code] : ''; shownCode = code; pretty(); }
    const cat = trip.categories.find(c => c.id === category.get()), who = trip.travellers.find(p => p.id === payer.value);
    catIcon.replaceChildren(badge(cat?.icon ?? 'other'));
    payerIcon.replaceChildren(who ? avatar(trip, who) : badge('people', 'phone'));
    rateField.hidden = !foreign;
    rateField.querySelector('.label').textContent = t('1 {a} in {b}', { a: code, b: main });
    const value = readMoney(typed.trim(), code), r = foreign ? parseRate(rate.value) : 1;
    const total = value != null && r ? convert(value, code, r, main) : null;
    converted.textContent = !foreign ? '' : !r ? t('Set the exchange rate under More.') : `${total == null ? '' : fmtMoney(total) + ' · '}${fmtRate(code, r)}`;
    list.classList.toggle('shares', split.mode === 'shares');
    const parts = total != null && split.people.length && sharesOk(split) ? splitExpense(trip, { split }, total) : new Map();
    for (const x of people) {
      x.el.classList.toggle('off', !x.on.checked);
      x.part.textContent = !x.on.checked ? t('Not included') : parts.has(x.id) ? fmtMoney(parts.get(x.id)) : '';
    }
  }
  rate.addEventListener('input', () => { rates[currency.value] = rate.value; });

  editor(e ? t('Edit expense') : t('New expense'), h('div.expense-form', { oninput: refresh, onchange: refresh },
    h('div.amount', { 'data-name': 'amount' }, currency, amount, converted),
    line('text', catIcon, t('Description'), text), h('div', { 'data-name': 'categoryId' }, category.el), line('payerId', payerIcon, t('Paid by'), payer, icon('next')),
    h('div', { 'data-name': 'mode' }, mode.el), list, more), async () => {
    const code = currency.value, value = readMoney(typed.trim(), code), plan = readMoney(planned.value.trim(), main), split = readSplit();
    const r = code === main ? 1 : parseRate(rates[code]);
    if (typed.trim() && value == null) return moneyError(code);
    if (!text.value.trim()) return t('Fill in “{x}”.', { x: t('Description') });
    if (!r) return inMore(t('Enter a rate greater than zero.'));
    if (planned.value.trim() && plan == null) return inMore(moneyError(main));
    if (status.value === 'paid' && value == null) return t('A paid expense needs an amount. If you haven’t paid yet, change the status under More.');
    if (value == null && plan == null) return inMore(t('Enter a planned or actual amount.'));
    if (status.value === 'paid' && !payer.value) return t('Choose who paid.');
    if (!split.people.length) return t('Choose at least one person.');
    if (!sharesOk(split)) return t('Custom shares must be zero or more, with at least one above zero.');
    const bad = dateError(date.value);
    if (bad) return inMore(bad);
    await update(x => upsert(x.expenses, { id: e?.id ?? uid(), date: date.value, stageId: stage.value, categoryId: category.get(), text: text.value.trim(), planned: plan, amount: value,
      currency: code, rate: r, method: method.value.trim(), payerId: payer.value, status: status.value, split }));
  }, e && (async () => { if (!await confirmDelete(e.text)) return false; await update(x => removeFrom(x.expenses, e.id)); return true; }), '.full');
  refresh();
  const chip = category.el.querySelector('input:checked').parentElement;
  category.el.scrollLeft = chip.offsetLeft - category.el.clientWidth / 2 + chip.offsetWidth / 2;
}

// "couple" when every group has exactly two people
const allCouples = trip => trip.units.length > 0 && trip.units.every(u => trip.travellers.filter(p => p.unitId === u.id).length === 2);
function splitText(trip, e) {
  if (e.split.mode === 'unit') return allCouples(trip) ? t('by couple') : t('by group');
  if (e.split.mode === 'shares') return t('by shares');
  return e.split.people.length === 1 ? t('1 person') : t('{n} people', { n: e.split.people.length });
}
function expenseList(trip) {
  // expenses with two versions stay out of the totals until someone chooses (sync-rules 4.5)
  const open = choicesOf(trip.id), held = trip.expenses.filter(e => open['expenses/' + e.id]).length;
  const sum = totals(counted(trip)), left = trip.budget == null ? null : trip.budget - sum.expected;
  const list = [...trip.expenses].sort((a, b) => (b.date || '0').localeCompare(a.date || '0'));
  const kindOf = e => trip.categories.find(c => c.id === e.categoryId)?.icon ?? 'other';
  return [
    h('section.total', null, h('small', null, t('Paid so far')), h('strong', null, fmtMoney(sum.paid)), meter(trip, sum),
      h('div.legend', null, h('span.key.paid', null, t('Paid')), h('span.key.topay', null, `${t('To pay')} ${fmtShort(sum.toPay)}`), left != null && h('span', null, `${left < 0 ? t('Over') : t('Left')} ${fmtShort(Math.abs(left))}`)),
      held > 0 && h('small', null, held === 1 ? t('1 expense isn’t included until you choose a version') : t('{n} expenses aren’t included until you choose a version', { n: held }))),
    !list.length && h('section.card.empty', null, h('p.muted', null, t('No expenses yet.')), btn('+ ' + t('Add expense'), () => editExpense(null), 'primary')),
    [...new Set(list.map(e => e.date))].map(d => [h('h2.section', null, d ? fmtDate(d, { day: 'numeric', month: 'long', ...(d.slice(0, 4) !== today().slice(0, 4) && { year: 'numeric' }) }) : t('No date')),
      h('section.card.list', null, list.filter(e => e.date === d).map(e => {
        const real = mainAmount(trip, e), two = open['expenses/' + e.id];
        if (two) return h('button.row', { type: 'button', onclick: () => { S.view.chooseKey = 'expenses/' + e.id; go('choose'); } }, badge(kindOf(e)),
          h('span.grow', null, h('b', null, e.text), h('small.warn', null, t('Not in your balances yet'))), h('span.right', null, h('small.tag.needed', null, t('Two versions'))));
        return h('button.row', { type: 'button', onclick: () => editExpense(e) }, badge(kindOf(e)),
          h('span.grow', null, h('b', null, e.text), h('small', null, [e.payerId && (e.status === 'paid' ? t('{x} paid', { x: payerName(trip, e.payerId) }) : payerName(trip, e.payerId)), splitText(trip, e)].filter(Boolean).join(' · '))),
          h('span.right', null, h('b', null, fmtShort(real ?? e.planned ?? 0)), e.amount != null && e.currency !== trip.currency && h('small', null, fmtShort(e.amount, e.currency)),
            e.status !== 'paid' && h('small.tag', null, statusName(e.status))));
      }))]),
  ];
}

function settle(trip) {
  const byUnit = trip.units.length > 0 && S.view.settle !== 'person';
  const people = balances(trip), list = byUnit ? unitBalances(trip) : people;
  const pay = async x => {
    if (!await ask(t('Mark as repaid'), t('Record {m} from {a} to {b}?', { m: fmtMoney(x.amount), a: x.from.name, b: x.to.name }), [[true, t('Save')]])) return;
    // between groups, use the member who owes most and the one who is owed most
    const net = id => people.find(p => p.id === id).net;
    const from = byUnit ? [...x.from.members].sort((a, b) => net(a) - net(b))[0] : x.from.id;
    const to = byUnit ? [...x.to.members].sort((a, b) => net(b) - net(a))[0] : x.to.id;
    tryUpdate(y => y.repayments.push({ id: uid(), date: today(), from, to, amount: x.amount }));
  };
  const moves = transfers(list);
  return [
    trip.units.length > 0 && tabs('settle', [['unit', t('Per couple or group')], ['person', t('Per person')]], byUnit ? 'unit' : 'person', 'mini'),
    h('section.card', null, h('h2', null, t('Who owes whom')),
      moves.length ? moves.map(x => h('div.row.owe', null, h('span.grow', null, `${x.from.name} → ${x.to.name}`, h('strong.block', null, fmtMoney(x.amount))), btn(t('Mark as repaid'), () => pay(x), 'small')))
        : h('p.muted', null, '✓ ' + t('Everyone is settled up.')),
      h('p.muted', null, t('Only paid expenses count. Shared fund payments don’t.'))),
    h('section.card', null, h('div.scroll', null, h('table.data', null, h('thead', null, h('tr', null, [t('Name'), t('Balance'), t('Paid'), t('Share')].map(x => h('th', null, x)))),
      h('tbody', null, list.map(x => h('tr', null, h('td', null, x.name), [x.net, x.paid, x.share].map(v => h('td', null, fmtMoney(v)))))))),
    ),
    trip.repayments.length > 0 && h('section.card', null, h('h2', null, t('Repayments')), trip.repayments.map(r => {
      const text = t('{a} repaid {b}', { a: nameOf(trip.travellers, r.from), b: nameOf(trip.travellers, r.to) });
      return h('div.row', null, h('span', null, text, h('small', null, `${fmtDate(r.date)} · ${fmtMoney(r.amount)}`)),
        btn(t('Delete'), async () => { if (await confirmDelete(text)) tryUpdate(x => removeFrom(x.repayments, r.id)); }, 'small'));
    })),
  ];
}

// Stacked bars on one shared scale; every amount is also written out.
function bars(title, rows) {
  const max = Math.max(1, ...rows.map(r => r.sum.expected));
  return h('section.card', null, h('h2', null, title),
    h('div.legend', null, h('span.key.paid', null, t('Paid')), h('span.key.topay', null, t('Still to pay'))),
    rows.map(({ name, sum }) => {
      const detail = `${t('Paid')}: ${fmtMoney(sum.paid)} · ${t('Still to pay')}: ${fmtMoney(sum.toPay)}`;
      return h('div.bar-row', { title: `${name} — ${detail}`, tabindex: '0' },
        h('div.bar-head', null, h('span', null, name), h('strong', null, fmtMoney(sum.expected))),
        h('div.bar', { 'aria-hidden': 'true' }, ['paid', 'toPay'].filter(k => sum[k] > 0).map(k => h('i.' + k.toLowerCase(), { style: { width: `${sum[k] / max * 100}%` } }))),
        h('small', null, detail), h('small', null, t('Expected: {a}. Planned: {b}.', { a: fmtMoney(sum.expected), b: fmtMoney(sum.planned) })));
    }));
}
export function groups(trip) {
  const make = (list, key, none) => {
    const known = new Set(list.map(x => x.id));
    return [...list.map(x => ({ name: x.name, sum: totals(trip, e => e[key] === x.id) })), { name: none, sum: totals(trip, e => !known.has(e[key])) }].filter(r => r.sum.expected || r.sum.planned);
  };
  return { category: make(trip.categories, 'categoryId', t('No category')), stage: make(sortedStages(trip), 'stageId', t('No stage')) };
}
function charts(trip) {
  const g = groups(trip);
  if (!g.category.length) return h('section.card', null, h('p.muted', null, t('No expenses yet.')));
  return [bars(t('By category'), g.category), bars(t('By stage'), g.stage)];
}

export function moneyPage() {
  const tab = S.view.money ?? 'list';
  return [tabs('money', [['list', t('Expenses')], ['settle', t('Balances')], ['charts', t('Charts')]], tab), tab === 'list' ? expenseList(S.trip) : { settle, charts }[tab](counted(S.trip))];
}
