/* ------------------------------------------------------------------
   Size guide on the product page.

   The commonest reason a garment comes back is that it did not fit,
   and the cheapest return is the one that never happens. So the chart
   sits next to the size buttons, not three clicks away in a policy
   page.

   The product's own chart wins. Where the admin has not filled one in,
   the shop-wide default is used, so a new product is never shown
   without measurements. If neither exists, no button appears at all —
   an empty size guide is worse than none.

   Everything from the database goes in through textContent. An admin
   typing an angle bracket into a measurement cannot produce markup.
------------------------------------------------------------------- */
import { sizeCharts } from './db.js';
import { h } from './dom.js';

/* The shop-wide default is the same on every product, so it is
   fetched once per page rather than once per call. */
let fallbackPromise = null;
const fallback = () => {
  if (!fallbackPromise) fallbackPromise = sizeCharts.fallback().catch(() => null);
  return fallbackPromise;
};

export function isUsableChart(c) {
  return !!c
    && Array.isArray(c.columns) && c.columns.length > 0
    && Array.isArray(c.rows) && c.rows.length > 0;
}

const UNIT_WORD = { in: 'inches', cm: 'centimetres' };

export function chartTable(chart) {
  const table = h('table', 'sizechart');

  const thead = h('thead');
  const hr = h('tr');
  chart.columns.forEach((c) => hr.append(h('th', null, String(c), { scope: 'col' })));
  thead.append(hr);
  table.append(thead);

  const tbody = h('tbody');
  chart.rows.forEach((row) => {
    const tr = h('tr');
    const cells = Array.isArray(row) ? row : [];
    chart.columns.forEach((_, i) => {
      const value = cells[i] == null ? '' : String(cells[i]);
      /* The first column is the size name, so it labels its row. */
      tr.append(i === 0
        ? h('th', null, value, { scope: 'row' })
        : h('td', null, value));
    });
    tbody.append(tr);
  });
  table.append(tbody);

  return table;
}

/**
 * Adds a "Size guide" button after `host`, if there is a chart to show.
 * Never throws and never blocks the page: a missing chart simply means
 * no button.
 */
export async function mountSizeGuide(host, product) {
  if (!host) return;

  let chart = product && product.size_chart;
  if (!isUsableChart(chart)) chart = await fallback();
  if (!isUsableChart(chart)) return;

  const btn = h('button', 'pdp__guide', 'Size guide', { type: 'button' });
  host.insertAdjacentElement('afterend', btn);

  let dlg = null;

  btn.addEventListener('click', () => {
    if (!dlg) {
      dlg = h('dialog', 'sizechart__dlg', null, { 'aria-label': 'Size guide' });

      const head = h('div', 'sizechart__head');
      head.append(h('h2', null, 'Size guide'));
      const close = h('button', 'sizechart__close', '×',
        { type: 'button', 'aria-label': 'Close size guide' });
      head.append(close);
      dlg.append(head);

      dlg.append(chartTable(chart));

      const unit = UNIT_WORD[chart.unit] || chart.unit;
      if (unit) dlg.append(h('p', 'sizechart__note', `Measurements in ${unit}.`));
      if (chart.note) dlg.append(h('p', 'sizechart__note', String(chart.note)));

      close.addEventListener('click', () => dlg.close());
      /* Clicking the backdrop closes it, the way every other dialog on
         the site behaves. */
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
      document.body.append(dlg);
    }
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  });
}
