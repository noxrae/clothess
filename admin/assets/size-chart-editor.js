/* ------------------------------------------------------------------
   Size chart editor, shared by Settings (the shop-wide default) and
   each product.

   The admin almost certainly has these measurements in a spreadsheet
   or a WhatsApp message from their tailor, so the editor takes rows as
   plain lines — one size per line, values separated by a comma or a
   tab. Pasting a block straight out of Excel works, because Excel
   copies tab-separated text.

   A live preview sits underneath, drawn exactly as the shopper will
   see it, so a mistake is visible before it is saved rather than after
   a customer has ordered the wrong size.
------------------------------------------------------------------- */
import { el } from './shell.js';

const splitCells = (line) => line.split(/\t|,/).map((s) => s.trim());

export function chartToText(chart) {
  if (!chart || !Array.isArray(chart.rows)) return '';
  return chart.rows
    .map((r) => (Array.isArray(r) ? r : []).join(', '))
    .join('\n');
}

export function columnsToText(chart) {
  if (!chart || !Array.isArray(chart.columns)) return '';
  return chart.columns.join(', ');
}

/**
 * Builds the editor.
 * Returns { node, read, isEmpty } — `read()` gives the jsonb value to
 * save, and is null when the admin has left it blank.
 */
export function sizeChartEditor(chart) {
  const c = chart || {};

  const unit = el('select', {},
    el('option', { value: 'in', ...(c.unit !== 'cm' ? { selected: true } : {}) }, 'Inches'),
    el('option', { value: 'cm', ...(c.unit === 'cm' ? { selected: true } : {}) }, 'Centimetres'));

  const columns = el('input', {
    type: 'text',
    value: columnsToText(c) || 'Size, Chest, Length',
    placeholder: 'Size, Chest, Length'
  });

  const rows = el('textarea', { rows: '7', spellcheck: 'false' });
  rows.value = chartToText(c);
  rows.placeholder = 'S, 38, 27\nM, 40, 28\nL, 42, 29';

  const note = el('textarea', { rows: '2', maxlength: '300' });
  note.value = c.note || '';

  const preview = el('div', { style: 'overflow:auto' });

  function read() {
    const cols = splitCells(columns.value).filter(Boolean);
    const body = rows.value.split('\n')
      .map((l) => splitCells(l))
      .filter((cells) => cells.some((x) => x !== ''));

    if (!cols.length || !body.length) return null;

    /* Pad or trim every row to the number of columns, so the table can
       never come out ragged on the website however it was typed. */
    const tidy = body.map((cells) => {
      const out = cols.map((_, i) => (cells[i] == null ? '' : cells[i]));
      return out;
    });

    return {
      unit: unit.value,
      columns: cols,
      rows: tidy,
      note: note.value.trim()
    };
  }

  function drawPreview() {
    const v = read();
    if (!v) {
      preview.replaceChildren(el('p', { class: 'hint', style: 'margin:0' },
        'Fill in the columns and at least one row, and the table the shopper sees appears here.'));
      return;
    }
    preview.replaceChildren(
      el('table', { class: 'sizechart-prev' },
        el('thead', {}, el('tr', {}, v.columns.map((h) => el('th', {}, h)))),
        el('tbody', {}, v.rows.map((r) => el('tr', {}, r.map((x) => el('td', {}, x)))))),
      el('p', { class: 'hint', style: 'margin:8px 0 0' },
        `Measurements in ${v.unit === 'cm' ? 'centimetres' : 'inches'}.` +
        (v.note ? ' ' + v.note : '')));
  }

  [unit, columns, rows, note].forEach((f) => {
    f.addEventListener('input', drawPreview);
    f.addEventListener('change', drawPreview);
  });
  drawPreview();

  const node = el('div', {},
    el('div', { class: 'row' },
      el('div', { class: 'field' }, el('label', {}, 'Measured in'), unit),
      el('div', { class: 'field' }, el('label', {}, 'Columns'), columns,
        el('span', { class: 'hint' }, 'Separated by commas. The first column is the size name.'))),
    el('div', { class: 'field' }, el('label', {}, 'Rows'), rows,
      el('span', { class: 'hint' },
        'One size per line. Separate the values with commas, or paste a block straight out of a spreadsheet.')),
    el('div', { class: 'field' }, el('label', {}, 'Note under the table'), note,
      el('span', { class: 'hint' }, 'For example: measured flat, across the chest, with the garment buttoned.')),
    el('div', { class: 'field' }, el('label', {}, 'What the shopper sees'), preview));

  return { node, read, isEmpty: () => read() == null };
}
