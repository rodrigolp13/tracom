// Backups, Excel, KML/KMZ and photos.
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate/fflate.js';
import { cleanTrip, photoIds, uid, validPoint } from './core.js';
import { getPhoto } from './store.js';

const MAX_UNZIPPED = 300e6;
// Checks sizes before unpacking, so a small hostile file cannot fill the memory.
function safeUnzip(bytes, want = () => true) {
  let total = 0;
  return unzipSync(bytes, { filter: f => {
    if (!want(f.name)) return false;
    total += f.originalSize;
    if (total > MAX_UNZIPPED) throw new Error('too-big');
    return true;
  } });
}
async function readFile(file) {
  if (file.size > MAX_UNZIPPED) throw new Error('too-big');
  return new Uint8Array(await file.arrayBuffer());
}

export const fileName = s => (s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'trip').slice(0, 60);

// Returns false when the user cancels the share sheet (iPhone).
export async function saveFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  const ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

// ---------- backup ----------
export async function makeBackup(trips) {
  const out = { 'trips.json': strToU8(JSON.stringify({ format: 'travelcompanion', version: 1, trips })) };
  for (const t of trips) for (const id of photoIds(t)) {
    const blob = await getPhoto(id);
    if (blob) out[`photos/${id}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  }
  return new Blob([zipSync(out)], { type: 'application/zip' });
}

// -> [{ trip, photos: [{ id, blob }] }]
export async function readBackup(file) {
  let files, data;
  try {
    files = safeUnzip(await readFile(file), n => n === 'trips.json' || n.startsWith('photos/'));
    data = JSON.parse(strFromU8(files['trips.json']));
  } catch (e) { throw e.message === 'too-big' ? e : new Error('bad-file'); }
  if (data?.format !== 'travelcompanion' || !Array.isArray(data.trips)) throw new Error('bad-file');
  if (data.version !== 1) throw new Error('newer-file');
  const trips = data.trips.map(cleanTrip);
  if (!trips.length || trips.includes(null)) throw new Error('bad-file');
  return trips.map(trip => ({ trip, photos: photoIds(trip).filter(id => files[`photos/${id}`]).map(id => ({ id, blob: new Blob([files[`photos/${id}`]], { type: 'image/jpeg' }) })) }));
}

// ---------- photos ----------
// Redrawing shrinks the photo and drops hidden data such as where it was taken.
export async function shrinkPhoto(file, max = 1600) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.84));
  if (!blob) throw new Error('photo');
  return { id: uid(), blob };
}

// ---------- KML / KMZ ----------
// -> { places, lines, skipped, linked }
export async function readMap(file) {
  let bytes = await readFile(file);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = safeUnzip(bytes, n => /\.kml$/i.test(n));
    const name = Object.keys(files).sort((a, b) => (b === 'doc.kml') - (a === 'doc.kml'))[0];
    if (!name) throw new Error('bad-file');
    bytes = files[name];
  }
  const doc = new DOMParser().parseFromString(strFromU8(bytes), 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'kml') throw new Error('bad-file');
  const all = (el, tag) => [...el.getElementsByTagNameNS('*', tag)];
  const child = (el, tag) => [...el.children].find(c => c.localName === tag)?.textContent.trim() ?? '';
  const coords = el => child(el, 'coordinates').split(/\s+/).map(c => c.split(',').map(Number)).filter(c => validPoint(c[1], c[0]));
  const places = [], lines = [];
  let skipped = 0;
  for (const m of all(doc, 'Placemark')) {
    const name = child(m, 'name') || '—';
    const folder = m.parentElement?.localName === 'Folder' ? child(m.parentElement, 'name') : '';
    // descriptions may hold HTML: keep only their text
    const notes = new DOMParser().parseFromString(child(m, 'description').replace(/<br\s*\/?>/gi, '\n'), 'text/html').body.textContent.trim();
    let used = false;
    for (const p of all(m, 'Point')) for (const [lng, lat] of coords(p).slice(0, 1)) { places.push({ id: uid(), name, lat, lng, group: folder, notes, stageId: '' }); used = true; }
    for (const l of all(m, 'LineString')) { const c = coords(l); if (c.length > 1) { lines.push({ id: uid(), name, coords: c.map(x => [x[0], x[1]]) }); used = true; } }
    if (!used) skipped++;
  }
  return { places, lines, skipped, linked: all(doc, 'NetworkLink').length > 0 };
}

// ---------- Excel ----------
// sheets: [{ name, widths, rows }]. A cell is text, a number, { date } or { money, decimals }; row 1 is the header.
export function makeXlsx(sheets) {
  const esc = s => String(s).replace(/[^\t\n\r -퟿-�\u{10000}-\u{10ffff}]/gu, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const col = i => (i >= 26 ? col(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
  const used = new Set();
  const names = sheets.map(s => {
    const base = s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) || 'Sheet';
    let n = base, k = 2;
    while (used.has(n.toLowerCase())) n = `${base} ${k++}`;
    used.add(n.toLowerCase());
    return n;
  });
  const cell = (v, r, c) => {
    const ref = col(c) + (r + 1);
    if (v == null || v === '') return '';
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    if (typeof v === 'object' && 'money' in v) return v.money == null ? '' : `<c r="${ref}" s="${{ 0: 3, 3: 5 }[v.decimals] ?? 4}"><v>${v.money / 10 ** v.decimals}</v></c>`;
    if (typeof v === 'object') return v.date ? `<c r="${ref}" s="2"><v>${Date.parse(v.date + 'T00:00:00Z') / 864e5 + 25569}</v></c>` : '';
    return `<c r="${ref}" t="inlineStr"${r === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(v).slice(0, 32000)}</t></is></c>`;
  };
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006', ct = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const files = {
    '[Content_Types].xml': `<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${ct}.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${ns}"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="#,##0.000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF12324A"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, y, x)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  });
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(head + v)])));
  return new Blob([zip], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
