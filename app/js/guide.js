// Travel guide: read one chapter at a time, edit blocks, or lay out everything for printing.
import { h, btn, icon, iconBtn, form, menu, confirmDelete, richText } from './ui.js';
import { t } from './i18n.js';
import { S, update, tryUpdate, removeFrom, longDate, nameOf, stageOptions, planText } from './state.js';
import { uid, BLOCKS, tripDays, plansOn, stageOn } from './core.js';
import { cover, photoUrl } from './photos.js';
import { shrinkPhoto } from './files.js';
import { sketch, googleMaps } from './map.js';
import { print } from './transfer.js';

const NAMES = () => ({ heading: t('Chapter title'), text: t('Text'), photo: t('Photo'), table: t('Table'), tip: t('Tip'), warning: t('Warning'), days: t('Day cards'), map: t('Map') });
async function renderBlock(trip, b) {
  const title = b.title && h('h3', null, b.title);
  switch (b.type) {
    case 'heading': return h('header.chapter', { id: 'ch-' + b.id }, h('h2', null, b.title), b.text && h('p', null, b.text));
    case 'text': return h('section', null, title, richText(b.text));
    case 'tip': case 'warning': return h('aside.' + b.type, null, h('b', null, (b.type === 'tip' ? '★ ' : '⚠ ') + (b.title || NAMES()[b.type])), richText(b.text));
    case 'photo': {
      const url = b.photoId && await photoUrl(b.photoId);
      return h('figure', null, url ? h('img', { src: url, alt: b.title }) : h('p.muted', null, t('Photo missing')), (b.title || b.credit) && h('figcaption', null, b.title, b.credit && h('small', null, b.credit)));
    }
    case 'table': return h('section', null, title, h('div.scroll', null, h('table.data.text', null,
      h('thead', null, h('tr', null, (b.rows[0] ?? []).map(c => h('th', null, c)))), h('tbody', null, b.rows.slice(1).map(r => h('tr', null, r.map(c => h('td', null, c))))))));
    case 'days': return h('section', null, title, h('div.daycards', null, tripDays(trip).map(d => h('div.daycard', null, h('b', null, longDate(d)), h('small', null, stageOn(trip, d)?.name ?? ''),
      h('ul', null, plansOn(trip, d).map(p => h('li', null, [p.time, planText(trip, p)].filter(Boolean).join(' · '))))))));
    case 'map': {
      const places = trip.places.filter(p => !b.stageId || p.stageId === b.stageId);
      return h('section', null, title ?? h('h3', null, b.stageId ? nameOf(trip.stages, b.stageId, t('Removed stage')) : t('Whole trip')),
        places.length ? [h('div.place-chips', null, places.map(p => h('a', { href: googleMaps(p), target: '_blank', rel: 'noopener noreferrer' }, icon('pin'), p.name))), sketch(trip, places)] : h('p.muted', null, t('No places yet.')), b.text && richText(b.text));
    }
  }
}
// Everything in order, for printing
export const guideContent = async trip => {
  const heads = trip.guide.filter(b => b.type === 'heading');
  return [heads.length > 1 && h('section.contents', null, h('h3', null, t('Contents')), h('ol', null, heads.map(b => h('li', null, b.title)))), ...await Promise.all(trip.guide.map(b => renderBlock(trip, b)))];
};

// A chapter title starts a chapter; blocks before the first one are an introduction.
function chapters(trip) {
  const out = [];
  for (const b of trip.guide) {
    if (b.type === 'heading') out.push({ head: b, blocks: [] });
    else { if (!out.length) out.push({ head: null, blocks: [] }); out.at(-1).blocks.push(b); }
  }
  return out;
}

