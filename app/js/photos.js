// Showing stored photos, and trip cover photos.
import { h, svg } from './ui.js';
import { getPhoto } from './store.js';

const urls = new Map();
export async function photoUrl(id) {
  if (!urls.has(id)) { const blob = await getPhoto(id); if (!blob) return ''; if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob)); }
  return urls.get(id);
}
export function dropPhotoUrls() { for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); }

export const ternShape = () => svg('path', { class: 'tern', d: 'M-19 3C-12 1-8 1-4 2L-14-13C-5-9 2-5 6-1L14-14C14-8 12-3 9 1C14 1 17 3 18 5L24 6.500L18 8C10 11-2 11-8 7L-19 10L-13 6Z' });

// Photo behind `kids`. Without a photo it shows a sky with the tern's flight path.
export function cover(tag, props, photoId, ...kids) {
  const el = h(tag, props, kids);
  el.classList.add('cover');
  const sky = svg('svg', { class: 'cover-sky', viewBox: '0 0 390 280', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true' },
    svg('path', { class: 'cover-path', d: 'M-10 190C70 60 150 70 210 130S320 180 400 60' }), svg('g', { transform: 'translate(262 148) rotate(8) scale(1.9)' }, ternShape()));
  el.prepend(sky);
  const show = url => sky.replaceWith(h('img.cover-photo', { src: url, alt: '' }));
  if (photoId) { if (urls.has(photoId)) show(urls.get(photoId)); else photoUrl(photoId).then(u => u && show(u), console.error); }
  return el;
}
