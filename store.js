// Where records live. Three homes, one document shape (collection / id -> plain object):
//   sample  - generated below, kept in this browser
//   device  - your own stand, kept in this browser (when the page is hosted somewhere without a shared database)
//   shared  - your own stand, in the artifact's database, live on every signed-in device
const COLS = ['config', 'items', 'ledger', 'events', 'orders'];
const blank = () => Object.fromEntries(COLS.map(c => [c, {}]));

const Local = (() => {
  let opening;
  const open = () => opening ??= new Promise((ok, no) => {
    const r = indexedDB.open('snack-stand', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((ok, no) => {
      const tx = db.transaction('docs', mode), req = fn(tx.objectStore('docs'));
      tx.oncomplete = () => ok(req?.result); tx.onerror = tx.onabort = () => no(tx.error);
    });
  };
  const range = home => IDBKeyRange.bound(home + '/', home + '/\uffff');
  return {
    async load(home) {
      const db = await open(), out = blank();
      let n = 0;
      await new Promise((ok, no) => {
        const r = db.transaction('docs').objectStore('docs').openCursor(range(home));
        r.onsuccess = () => { const c = r.result; if (!c) return ok(); const [, col, id] = c.key.split('/'); if (out[col]) { out[col][id] = c.value; n++; } c.continue(); };
        r.onerror = () => no(r.error);
      });
      return n ? out : null;
    },
    write: (home, col, id, doc) => run('readwrite', s => doc ? s.put(doc, `${home}/${col}/${id}`) : s.delete(`${home}/${col}/${id}`)),
    clear: home => run('readwrite', s => s.delete(range(home)))
  };
})();

const DEFAULTS = {
  name: 'Snack Stand', brand: '#d3202a', ground: '#ffcb3d', currency: 'USD', url: '',
  stands: [{ id: 'main', name: 'Main stand' }], cats: ['Food', 'Drinks', 'Snacks'], fields: [],
  cover: 7, service: 90
};

function sampleData() {
  const E = Engine, today = E.dayKey(Date.now()), S = blank();
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  S.config.main = {
    ...DEFAULTS, name: 'Maple Field Snack Stand',
    stands: [{ id: 'gym', name: 'Gym stand' }, { id: 'field', name: 'Ballfield stand' }, { id: 'store', name: 'Storeroom' }],
    cats: ['Hot food', 'Drinks', 'Snacks', 'Frozen'],
    fields: [{ id: 'allergens', name: 'Allergens', type: 'text' }, { id: 'bestby', name: 'Best by', type: 'date' }]
  };
  // id, name, category, price, cost, unit, pack, reorder point, lead days, supplier, usual per day, stock [gym, field, store], allergens, best by in days
  const rows = [
    ['hotdog', 'Hot dog', 'Hot food', 3, 0.92, 'each', 48, 40, 2, 'County Food Supply', 22, [31, 18, 96], 'Wheat, soy', 18],
    ['pizza', 'Pizza slice', 'Hot food', 3.5, 1.35, 'slice', 32, 32, 1, 'County Food Supply', 17, [14, 0, 32], 'Wheat, milk', 6],
    ['nachos', 'Nachos', 'Hot food', 4, 1.1, 'tray', 30, 30, 2, 'County Food Supply', 13, [22, 16, 120], 'Milk', 60],
    ['pretzel', 'Soft pretzel', 'Hot food', 2.5, 0.68, 'each', 50, 30, 2, 'County Food Supply', 11, [9, 6, 0], 'Wheat', 25],
    ['cocoa', 'Hot cocoa', 'Drinks', 2, 0.41, 'cup', 50, 40, 3, 'Warehouse club', 14, [38, 22, 150], 'Milk', 200],
    ['water', 'Bottled water', 'Drinks', 1.5, 0.19, 'bottle', 40, 80, 1, 'Warehouse club', 34, [44, 52, 280], '', 400],
    ['sport', 'Sports drink', 'Drinks', 2.5, 0.82, 'bottle', 24, 48, 1, 'Warehouse club', 24, [16, 11, 24], '', 180],
    ['soda', 'Fountain soda', 'Drinks', 2, 0.34, 'cup', 100, 60, 3, 'Warehouse club', 26, [80, 65, 200], '', 120],
    ['popcorn', 'Popcorn', 'Snacks', 2, 0.28, 'box', 100, 50, 3, 'Warehouse club', 28, [72, 48, 250], '', 90],
    ['chips', 'Chips', 'Snacks', 1.5, 0.46, 'bag', 50, 40, 1, 'Warehouse club', 19, [27, 24, 150], 'Milk', 75],
    ['candy', 'Taffy', 'Snacks', 1, 0.3, 'each', 60, 30, 1, 'Warehouse club', 12, [40, 26, 60], '', 300],
    ['icepop', 'Ice pop', 'Frozen', 1.25, 0.24, 'each', 72, 24, 2, 'County Food Supply', 8, [0, 0, 0], '', 240]
  ];
  const start = +E.toDate(E.addDays(today, -70));
  rows.forEach(([id, name, cat, price, cost, unit, pack, min, lead, supplier, , , allergens, bb], n) => S.items[id] = {
    name, cat, cost, unit, pack, min, lead, supplier, art: id, n, off: false, tags: [], barcode: '', guess: 0,
    custom: { allergens, bestby: E.addDays(today, bb) }, prices: [{ from: start, price }]
  });
  S.items.hotdog.tags = ['04A2B91C5E6680']; S.items.water.barcode = '012345678905';
  S.items.nachos.prices.push({ from: +E.toDate(E.addDays(today, -30)) , price: 4 }); S.items.nachos.prices[0].price = 3.5;

  const next = (wd, from) => { let d = from; while (E.weekday(d) !== wd) d = E.addDays(d, 1); return d; };
  const tue = next(2, E.addDays(today, 4)), sat = next(6, E.addDays(today, 1));
  S.events.ev1 = { date: tue, name: 'Home game', x: 1.4, cat: '' };
  S.events.ev2 = { date: E.addDays(sat, 7), name: 'Youth tournament', x: 1.9, cat: '' };
  S.events.ev3 = { date: E.addDays(sat, -14), name: 'Field day', x: 1.7, cat: '' };
  const cal = Object.values(S.events), wf = [0, 0.55, 0.8, 0.65, 0.95, 1.55, 1.95];
  for (let n = 63; n > 0; n--) {
    const d = E.addDays(today, -n), w = wf[E.weekday(d)];
    if (!w) continue;
    const mood = 0.88 + rnd() * 0.24, ev = [];
    for (const [id, , cat, , , , , , , , base] of rows) {
      const drift = id === 'sport' || id === 'cocoa' ? 1 + (63 - n) / 180 : 1;
      const q = Math.round(base * w * mood * drift * E.lift(cal, d, cat) * (0.84 + rnd() * 0.32));
      const g = Math.round(q * 0.58), t = +E.toDate(d) + 5 * 36e5;
      for (const [l, k] of [['gym', g], ['field', q - g]]) if (k > 0)
        ev.push({ id: `h${n}${id}${l}`, t, k: 'sale', i: id, l, q: k, p: E.priceAt(S.items[id], t) });
    }
    S.ledger[`${d}~sample`] = { events: ev };
  }
  const t0 = +E.toDate(today) - 12 * 36e5 + 1000;
  S.ledger[`${today}~sample`] = { events: rows.flatMap(r => ['gym', 'field', 'store'].map((l, n) => ({ id: 'c' + r[0] + l, t: t0, k: 'count', i: r[0], l, q: r[11][n] }))) };
  S.config.sample = { day: today };
  return S;
}

// A sample left for weeks keeps your edits but moves forward in whole weeks, so it still looks current.
function refreshSample(S) {
  const E = Engine, was = S.config.sample?.day; if (!was) return S;
  const n = Math.floor(E.daysBetween(was, E.dayKey(Date.now())) / 7) * 7; if (n < 7) return S;
  const ms = t => { const d = new Date(t); d.setDate(d.getDate() + n); return +d; };
  for (const x of Object.values(S.ledger)) x.events = x.events.map(e => ({ ...e, t: ms(e.t) }));
  for (const x of Object.values(S.events)) x.date = E.addDays(x.date, n);
  for (const x of Object.values(S.items)) x.prices = x.prices.map(p => ({ ...p, from: ms(p.from) }));
  S.config.sample.day = E.addDays(was, n);
  return S;
}
