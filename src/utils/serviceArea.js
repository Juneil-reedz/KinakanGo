// Service area: KinakanGO only delivers inside the Municipality of Bongao,
// Tawi-Tawi. Saved addresses have no map pin, so the check reads the written
// City / Municipality and Province. The 35 barangays of Bongao are accepted as
// the city too, since people often write their barangay there.
// The server (server/src/utils/serviceArea.js) enforces the same rules; this
// copy shows the message in the app before anything is sent. Keep both alike.

const BONGAO_BARANGAYS = [
  'Bongao Poblacion', 'Ipil', 'Kamagong', 'Karungdong', 'Lagasan', 'Lakit Lakit', 'Lamion',
  'Lapid Lapid', 'Lato Lato', 'Luuk Pandan', 'Luuk Tulay', 'Malassa', 'Mandulan', 'Masantong',
  'Montay Montay', 'Nalil', 'Pababag', 'Pag-asa', 'Pagasinan', 'Pagatpat', 'Pahut', 'Pakias',
  'Paniongan', 'Pasiagan', 'Sanga-Sanga', 'Silubog', 'Simandagit', 'Sumangat', 'Tarawakan',
  'Tongsinah', 'Tubig Basag', 'Tubig Tanah', 'Tubig-Boh', 'Tubig-Mampallam', 'Ungus-Ungus',
];

const OUTSIDE_MESSAGE =
  'Sorry, KinakanGO only delivers within the Municipality of Bongao, Tawi-Tawi. Please use an address in Bongao.';

// "Sanga-Sanga", "sanga sanga" and "SangaSanga" all read the same
const norm = (s) => ` ${String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;
const squash = (s) => norm(s).replace(/ /g, '');
const PLACES = ['bongao', ...BONGAO_BARANGAYS.map(b => norm(b).trim())];

// Does this text name Bongao or one of its barangays (as whole words)?
function mentionsBongao(text) {
  const t = norm(text), flat = squash(text);
  return PLACES.some(p => t.includes(` ${p} `) || (p.includes(' ') && flat.includes(p.replace(/ /g, ''))));
}

// null when the address is inside Bongao, otherwise the message to show.
// city / province may be empty: then the street address must name Bongao or a
// barangay of Bongao.
function outsideBongao({ address, city, province } = {}) {
  if (province && province.trim() && !squash(province).includes('tawitawi')) return OUTSIDE_MESSAGE;
  if (city && city.trim()) return mentionsBongao(city) ? null : OUTSIDE_MESSAGE;
  return mentionsBongao(address) ? null : OUTSIDE_MESSAGE;
}

export { outsideBongao, mentionsBongao, OUTSIDE_MESSAGE, BONGAO_BARANGAYS };