function editBlock(b, type, index) {
  const common = { title: { name: 'title', label: t('Title'), max: 300, value: b?.title }, text: { name: 'text', label: t('Text'), type: 'textarea', rows: 10, required: true, value: b?.text, hint: t('Use - for lists and **two asterisks** for bold.') } };
  const fields = {
    heading: [{ ...common.title, required: true }, { name: 'text', label: t('Subtitle'), value: b?.text }],
    text: [common.title, common.text], tip: [common.title, common.text], warning: [common.title, common.text],
    photo: [{ name: 'file', label: t('Photo'), type: 'file', accept: 'image/*' }, { ...common.title, label: t('Caption') }, { name: 'credit', label: t('Credit or licence'), max: 500, value: b?.credit }],
    table: [common.title, { name: 'rows', label: t('Table rows'), type: 'textarea', rows: 8, required: true, value: b?.rows?.map(r => r.join(' | ')).join('\n'), hint: t('One row per line, with | between columns. The first row is the header.') }],
    days: [{ ...common.title, hint: t('Made from your itinerary, so it stays up to date.') }],
    map: [common.title, { name: 'stageId', label: t('Stage'), type: 'select', options: [['', t('Whole trip')], ...stageOptions(S.trip, b?.stageId).slice(1)], value: b?.stageId }, { name: 'text', label: t('Notes'), type: 'textarea', rows: 3, value: b?.text }],
  }[type];
  form(NAMES()[type], fields, async v => {
    const item = { id: b?.id ?? uid(), type, title: v.title ?? '', text: v.text ?? '' }, photos = [];
    if (type === 'photo') {
      if (!v.file && !b?.photoId) return t('Choose a photo.');
      Object.assign(item, { photoId: b?.photoId ?? '', credit: v.credit });
      if (v.file) {
        let p;
        try { p = await shrinkPhoto(v.file); } catch { return t('This photo can’t be opened. Try a JPEG or PNG.'); }
        item.photoId = p.id; photos.push(p);
      }
    }
    if (type === 'table') item.rows = v.rows.split('\n').filter(r => r.trim()).map(r => r.split('|').map(c => c.trim()));
    if (type === 'map') item.stageId = v.stageId;
    await update(x => {
      const i = x.guide.findIndex(y => y.id === item.id);
      if (i >= 0) x.guide[i] = item; else x.guide.splice(index ?? x.guide.length, 0, item);
    }, photos);
  }, b && (async () => { if (!await confirmDelete(b.title || NAMES()[type])) return false; await update(x => removeFrom(x.guide, b.id)); return true; }));
}
const move = (b, by) => tryUpdate(x => {
  const i = x.guide.findIndex(y => y.id === b.id), j = i + by;
  if (i >= 0 && j >= 0 && j < x.guide.length) [x.guide[i], x.guide[j]] = [x.guide[j], x.guide[i]];
});
const addBlock = index => form(t('Add block'), [{ name: 'type', label: t('Block'), type: 'select', options: BLOCKS.map(k => [k, NAMES()[k]]), value: 'text' }],
  async v => { setTimeout(() => editBlock(null, v.type, index)); });

function editList(trip) {
  return [btn('+ ' + t('Add block'), () => addBlock(), 'primary.wide'), h('section.card.list', null, trip.guide.map((b, i) => h('div.row', null,
    h('button.text', { type: 'button', onclick: () => editBlock(b, b.type) }, h('small', null, NAMES()[b.type]), h('span.clip', null, b.title || b.text || b.rows?.[0]?.join(' · ') || NAMES()[b.type])),
    h('span.tools', null, i > 0 && iconBtn('up', t('Move up'), () => move(b, -1)), i < trip.guide.length - 1 && iconBtn('down', t('Move down'), () => move(b, 1)), iconBtn('plus', t('Add block'), () => addBlock(i + 1))))))];
}

const open = i => { S.view.chapter = i; S.render(); scrollTo(0, 0); };
const name = c => c.head?.title ?? S.trip.name;
// the guide's two buttons in the top bar
export const guideButtons = () => [
  iconBtn('list', t('Contents'), () => menu(t('Contents'), chapters(S.trip).map((c, i) => [name(c), 'guide', i === (S.view.chapter ?? 0) ? 'flight' : 'phone', () => open(i)])), 'round'),
  iconBtn('more', t('Guide options'), () => menu(t('Guide options'), [
    [t('Edit guide'), 'tune', 'move', () => { S.view.guideEdit = true; S.render(); scrollTo(0, 0); }], [t('Print or save as PDF'), 'guide', 'flight', () => print(S.trip, 'guide')]]), 'round')];

export function guidePage() {
  const trip = S.trip;
  if (!trip.guide.length) return [h('section.card.empty', null, h('h2', null, t('Your guide is empty.')), h('p.muted', null, t('Add text, photos, tables, tips, day cards and maps.')), btn('+ ' + t('Add block'), () => addBlock(), 'primary'))];
  if (S.view.guideEdit) return editList(trip);
  const list = chapters(trip), n = S.view.chapter = Math.max(0, Math.min(S.view.chapter ?? 0, list.length - 1)), ch = list[n];
  const number = list.slice(0, n + 1).filter(c => c.head).length;
  // a photo right after the title becomes the chapter cover; its caption and credit stay below
  const first = ch.blocks[0]?.type === 'photo' && ch.blocks[0].photoId ? ch.blocks[0] : null;
  const body = h('article.guide');
  Promise.all((first ? ch.blocks.slice(1) : ch.blocks).map(b => renderBlock(trip, b))).then(c => body.append(...c), e => console.error(e));
  return [
    cover('header.hero.tall', null, first?.photoId ?? (ch.head ? '' : trip.cover),
      h('div.hero-text', null, ch.head && h('span.pill', null, t('Chapter {n}', { n: number })), h('h1.serif', null, name(ch)), ch.head?.text && h('p', null, ch.head.text))),
    h('div.guide-wrap', null, body, first && (first.title || first.credit) && h('p.photo-note', null, `${t('Cover photo')}: `, [first.title, first.credit].filter(Boolean).join(' · ')),
      h('div.chapter-nav', null, n > 0 && btn([icon('back'), name(list[n - 1])], () => open(n - 1)), h('span.grow'), n < list.length - 1 && btn([name(list[n + 1]), icon('next')], () => open(n + 1), 'primary'))),
  ];
}
