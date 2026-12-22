// Pure calculations: stock, prices, forecast, reorder plan. No DOM, so `node --test` can check it.
const Engine = (() => {
  const pad = n => String(n).padStart(2, '0');
  const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const toDate = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const addDays = (key, n) => { const d = toDate(key); d.setDate(d.getDate() + n); return dayKey(d); };
  const weekday = key => toDate(key).getDay();
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);

  // Movement kinds: sale (negative qty = return), in, waste, move (l -> to), count (sets the level), hist (imported sales, no stock effect)
  function stock(events) {
    const s = {}, add = (i, l, q) => { (s[i] ??= {})[l] = (s[i][l] || 0) + q; };
    for (const e of [...events].sort((a, b) => a.t - b.t)) {
      if (e.k === 'count') (s[e.i] ??= {})[e.l] = e.q;
      else if (e.k === 'in') add(e.i, e.l, e.q);
      else if (e.k === 'sale' || e.k === 'waste') add(e.i, e.l, -e.q);
      else if (e.k === 'move') { add(e.i, e.l, -e.q); add(e.i, e.to, e.q); }
    }
    return s;
  }

  // -> { items: {itemId: {day: qty}}, open: Set(days with any sale) }
  function sales(events, loc) {
    const items = {}, open = new Set();
    for (const e of events) {
      if (e.k !== 'sale' && e.k !== 'hist') continue;
      const d = dayKey(e.t);
      open.add(d);
      if (loc && e.l !== loc) continue;
      const m = items[e.i] ??= {};
      m[d] = (m[d] || 0) + e.q;
    }
    return { items, open };
  }

  const priceAt = (item, t = Date.now()) => {
    let best = null;
    for (const p of item.prices || []) if (p.from <= t && (!best || p.from >= best.from)) best = p;
    return best ? best.price : 0;
  };
  const roundTo = (v, step) => Math.max(0, Math.round(Math.round((v + 1e-9) / step) * step * 100) / 100);
  const reprice = (price, { mode, amount, step }) =>
    roundTo(mode === 'pct' ? price * (1 + amount / 100) : mode === 'add' ? price + amount : amount, step || 0.01);

  const lift = (cal, day, cat) => cal.reduce((x, e) => e.date === day && (!e.cat || e.cat === cat) ? x * e.x : x, 1);

  // Daily demand for one item from `today`, for `horizon` days. Uses only sales before `today`.
  function forecast({ sold = {}, open, cal = [], cat, today, horizon, guess = 0, weeks = 8 }) {
    const first = Object.keys(sold).sort()[0];
    const from = addDays(today, -7 * weeks);
    const obs = [];
    for (const d of open) if (d < today && d >= from && first && d >= first)
      obs.push({ d, wd: weekday(d), y: Math.max(0, sold[d] || 0) / lift(cal, d, cat), w: 0.88 ** (daysBetween(d, today) / 7) });
    const recentOpen = new Set([...open].filter(d => d < today && d >= addDays(today, -28)).map(weekday));
    const spans = [...open].filter(d => d < today).sort()[0];
    const knowsWeek = spans && daysBetween(spans, today) >= 14;
    const learned = obs.length >= 5;
    const sw = obs.reduce((a, o) => a + o.w, 0);
    const mean = learned ? obs.reduce((a, o) => a + o.w * o.y, 0) / sw : guess;
    // Weekday level, pulled toward the overall mean when that weekday has little history
    const level = wd => {
      if (!learned) return mean;
      let a = mean * 0.5, b = 0.5;
      for (const o of obs) if (o.wd === wd) { a += o.w * o.y; b += o.w; }
      return a / b;
    };
    const lv = [0, 1, 2, 3, 4, 5, 6].map(level);
    // Damped trend: last two weeks against the two before, weekday effects removed
    let trend = 1;
    if (learned) {
      const ratio = (a, b) => {
        const s = obs.filter(o => o.d >= addDays(today, a) && o.d < addDays(today, b));
        const e = s.reduce((x, o) => x + lv[o.wd], 0);
        return s.length >= 4 && e ? s.reduce((x, o) => x + o.y, 0) / e : null;
      };
      const now = ratio(-14, 0), was = ratio(-28, -14);
      if (now && was) trend = Math.min(1.25, Math.max(0.8, Math.sqrt(now / was)));
    }
    let rel = 0.45;
    if (learned) {
      const e = obs.reduce((a, o) => a + o.w * (o.y - lv[o.wd]) ** 2, 0) / sw;
      rel = mean ? Math.sqrt(e) / mean : 0;
    }
    const days = [];
    for (let n = 0; n < horizon; n++) {
      const d = addDays(today, n), wd = weekday(d), x = lift(cal, d, cat);
      const event = cal.some(e => e.date === d);
      const closed = knowsWeek && !recentOpen.has(wd);
      const q = closed ? (event ? mean * x : 0) : lv[wd] * trend * x;
      const sd = q ? Math.max(Math.sqrt(q), rel * q) : 0;
      days.push({ d, q, sd, lo: Math.max(0, q - 1.28 * sd), hi: q + 1.28 * sd });
    }
    return { days, trend, learned, openDays: obs.length };
  }

  // How far off the method would have been over the last `n` days, using only what was known before them
  function backtest(args, n = 14) {
    const start = addDays(args.today, -n);
    const f = forecast({ ...args, today: start, horizon: n });
    let miss = 0, total = 0;
    if (f.learned) for (const x of f.days) if (args.open.has(x.d)) {
      const y = args.sold?.[x.d] || 0;
      miss += Math.abs(y - x.q); total += y;
    }
    return { miss, total };
  }

  const Z = { 80: 0.84, 90: 1.28, 95: 1.64, 99: 2.33 };
  function plan({ days, onHand, onOrder = 0, lead = 2, cover = 7, service = 90, pack = 1, min = 0 }) {
    const span = days.slice(0, Math.max(1, lead + cover));
    const need = span.reduce((a, x) => a + x.q, 0);
    const spare = (Z[service] || 1.28) * Math.sqrt(span.reduce((a, x) => a + x.sd ** 2, 0));
    const have = Math.max(0, onHand) + onOrder;
    const short = Math.max(need + spare - have, min - have, 0);
    let left = Math.max(0, onHand), out = null;
    if (left <= 0) out = days[0]?.d ?? null;
    else for (const x of days) { left -= x.q; if (left < 0) { out = x.d; break; } }
    return { need, spare, short, packs: short > 0.5 ? Math.ceil(short / Math.max(1, pack) - 1e-9) : 0, out };
  }

  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',' || c === '\t') { row.push(cell.trim()); cell = ''; }
      else if (c === '\n') { row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    row.push(cell.trim()); if (row.some(Boolean)) rows.push(row);
    return rows;
  }
  const toCSV = rows => rows.map(r => r.map(v => {
    let s = String(v ?? '');
    if (typeof v !== 'number' && /^[=+\-@\t]/.test(s)) s = "'" + s; // keep spreadsheets from running it as a formula
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
  function parseDay(s) {
    let y, m, d, r;
    if ((r = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) [, y, m, d] = r.map(Number);
    else if ((r = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(s))) { [, m, d, y] = r.map(Number); if (y < 100) y += 2000; }
    else return null;
    const x = new Date(y, m - 1, d, 12);
    return x.getMonth() === m - 1 && x.getDate() === d ? dayKey(x) : null;
  }

  return { dayKey, toDate, addDays, weekday, daysBetween, stock, sales, priceAt, roundTo, reprice, lift, forecast, backtest, plan, parseCSV, toCSV, parseDay };
})();
if (typeof module !== 'undefined') module.exports = Engine;
