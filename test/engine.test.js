const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../engine.js');
const at = (d, h = 12) => +E.toDate(d) + (h - 12) * 36e5;

test('stock: receive, sell, return, waste, move; a count resets the level', () => {
  const ev = [
    { t: 1, k: 'in', i: 'a', l: 'S', q: 50 }, { t: 2, k: 'move', i: 'a', l: 'S', to: 'G', q: 20 },
    { t: 3, k: 'sale', i: 'a', l: 'G', q: 5 }, { t: 4, k: 'sale', i: 'a', l: 'G', q: -1 },
    { t: 5, k: 'waste', i: 'a', l: 'G', q: 2 }, { t: 6, k: 'hist', i: 'a', l: 'G', q: 99 }];
  assert.deepEqual(E.stock(ev), { a: { S: 30, G: 14 } });
  assert.equal(E.stock([{ t: 9, k: 'sale', i: 'a', l: 'G', q: 3 }, { t: 8, k: 'count', i: 'a', l: 'G', q: 10 }, ...ev]).a.G, 7);
});

test('prices: a scheduled price waits for its date; rounding', () => {
  const it = { prices: [{ from: 200, price: 3 }, { from: 0, price: 2 }] };
  assert.equal(E.priceAt(it, 199), 2); assert.equal(E.priceAt(it, 200), 3);
  assert.equal(E.reprice(2, { mode: 'pct', amount: 10, step: 0.25 }), 2.25);
  assert.equal(E.reprice(1, { mode: 'add', amount: -5, step: 0.05 }), 0);
  assert.equal(E.reprice(9, { mode: 'set', amount: 1.5, step: 0.25 }), 1.5);
});

const today = '2026-03-11'; // a Wednesday
function history(fn, n = 56) {
  const sold = {}, open = new Set();
  for (let i = n; i > 0; i--) { const d = E.addDays(today, -i), q = fn(d, E.weekday(d)); if (q != null) { sold[d] = q; open.add(d); } }
  return { sold, open };
}
test('forecast: learns weekdays, stays at zero on closed days, lifts for events', () => {
  const h = history((d, w) => w === 0 ? null : w === 6 ? 40 : 10);
  const f = E.forecast({ ...h, today, horizon: 7 }).days;
  const by = Object.fromEntries(f.map(x => [E.weekday(x.d), x.q]));
  assert.ok(by[6] > 34 && by[6] <= 40, `Saturday ${by[6]}`);
  assert.ok(by[3] >= 10 && by[3] < 12, `Wednesday ${by[3]}`);
  assert.equal(by[0], 0);
  const cal = [{ date: '2026-03-14', x: 2 }, { date: '2026-03-15', x: 1.5 }];
  const g = E.forecast({ ...h, cal, today, horizon: 7 }).days;
  assert.ok(Math.abs(g[3].q - 2 * f[3].q) < 1e-9);
  assert.ok(g[4].q > 0, 'an event opens a normally closed day');
});
test('forecast: a past event does not inflate the normal level', () => {
  const day = '2026-03-04', cal = [{ date: day, x: 3 }];
  const h = history(d => d === day ? 30 : 10);
  for (const x of E.forecast({ ...h, cal, today, horizon: 7 }).days) assert.ok(Math.abs(x.q - 10) < 0.01);
});
test('forecast: new items use the entered guess; steady demand backtests to zero miss', () => {
  const f = E.forecast({ sold: {}, open: new Set(), today, horizon: 3, guess: 6 });
  assert.equal(f.learned, false); assert.deepEqual(f.days.map(x => x.q), [6, 6, 6]);
  const b = E.backtest({ ...history(() => 10), today });
  assert.ok(b.miss < 0.01 && b.total === 140);
});
test('plan: covers need plus spare in whole packs, counts what is on order', () => {
  const days = Array.from({ length: 14 }, (_, n) => ({ d: E.addDays(today, n), q: 10, sd: 0 }));
  const p = E.plan({ days, onHand: 35, lead: 2, cover: 5, pack: 24 });
  assert.equal(p.short, 35); assert.equal(p.packs, 2); assert.equal(p.out, E.addDays(today, 3));
  assert.equal(E.plan({ days, onHand: 35, onOrder: 48, lead: 2, cover: 5, pack: 24 }).packs, 0);
});
test('days survive the clock change', () => assert.equal(E.addDays('2026-03-07', 2), '2026-03-09'));
test('CSV: quotes, dates, formula guard', () => {
  assert.deepEqual(E.parseCSV('a,"b, ""c"""\r\n1,2'), [['a', 'b, "c"'], ['1', '2']]);
  assert.equal(E.parseDay('3/9/26'), '2026-03-09'); assert.equal(E.parseDay('2026-02-31'), null);
  assert.equal(E.toCSV([['=1+1', -2]]), "'=1+1,-2");
});
