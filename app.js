{
const E = Engine, $ = s => document.querySelector(s), DAY = 864e5;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rid = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');
const clone = x => JSON.parse(JSON.stringify(x)), num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const today = () => E.dayKey(Date.now());
const mem = { get(k) { try { return JSON.parse(localStorage.getItem('stand.' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('stand.' + k, JSON.stringify(v)); } catch {} } };
let sid; try { sid = sessionStorage.sid ||= rid(6); } catch { sid = rid(6); }
const framed = self !== top, inClaude = !!self.claude?.use;

let S = blank(), D, H = { kind: 'wait', manage: false }, schools = [], live = null, dbState = inClaude ? 'wait' : 'none', online = true, problem = '';
const ui = { view: 'stock', loc: mem.get('loc') || '', q: '', cat: '', low: false, item: '', bulk: { cat: '', mode: 'pct', amount: 5, step: 0.25, when: '' }, basket: {}, sellAt: '', scanDo: 'open', order: {}, dlg: null, picked: {}, sheet: 'small', showPrice: true };
const undo = [];

/* ---------- derived figures ---------- */
const cfg = () => ({ ...DEFAULTS, ...S.config.main });
const items = () => Object.entries(S.items).map(([id, x]) => ({ id, tags: [], prices: [], custom: {}, pack: 1, ...x })).sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9) || a.name.localeCompare(b.name));
const item = id => S.items[id] && { id, tags: [], prices: [], custom: {}, pack: 1, ...S.items[id] };
function compute() {
  const ev = Object.values(S.ledger).flatMap(d => d.events || []);
  D = { ev, stock: E.stock(ev), all: E.sales(ev), by: {}, fc: {}, plan: {} };
}
const salesFor = loc => loc ? D.by[loc] ??= E.sales(D.ev, loc) : D.all;
const args = (it, loc) => ({ sold: salesFor(loc).items[it.id], open: D.all.open, cal: Object.values(S.events), cat: it.cat, today: today(), guess: num(it.guess) });
const fc = (it, loc = '') => D.fc[it.id + '|' + loc] ??= E.forecast({ ...args(it, loc), horizon: 35 });
const qty = (id, loc = '') => { const s = D.stock[id] || {}; return loc ? s[loc] || 0 : cfg().stands.reduce((a, l) => a + (s[l.id] || 0), 0); };
const onOrder = id => Object.values(S.orders).reduce((a, o) => a + (o.status === 'open' ? o.lines.filter(l => l.i === id).reduce((x, l) => x + l.q, 0) : 0), 0);
function plan(it) {
  return D.plan[it.id] ??= (() => {
    const c = cfg(), days = fc(it).days.map(x => ({ ...x })), sold = D.all.items[it.id]?.[today()] || 0;
    days[0].q = Math.max(0, days[0].q - sold); // the rest of today
    return E.plan({ days, onHand: qty(it.id), onOrder: onOrder(it.id), lead: num(it.lead), cover: num(c.cover, 7), service: c.service, pack: num(it.pack, 1), min: num(it.min) });
  })();
}
const price = it => E.priceAt(it);
const money = (v, code = cfg().currency) => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(v); } catch { return (+v).toFixed(2); } };
const n0 = v => (Math.round(v * 10) / 10).toLocaleString();
const day = (k, o = { weekday: 'short', month: 'short', day: 'numeric' }) => E.toDate(k).toLocaleDateString(undefined, o);
const soon = k => { const n = E.daysBetween(today(), k); return n <= 0 ? 'today' : n === 1 ? 'tomorrow' : n < 7 ? day(k, { weekday: 'long' }) : day(k, { month: 'short', day: 'numeric' }); };
const stand = id => cfg().stands.find(s => s.id === id)?.name || 'Removed stand';
const units = (q, u) => `${n0(q)} ${u && u !== 'each' ? esc(u) + (Math.abs(q) === 1 || /s$/.test(u) ? '' : /x$|ch$|sh$/.test(u) ? 'es' : 's') : ''}`.trim();
function state(it) {
  const q = qty(it.id, ui.loc), p = plan(it);
  if (it.off) return ['', 'Off the menu', 0];
  if (q < 0) return ['bad', 'Count needed', 3];
  if (!q) return ['bad', ui.loc ? 'None here' : 'Sold out', 3];
  if (qty(it.id) <= num(it.min) || (p.out && E.daysBetween(today(), p.out) <= num(it.lead) + 1)) return ['warn', p.out ? `Runs out ${soon(p.out)}` : 'Running low', 2];
  return ['good', p.out ? `Lasts until ${soon(p.out)}` : 'Plenty', 1];
}
const pic = (it, cls = '') => { const src = photoSrc(it.photo) || Art.uri[it.art]; return src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy">` : `<span class="${cls} blankpic" aria-hidden="true">${esc((it.name || '?')[0].toUpperCase())}</span>`; };

/* ---------- saving ---------- */
const pend = new Map(), pendHome = () => H.kind === 'school' ? 'pend-' + H.school.id : null;
function overlay() { for (const p of pend.values()) p.doc ? S[p.col][p.id] = p.doc : delete S[p.col][p.id]; }
function save(col, id, doc) {
  if (H.kind === 'sample' || H.kind === 'device') return Local.write(H.kind, col, id, doc).catch(() => { problem = 'This browser is not keeping changes. They will be gone when you close the page.'; mode(); });
  const key = col + '/' + id, p = pend.get(key) || {};
  Object.assign(p, { col, id, doc, v: (p.v || 0) + 1 }); pend.set(key, p);
  if (pendHome()) Local.write(pendHome(), col, id, doc || { gone: true }).catch(() => {});
  if (!p.busy) push(key);
}
async function push(key) {
  const p = pend.get(key), h = H; if (!p) return; p.busy = true;
  for (let wait = 1500; ; wait = Math.min(wait * 2, 30000)) {
    if (h !== H) return;
    const v = p.v;
    try {
      await h.save(p.col, p.id, p.doc);
      if (h !== H) return;
      if (h.S) p.doc ? h.S[p.col][p.id] = p.doc : delete h.S[p.col][p.id];
      if (p.v !== v) { wait = 750; continue; }
      break;
    } catch (e) {
      if (h !== H) return;
      const no = e.code === '42501' || e.code === '23514' || ['invalid_argument', 'quota_exceeded', 'revoked', 'not_granted'].includes(e.code);
      if (no) { toast(e.code === 'quota_exceeded' ? 'Not saved: the storage for this stand is full.' : 'Not saved: your access does not allow that change.'); pend.delete(key); if (pendHome()) Local.write(pendHome(), p.col, p.id, null).catch(() => {}); return arrive(h.S); }
      p.stuck = true; mode();
      await new Promise(r => setTimeout(r, wait));
    }
  }
  pend.delete(key); if (pendHome()) Local.write(pendHome(), p.col, p.id, null).catch(() => {}); mode();
}
// changes: [[col, id, doc | null], ...]
function commit(label, changes, say = true) {
  const back = changes.map(([c, id]) => [c, id, S[c][id] ? clone(S[c][id]) : null]);
  for (const [c, id, doc] of changes) { doc ? S[c][id] = doc : delete S[c][id]; save(c, id, doc); }
  undo.push([label, back]); if (undo.length > 30) undo.shift();
  compute(); render(); if (say) toast(label, true);
}
function doUndo() {
  const u = undo.pop(); if (!u) return;
  for (const [c, id, doc] of u[1]) { doc ? S[c][id] = doc : delete S[c][id]; save(c, id, doc); }
  compute(); render(); toast('Undone: ' + u[0]);
}
// Each open tab writes only its own ledger pages, so two stands selling at once never overwrite each other.
function ledger(evs) {
  const base = `${today()}~${sid}~`; let n = 0;
  while ((S.ledger[base + n]?.events.length || 0) + evs.length > 300 && S.ledger[base + n]) n++;
  const t = Date.now();
  return ['ledger', base + n, { events: [...(S.ledger[base + n]?.events || []), ...evs.map((e, i) => ({ id: rid(8), t: t + i, ...e }))] }];
}
let tt; function toast(msg, u) {
  $('#toast').innerHTML = `<div><span>${esc(msg)}</span>${u ? '<button class="text" data-a="undo">Undo</button>' : ''}</div>`;
  if ($('#dlg').open) $('#dlg').append($('#toast')); else document.body.append($('#toast'));
  clearTimeout(tt); tt = setTimeout(() => $('#toast').innerHTML = '', 5000);
}

/* ---------- frame ---------- */
const VIEWS = { stock: vStock, sell: vSell, tags: vTags, forecast: vForecast, prices: vPrices, board: vBoard, setup: vSetup };
function keepFocus(root, fn) {
  const a = document.activeElement, id = root.contains(a) && a.id; let s; try { s = [a.selectionStart, a.selectionEnd]; } catch {}
  fn(); if (!id) return; const b = document.getElementById(id); if (!b) return; b.focus({ preventScroll: true });
  try { if (s[0] != null) b.setSelectionRange(...s); } catch {}
}
function render() {
  if (H.kind === 'wait') return;
  const c = cfg(), r = document.documentElement.style;
  const ink = h => { const [a, b, d] = [1, 3, 5].map(i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * a + .7152 * b + .0722 * d > .2 ? '#1d1716' : '#fff'; };
  for (const [k, v] of [['brand', c.brand], ['ground', c.ground]]) if (/^#[0-9a-f]{6}$/i.test(v)) { r.setProperty('--' + k, v); r.setProperty('--on-' + k, ink(v)); }
  $('#standName').textContent = c.name;
  if (ui.loc && !c.stands.some(s => s.id === ui.loc)) ui.loc = '';
  $('#loc').innerHTML = `<option value="">All stands</option>` + c.stands.map(s => `<option value="${esc(s.id)}" ${s.id === ui.loc ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  document.querySelectorAll('nav a').forEach(a => a.hash === '#' + ui.view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  const cur = $('nav [aria-current]'), nav = $('nav'); if (cur) nav.scrollLeft = cur.offsetLeft - nav.clientWidth / 2 + cur.offsetWidth / 2;
  $('#undo').disabled = !undo.length; mode();
  keepFocus($('#view'), () => { $('#view').innerHTML = S.config.main ? VIEWS[ui.view]() : vFirst(); });
  if (ui.view === 'forecast' && S.config.main) chart();
  label($('#view'));
  if (ui.dlg?.type === 'item' && $('#dlg').open) item(ui.dlg.id) ? drawDlg() : closeDlg();
}
const label = root => root.querySelectorAll('.stack td').forEach(c => c.dataset.l = c.closest('table').rows[0].cells[c.cellIndex]?.textContent || '');
function mode() {
  const el = $('#mode'); let h = '';
  if (problem) h = esc(problem);
  else if (H.kind === 'sample') {
    h = `<span>Sample stand with made-up numbers. Try anything.</span>` + (inClaude
      ? dbState === 'ready' ? `<button class="go" data-a="start">Start my own stand</button>` : dbState === 'wait' ? '<span>Checking for saved data…</span>' : '<span>Shared saving is not available in this view.</span>'
      : Cloud.sb ? `<button class="go" data-a="auth">Sign in or join a school</button>` : `<button class="go" data-a="start">Start my own stand</button>`);
  } else if (H.kind === 'school' || H.kind === 'shared') {
    const stuck = [...pend.values()].filter(p => p.stuck).length;
    if (stuck) h = `No connection. ${stuck} change${stuck > 1 ? 's' : ''} kept here and will send by ${stuck > 1 ? 'themselves' : 'itself'}.`;
    else if (!online) h = 'Reconnecting. Other devices’ changes may be missing for a moment.';
    else if (H.kind === 'school') h = `${esc(H.school.name)}, signed in as ${esc(H.school.me)} (${H.manage ? 'manager' : 'staff'})`;
  }
  el.innerHTML = h;
}
function vFirst() {
  return H.manage ? `<div class="panel"><h2>Set up ${esc(H.school?.name || 'your stand')}</h2><p style="margin:8px 0 16px">Start from the 12 sample snacks and change what differs, or begin with nothing. Stock starts at zero either way.</p><div class="row"><button class="go" data-a="begin" data-v="items">Use the sample snack list</button><button data-a="begin" data-v="empty">Start empty</button></div></div>`
    : `<div class="panel"><h2>Nothing here yet</h2><p>Your school’s manager has not set up the stand. This page fills in by itself once they do.</p></div>`;
}

/* ---------- views ---------- */
const head = (t, p, right = '') => `<div class="head"><div><h2>${t}</h2><p>${p}</p></div>${right}</div>`;
const catChips = () => `<div class="chips"><button data-a="cat" data-v="" aria-pressed="${!ui.cat}">All</button>${cfg().cats.map(c => `<button data-a="cat" data-v="${esc(c)}" aria-pressed="${ui.cat === c}">${esc(c)}</button>`).join('')}</div>`;
const shown = () => items().filter(i => (!ui.cat || i.cat === ui.cat) && (!ui.q || [i.name, i.cat, i.supplier, i.barcode, ...Object.values(i.custom)].join(' ').toLowerCase().includes(ui.q.toLowerCase())));
const emptyCat = () => `<div class="panel"><h3>${items().length ? 'Nothing matches' : 'No items yet'}</h3><p>${items().length ? 'Clear the search or pick another category.' : 'Add your first snack to begin.'}</p></div>`;

function vStock() {
  const all = items().filter(i => !i.off), st = all.map(i => state(i)[2]), out = st.filter(x => x === 3).length, low = st.filter(x => x === 2).length;
  const list = shown().filter(i => !ui.low || state(i)[2] >= 2), value = all.reduce((a, i) => a + Math.max(0, qty(i.id, ui.loc)) * num(i.cost), 0);
  const buy = all.filter(i => plan(i).packs).length;
  return head(out || low ? `${[out && `${out} ${ui.loc ? 'missing here' : 'sold out'}`, low && `${low} running low`].filter(Boolean).join(', ')}` : 'Everything is stocked',
    `${ui.loc ? esc(stand(ui.loc)) : 'All stands'}: ${money(value)} of stock at cost. ${buy ? `<a href="#forecast" style="color:inherit;font-weight:800">${buy} item${buy > 1 ? 's' : ''} to buy</a>` : ''}`,
    H.manage ? '<button class="go" data-a="new">Add an item</button>' : '')
    + `<div class="bar"><input type="search" id="q" data-i="q" placeholder="Search items" aria-label="Search items" value="${esc(ui.q)}">${catChips()}<div class="chips"><button data-a="low" aria-pressed="${ui.low}">Needs attention</button></div></div>`
    + (list.length ? `<div class="cards">${list.map(i => {
      const q = qty(i.id, ui.loc), s = state(i), full = Math.max(num(i.min) * 3, plan(i).need + plan(i).spare, 1);
      return `<button class="card ${i.off ? 'off' : ''}" data-a="item" data-id="${esc(i.id)}">${pic(i, 'pic')}<span class="b"><b>${esc(i.name)}</b><span class="q num">${n0(q)} <small>${esc(i.unit && i.unit !== 'each' ? i.unit + ' ' : '')}at ${money(price(i))}</small></span><span class="lvl"><i style="width:${Math.min(100, Math.max(0, q / full * 100))}%"></i></span><span class="${s[0]}">${esc(s[1])}</span></span></button>`;
    }).join('')}</div>` : emptyCat());
}

const sellLoc = () => ui.loc || (cfg().stands.some(s => s.id === ui.sellAt) ? ui.sellAt : cfg().stands[0].id);
function vSell() {
  const loc = sellLoc(), b = Object.entries(ui.basket).filter(([id]) => item(id)), total = b.reduce((a, [id, q]) => a + q * price(item(id)), 0);
  const t0 = today(), mine = D.ev.filter(e => e.k === 'sale' && E.dayKey(e.t) === t0 && e.l === loc), taken = mine.reduce((a, e) => a + e.q * (e.p || 0), 0);
  return head('Sell', `${esc(stand(loc))} has taken ${money(taken)} today. Tap a snack, or scan it.`, ui.loc ? '' : `<label class="f">Selling from<select id="sellAt" data-i="sellAt">${cfg().stands.map(s => `<option value="${esc(s.id)}" ${s.id === loc ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`)
    + `<div class="bar">${catChips()}</div><div class="sellgrid"><div class="cards">${shown().filter(i => !i.off).map(i => {
      const q = qty(i.id, loc) - (ui.basket[i.id] || 0);
      return `<button class="card" data-a="add" data-id="${esc(i.id)}">${pic(i, 'pic')}${ui.basket[i.id] ? `<span class="badge">${ui.basket[i.id]}</span>` : ''}<span class="b"><b>${esc(i.name)}</b><span class="q">${money(price(i))}</span><span class="${q <= 0 ? 'bad' : 'soft'}">${q > 0 ? n0(q) + ' left here' : q ? 'Count needed' : 'None left here'}</span></span></button>`;
    }).join('') || emptyCat()}</div>
    <div class="panel basket ${b.length ? '' : 'none'}"><h3>This order</h3>${b.length ? `<ul>${b.map(([id, q]) => `<li><b>${esc(item(id).name)}</b><span class="step"><button data-a="less" data-id="${esc(id)}" aria-label="One less ${esc(item(id).name)}">−</button><output>${q}</output><button data-a="add" data-id="${esc(id)}" aria-label="One more ${esc(item(id).name)}">+</button></span><span class="num">${money(q * price(item(id)))}</span></li>`).join('')}</ul><div class="total"><span>Total</span><span class="num">${money(total)}</span></div><div class="row"><button class="go" style="flex:1" data-a="ring">Record sale</button><button data-a="clear">Clear</button></div>` : '<p>Tap a snack to start an order.</p>'}</div></div>`;
}

const base = () => cfg().url || (!framed && /^http/.test(location.protocol) ? location.href.split('#')[0] : CONFIG.sharedPage);
const linkFor = id => (base() || 'https://example.com/') + '#item-' + id;
function qrSvg(text) {
  const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges" role="img" aria-label="QR code"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path d="${d}"/></svg>`;
}
const canNFC = () => 'NDEFReader' in self && !framed;
function vTags() {
  const list = shown(), n = list.filter(i => ui.picked[i.id] !== false).length;
  return head('QR and NFC tags', 'Stick a label or NFC tag on a shelf, bin or case. Any phone camera, or a tap on the tag, opens that item here.', `<button class="hot" data-a="scan">Scan or tap</button>`)
    + `<div class="two" style="margin-bottom:18px"><div class="panel"><h3>Print labels</h3><p>Makes a letter-size picture of the ${n} label${n === 1 ? '' : 's'} ticked below. Print it at 100%.</p><div class="grid2" style="margin:14px 0"><label class="f">Label size<select id="sheet" data-i="sheet"><option value="small" ${ui.sheet === 'small' ? 'selected' : ''}>30 per page, 2⅝ × 1 in</option><option value="big" ${ui.sheet === 'big' ? 'selected' : ''}>6 per page, shelf cards</option></select></label><label class="c"><input type="checkbox" id="showPrice" data-i="showPrice" ${ui.showPrice ? 'checked' : ''}> Print the price</label></div><button class="go" data-a="labels" ${n ? '' : 'disabled'}>Download labels</button></div>
    <div class="panel"><h3>NFC tags</h3><p>${canNFC() ? 'This phone can write tags. Open an item and choose Write NFC tag.' : 'Two ways to use them on this device:'}</p>${canNFC() ? '' : `<ul style="margin:10px 0 0;padding-left:20px"><li><b>Existing tags or cards:</b> plug in a USB or Bluetooth NFC reader, open an item, choose Link a tag, then tap.</li><li><b>Blank stickers:</b> ${framed ? 'write the item’s link to the tag with any NFC writer app. Writing straight from the app needs the hosted version in Chrome on Android.' : 'open this page in Chrome on an Android phone and choose Write NFC tag.'}</li></ul>`}</div></div>`
    + `<div class="bar"><input type="search" id="q" data-i="q" placeholder="Search items" aria-label="Search items" value="${esc(ui.q)}">${catChips()}</div>`
    + (list.length ? `<div class="tags">${list.map(i => `<div class="tag">${qrSvg(linkFor(i.id))}<div><b>${esc(i.name)}</b><small>${i.tags.length ? `${i.tags.length} NFC tag${i.tags.length > 1 ? 's' : ''} linked` : 'No NFC tag'}</small><br><button class="text" data-a="item" data-id="${esc(i.id)}">Open</button></div><label class="c"><input type="checkbox" id="pk-${esc(i.id)}" data-i="pick" data-id="${esc(i.id)}" ${ui.picked[i.id] !== false ? 'checked' : ''}> Print this</label></div>`).join('')}</div>` : emptyCat());
}

function vForecast() {
  const all = items().filter(i => !i.off), buy = all.filter(i => plan(i).packs), it = item(ui.item), c = cfg();
  const cost = buy.reduce((a, i) => a + packsOf(i) * num(i.pack, 1) * num(i.cost), 0), first = buy.map(i => [plan(i).out, i]).filter(x => x[0]).sort((a, b) => a[0].localeCompare(b[0]))[0];
  const set = it ? [it] : all, f7 = set.reduce((a, i) => a + fc(i, ui.loc).days.slice(0, 7).reduce((x, d) => x + d.q, 0), 0);
  let l7 = 0; for (const i of set) for (let n = 1; n <= 7; n++) l7 += salesFor(ui.loc).items[i.id]?.[E.addDays(today(), -n)] || 0;
  const bt = set.map(i => E.backtest(args(i, ui.loc))).reduce((a, x) => ({ miss: a.miss + x.miss, total: a.total + x.total }), { miss: 0, total: 0 });
  const evs = Object.entries(S.events).filter(([, e]) => e.date >= today()).sort((a, b) => a[1].date.localeCompare(b[1].date)), open = Object.entries(S.orders).filter(([, o]) => o.status === 'open');
  const learned = set.some(i => fc(i, ui.loc).learned), sup = [...new Set(buy.map(i => i.supplier || 'No supplier'))];
  return head(buy.length ? `Buy ${buy.length} item${buy.length > 1 ? 's' : ''}${first ? `, ${esc(first[1].name.toLowerCase())} first` : ''}` : 'Nothing to buy right now', `Covers each item’s delivery time plus ${c.cover} days, with spare stock for busier days than expected.`)
    + `<div class="panel"><div class="row sp end"><h3>${it ? esc(it.name) : 'All items'}, ${ui.loc ? esc(stand(ui.loc)) : 'all stands'}</h3><label class="f" style="width:220px">Show<select id="fitem" data-i="item"><option value="">All items</option>${all.map(i => `<option value="${esc(i.id)}" ${i.id === ui.item ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select></label></div>
    <div class="figs"><div><strong>${n0(Math.round(f7))}</strong><span>expected in the next 7 days</span></div><div><strong>${n0(l7)}</strong><span>sold in the last 7</span></div>${bt.total ? `<div><strong>${Math.round(bt.miss / bt.total * 100)}%</strong><span>average daily miss, tested on the last 2 weeks</span></div>` : ''}</div>
    <div class="key"><span><i style="background:var(--s1)"></i>Sold</span><span><i style="background:var(--s2)"></i>Expected, with likely range</span><span>◆ Event</span></div><svg id="chart" role="img" aria-label="Daily units sold and expected"></svg>
    ${learned ? '' : '<p class="warn">Not enough sales yet. The forecast uses each item’s “usual sales per day” until there are 5 selling days.</p>'}
    <details><summary>See the daily numbers</summary><table><thead><tr><th>Day</th><th class="r">Expected</th><th class="r">Likely range</th></tr></thead><tbody>${series(14).slice(-14).map(x => `<tr><td>${day(x.d)}${x.ev ? `, ${esc(x.ev)}` : ''}</td><td class="r num">${Math.round(x.q)}</td><td class="r num">${Math.round(x.lo)} to ${Math.round(x.hi)}</td></tr>`).join('')}</tbody></table></details></div>`
    + (buy.length ? `<div class="panel"><div class="row sp"><h3>Buying list, about ${money(cost)}</h3><div class="row"><button data-a="copybuy">Copy list</button><button class="go" data-a="order">Mark as ordered</button></div></div>${sup.map(s => `<h4 style="margin:16px 0 4px">${esc(s)}</h4><table class="stack"><thead><tr><th>Item</th><th class="r">On hand</th><th class="r">Expected need</th><th>Runs out</th><th class="r">Cases to buy</th><th class="r">Cost</th></tr></thead><tbody>${buy.filter(i => (i.supplier || 'No supplier') === s).map(i => { const p = plan(i), k = packsOf(i); return `<tr><td><button class="who" data-a="item" data-id="${esc(i.id)}">${pic(i)}${esc(i.name)}</button></td><td class="r num">${n0(qty(i.id))}${onOrder(i.id) ? ` + ${n0(onOrder(i.id))} coming` : ''}</td><td class="r num">${n0(Math.ceil(p.need))} + ${n0(Math.ceil(p.spare))} spare</td><td class="${p.out && E.daysBetween(today(), p.out) <= num(i.lead) ? 'bad' : ''}">${p.out ? esc(soon(p.out)) : 'Not soon'}</td><td class="r"><input id="ok-${esc(i.id)}" type="number" min="0" step="1" inputmode="numeric" data-i="packs" data-id="${esc(i.id)}" value="${k}" aria-label="Cases of ${esc(i.name)}" style="width:84px"> <span class="small soft">of ${n0(num(i.pack, 1))}</span></td><td class="r num">${money(k * num(i.pack, 1) * num(i.cost))}</td></tr>`; }).join('')}</tbody></table>`).join('')}</div>` : '')
    + `<div class="two"><div class="panel gap"><div><h3>Games and events</h3><p>A busier or quieter day than usual changes the forecast for that date.</p></div>${evs.length ? `<table><tbody>${evs.map(([id, e]) => `<tr><td><b>${esc(e.name)}</b><br><span class="soft">${day(e.date)}${e.cat ? ', ' + esc(e.cat) : ''}</span></td><td class="r num">${Math.round(e.x * 100)}% of usual</td><td class="r"><button class="text" data-a="delev" data-id="${esc(id)}" aria-label="Remove ${esc(e.name)}">Remove</button></td></tr>`).join('')}</tbody></table>` : '<p class="soft">Nothing coming up.</p>'}
      <form data-f="event" class="grid2"><label class="f">Event<input id="evn" name="name" required maxlength="60" placeholder="Home game"></label><label class="f">Date<input id="evd" name="date" type="date" required min="${today()}"></label><label class="f">Sales compared with usual<select id="evx" name="x"><option value="0">Closed that day</option><option value="0.5">Half</option><option value="0.75">A bit quieter, 75%</option><option value="1.25">A bit busier, 125%</option><option value="1.5" selected>Busy, 150%</option><option value="2">Double</option><option value="3">Triple</option></select></label><label class="f">Applies to<select id="evc" name="cat"><option value="">Everything</option>${c.cats.map(x => `<option>${esc(x)}</option>`).join('')}</select></label><button class="go">Add event</button></form></div>
      <div class="panel gap"><div><h3>On the way</h3><p>Ordered stock counts toward the plan until you receive it.</p></div>${open.length ? open.map(([id, o]) => `<div><b>Ordered ${day(E.dayKey(o.t))}</b><ul style="margin:4px 0 10px;padding-left:20px">${o.lines.map(l => `<li>${esc(item(l.i)?.name || 'Removed item')}: ${n0(l.q)}</li>`).join('')}</ul><div class="row"><select id="rc-${esc(id)}" aria-label="Receive into" style="width:auto">${c.stands.map((s, n) => `<option value="${esc(s.id)}" ${n === c.stands.length - 1 ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select><button class="go" data-a="receive" data-id="${esc(id)}">Receive all</button><button data-a="cancelorder" data-id="${esc(id)}">Cancel</button></div></div>`).join('') : '<p class="soft">No open orders.</p>'}</div></div>`;
}
const packsOf = i => ui.order[i.id] ?? plan(i).packs;
function series(back) {
  const it = item(ui.item), set = it ? [it] : items().filter(i => !i.off), out = [], t = today(), ev = d => Object.values(S.events).filter(e => e.date === d).map(e => e.name).join(', ');
  for (let n = back; n > 0; n--) { const d = E.addDays(t, -n); out.push({ d, y: set.reduce((a, i) => a + (salesFor(ui.loc).items[i.id]?.[d] || 0), 0), ev: ev(d) }); }
  for (let n = 0; n < 14; n++) { const x = set.map(i => fc(i, ui.loc).days[n]), q = x.reduce((a, v) => a + v.q, 0); let sd = Math.sqrt(x.reduce((a, v) => a + v.sd ** 2, 0)); if (set.length > 1) sd = Math.max(sd, q * .12); out.push({ d: E.addDays(t, n), q, lo: Math.max(0, q - 1.28 * sd), hi: q + 1.28 * sd, ev: ev(E.addDays(t, n)) }); }
  return out;
}
function chart() {
  const svg = $('#chart'); if (!svg) return; const W = svg.clientWidth, HH = 270, back = W < 520 ? 14 : 28, data = series(back);
  const L = 40, B = 26, T = 24, max = Math.max(4, ...data.map(x => x.y ?? x.hi)), step = [1, 2, 5].flatMap(a => [1, 10, 100, 1e3, 1e4].map(b => a * b)).sort((a, b) => a - b).find(s => max / s <= 4.2) || max, top = Math.ceil(max / step) * step;
  const y = v => HH - B - v / top * (HH - B - T), bw = (W - L) / data.length, w = Math.min(24, bw - 2); let h = '';
  for (let v = 0; v <= top; v += step) h += `<path d="M${L} ${y(v)}H${W}" stroke="var(--line)"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${v.toLocaleString()}</text>`;
  data.forEach((x, n) => {
    const v = x.y ?? x.q, cx = L + bw * (n + .5), x0 = cx - w / 2, yy = y(v), r = Math.min(4, w / 2, HH - B - yy);
    if (v > 0) h += `<path d="M${x0} ${HH - B}V${yy + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${HH - B}z" fill="var(--s${x.y == null ? 2 : 1})"/>`;
    if (x.hi > 0) h += `<path d="M${cx} ${y(x.lo)}V${y(x.hi)}" stroke="var(--ink)" stroke-width="1.5"/>`;
    if (x.ev) h += `<path d="M${cx} ${y(Math.max(v, x.hi || 0)) - 13}l4 5-4 5-4-5z" fill="var(--ink)"/>`;
    if (n === 0 || n === back || (n - back) % 7 === 0) h += `<text x="${cx}" y="${HH - 7}" text-anchor="${n === 0 ? 'start' : 'middle'}">${n === back ? 'Today' : day(x.d, { month: 'short', day: 'numeric' })}</text>`;
  });
  svg.innerHTML = h;
  svg.onpointermove = e => { const n = Math.floor((e.clientX - svg.getBoundingClientRect().left - L) / bw), x = data[n], tip = $('#tip'); if (!x) return tip.style.opacity = 0; tip.textContent = `${day(x.d)}\n${x.y != null ? `${x.y} sold` : `${Math.round(x.q)} expected, likely ${Math.round(x.lo)} to ${Math.round(x.hi)}`}${x.ev ? '\n' + x.ev : ''}`; tip.style.opacity = 1; tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, e.clientX + 12) + 'px'; tip.style.top = e.clientY - tip.offsetHeight - 12 + 'px'; };
  svg.onpointerleave = () => $('#tip').style.opacity = 0;
}

const newPrice = i => E.reprice(price(i), { mode: ui.bulk.mode, amount: num(ui.bulk.amount), step: num(ui.bulk.step, .01) });
function vPrices() {
  const b = ui.bulk, list = items().filter(i => !b.cat || i.cat === b.cat), ch = list.filter(i => newPrice(i) !== price(i)), now = Date.now(), dis = H.manage ? '' : 'disabled';
  const later = items().flatMap(i => i.prices.filter(p => p.from > now).map(p => ({ i, p }))).sort((a, x) => a.p.from - x.p.from);
  return head('Prices', H.manage ? 'Change one price in the table, or update a whole category. New prices show on every device and the menu board.' : 'Only managers can change prices.')
    + (H.manage ? `<div class="panel"><h3>Update several at once</h3><div class="grid2" style="margin:14px 0;align-items:end"><label class="f">Items<select id="bcat" data-i="bulk.cat"><option value="">Everything</option>${cfg().cats.map(c => `<option ${c === b.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label><label class="f">Change<select id="bmode" data-i="bulk.mode">${[['pct', 'By percent'], ['add', 'By amount'], ['set', 'Set to']].map(([v, t]) => `<option value="${v}" ${v === b.mode ? 'selected' : ''}>${t}</option>`).join('')}</select></label><label class="f">${b.mode === 'pct' ? 'Percent, minus to lower' : 'Amount'}<input id="bamt" type="number" step="any" data-i="bulk.amount" value="${esc(b.amount)}"></label><label class="f">Round to nearest<select id="bstep" data-i="bulk.step">${[.01, .05, .1, .25, .5, 1].map(v => `<option value="${v}" ${v === +b.step ? 'selected' : ''}>${money(v)}</option>`).join('')}</select></label><label class="f">Starts<input id="bwhen" type="datetime-local" data-i="bulk.when" value="${esc(b.when)}"><small>Blank means now</small></label></div><button class="go" data-a="reprice" ${ch.length ? '' : 'disabled'}>${ch.length ? `${b.when ? 'Schedule' : 'Update'} ${ch.length} price${ch.length > 1 ? 's' : ''}` : 'No prices would change'}</button></div>` : '')
    + (later.length ? `<div class="panel"><h3>Coming up</h3><table><tbody>${later.map(({ i, p }) => `<tr><td><b>${esc(i.name)}</b></td><td>${new Date(p.from).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td class="r num"><b>${money(p.price)}</b></td><td class="r">${H.manage ? `<button class="text" data-a="unprice" data-id="${esc(i.id)}" data-v="${p.from}">Cancel</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '')
    + `<div class="panel"><table class="stack"><thead><tr><th>Item</th><th class="r">Cost</th><th class="r">Price</th><th class="r">Profit each</th><th class="r">Margin</th><th>After the update above</th><th>For sale</th></tr></thead><tbody>${list.map(i => { const p = price(i), g = p - num(i.cost), np = newPrice(i), prev = i.prices.filter(x => x.from <= now).sort((a, x) => x.from - a.from)[1]; return `<tr><td><button class="who" data-a="item" data-id="${esc(i.id)}">${pic(i)}<span>${esc(i.name)}${prev ? `<br><span class="small soft" style="font-weight:400">was ${money(prev.price)}</span>` : ''}</span></button></td><td class="r num">${money(num(i.cost))}</td><td class="r"><input id="pr-${esc(i.id)}" type="number" min="0" step="any" inputmode="decimal" data-i="price" data-id="${esc(i.id)}" value="${p.toFixed(2)}" aria-label="Price of ${esc(i.name)}" ${dis}></td><td class="r num ${g < 0 ? 'bad' : ''}">${money(g)}</td><td class="r num">${p ? Math.round(g / p * 100) + '%' : 'n/a'}</td><td class="num">${np === p ? '<span class="soft">Same</span>' : `<b>${money(np)}</b>`}</td><td><label class="c"><input type="checkbox" id="av-${esc(i.id)}" data-i="avail" data-id="${esc(i.id)}" ${i.off ? '' : 'checked'} ${dis}> <span class="small">${i.off ? 'Off' : 'On'}</span></label></td></tr>`; }).join('')}</tbody></table></div>`;
}
function vBoard() {
  const list = items().filter(i => !i.off);
  return head('Menu board', 'Put this on a screen facing the line. Prices, photos and sold-out items update by themselves.', '<button class="go" data-a="full">Full screen</button>')
    + `<div class="board" id="boardEl"><h2>${esc(cfg().name)}</h2>${cfg().cats.map(c => { const l = list.filter(i => i.cat === c); return l.length ? `<h3>${esc(c)}</h3><div class="menu">${l.map(i => { const s = qty(i.id, ui.loc) === 0; return `<div class="${s ? 'sold' : ''}">${pic(i)}<span>${esc(i.name)}</span><strong>${s ? 'Sold out' : money(price(i))}</strong></div>`; }).join('')}</div>` : ''; }).join('')}</div>`;
}
function vSetup() {
  const c = cfg(), d = H.manage ? '' : 'disabled', P = ui.people;
  const listEd = (k, arr, add) => `<div class="gap" style="gap:8px">${arr.map((x, n) => `<div class="row" style="flex-wrap:nowrap"><input id="${k}-${n}" data-i="list" data-k="${k}" data-n="${n}" maxlength="40" value="${esc(x.name ?? x)}" aria-label="Name" ${d}>${k === 'fields' ? `<select id="ft-${n}" data-i="ftype" data-n="${n}" aria-label="Type" style="width:120px" ${d}>${['text', 'number', 'date'].map(t => `<option ${t === x.type ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}${H.manage ? `<button class="text" data-a="listdel" data-k="${k}" data-n="${n}" aria-label="Remove ${esc(x.name ?? x)}">Remove</button>` : ''}</div>`).join('')}${H.manage ? `<div><button data-a="listadd" data-k="${k}">${add}</button></div>` : ''}</div>`;
  const people = H.kind === 'school' ? `<div class="panel gap"><div><h3>People at ${esc(H.school.name)}</h3><p>Everyone here sees the same stock on their own device. Staff can sell, count and order. Managers can also change items, prices and setup.</p></div>${H.manage && P?.code ? `<div class="qr">${qrSvg((base() || '') + '#join-' + P.code)}<div class="gap"><p>To add someone, have them scan this, or give them the school code:</p><b style="font:28px var(--show);letter-spacing:.06em">${esc(P.code)}</b><div class="row"><button data-a="copy" data-v="${esc((base() || '') + '#join-' + P.code)}">Copy invite link</button><button data-a="newcode">Make a new code</button></div></div></div>` : ''}
    <table><tbody>${(P?.list || []).map(m => `<tr><td><b>${esc(m.name)}</b>${m.user_id === P.me ? ' (you)' : ''}</td><td class="r">${H.manage && m.user_id !== P.me ? `<select id="rl-${esc(m.user_id)}" data-i="role" data-id="${esc(m.user_id)}" aria-label="Role of ${esc(m.name)}" style="width:auto"><option value="staff" ${m.role === 'staff' ? 'selected' : ''}>Staff</option><option value="manager" ${m.role === 'manager' ? 'selected' : ''}>Manager</option></select> <button class="text" data-a="kick" data-id="${esc(m.user_id)}">${ui.kick === m.user_id ? 'Tap again to remove' : 'Remove'}</button>` : m.role === 'manager' ? 'Manager' : 'Staff'}</td></tr>`).join('') || '<tr><td>Loading…</td></tr>'}</tbody></table>
    <div class="row">${schools.length > 1 ? `<select id="swsch" data-i="school" aria-label="School" style="width:auto">${schools.map(s => `<option value="${esc(s.id)}" ${s.id === H.school.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}<button data-a="auth" data-v="more">Join or open another school</button><button data-a="signout">Sign out</button></div></div>` : '';
  return head('Setup', H.manage ? 'Make it yours. Changes save as you go.' : 'Only managers can change these.')
    + people
    + `<div class="two"><div class="panel gap"><h3>Name and colors</h3><label class="f">Stand name<input id="cname" data-i="cfg.name" maxlength="60" value="${esc(c.name)}" ${d}></label><div class="row"><label class="f">Awning<input type="color" id="cbrand" data-i="cfg.brand" value="${esc(c.brand)}" ${d}></label><label class="f">Counter<input type="color" id="cground" data-i="cfg.ground" value="${esc(c.ground)}" ${d}></label></div>
      <div><b>School color sets</b><div class="row" style="margin-top:6px">${[['#d3202a', '#ffcb3d'], ['#1b3f8b', '#ffd23f'], ['#0f6b3a', '#ffffff'], ['#5b2a86', '#f3c623'], ['#7a1230', '#e9e4dc'], ['#16181d', '#f58025'], ['#0c7c8c', '#ffe08a']].map(([a, b]) => `<button class="sw" data-a="colors" data-v="${a},${b}" aria-label="Awning ${a}, counter ${b}" style="background:linear-gradient(90deg,${a} 50%,${b} 50%)" ${d}></button>`).join('')}</div></div>
      <label class="f">Currency<select id="ccur" data-i="cfg.currency" ${d}>${['USD', 'CAD', 'AUD', 'GBP', 'EUR', 'NZD', 'MXN', 'INR', 'JPY'].map(x => `<option ${x === c.currency ? 'selected' : ''}>${x}</option>`).join('')}</select></label><label class="f">Page link used in QR codes<input id="curl" data-i="cfg.url" type="url" value="${esc(c.url)}" placeholder="${esc(base() || 'https://')}" ${d}><small>Leave blank to use this page. Reprint labels if you change it.</small></label></div>
    <div class="panel gap"><h3>Forecast</h3><label class="f">Days of stock to hold after a delivery<input id="ccover" data-i="cfg.cover" type="number" min="1" max="25" value="${esc(c.cover)}" ${d}></label><label class="f">How sure to be of not running out<select id="cserv" data-i="cfg.service" ${d}>${[[80, '80%, least left over'], [90, '90%, balanced'], [95, '95%, rarely run out'], [99, '99%, most spare stock']].map(([v, t]) => `<option value="${v}" ${v === +c.service ? 'selected' : ''}>${t}</option>`).join('')}</select></label><p class="small soft">Learns each weekday from the last 8 weeks, gives recent weeks more weight, follows the recent trend and adjusts for your events. Days with no sales count as closed.</p></div>
    <div class="panel gap"><h3>Stands and storage</h3>${listEd('stands', c.stands, 'Add a stand')}</div><div class="panel gap"><h3>Categories</h3>${listEd('cats', c.cats, 'Add a category')}</div>
    <div class="panel gap"><div><h3>Your own item details</h3><p>Extra boxes on every item, such as allergens or shelf number.</p></div>${listEd('fields', c.fields, 'Add a detail')}</div>
    <div class="panel gap"><div><h3>Import and export</h3><p>CSV columns for items: name, category, price, cost, unit, case, reorder, lead, supplier, barcode. For past sales: date, item, quantity. Past sales teach the forecast and leave stock alone.</p></div>${H.manage ? '<label class="btn"><input type="file" id="imp" data-i="import" accept=".csv,.json,.txt">Import a file</label>' : ''}<div class="row"><button data-a="export" data-v="stock">Stock CSV</button><button data-a="export" data-v="sales">Sales CSV</button><button data-a="export" data-v="backup">Full backup</button></div>${H.kind === 'sample' ? '<div><button data-a="resample">Reset the sample</button></div>' : ''}</div></div>`;
}

/* ---------- dialogs ---------- */
function openDlg(d) { ui.dlg = d; drawDlg(); if (!$('#dlg').open) $('#dlg').showModal(); $('#dlg').scrollTop = 0; }
function closeDlg() { stopCam(); nfcStop?.abort(); nfcStop = null; ui.dlg = null; ui.linking = null; document.body.append($('#toast')); if ($('#dlg').open) $('#dlg').close(); }
const DLG = { item: dItem, edit: dEdit, scan: dScan, auth: dAuth };
function drawDlg() { const el = $('#dlg'), t = $('#toast'); document.body.append(t); keepFocus(el, () => el.innerHTML = DLG[ui.dlg.type](ui.dlg)); if (el.open) el.append(t); if (ui.dlg.type === 'edit') drawCrop(); }
const dh = t => `<div class="dh"><h2 id="dlgTitle">${esc(t)}</h2><button class="lite" data-a="close">Close</button></div>`;
const KINDS = { in: 'Receive', count: 'Count', sale: 'Sell', move: 'Move', waste: 'Toss', back: 'Return' };
function dItem(d) {
  const it = item(d.id), c = cfg(), s = state(it), m = d.mv ??= { k: 'in', q: 1, by: 'each', l: ui.loc || c.stands.at(-1).id, to: c.stands[0].id }, p = plan(it);
  if (m.k === 'move' && m.to === m.l) m.to = c.stands.find(x => x.id !== m.l)?.id;
  const recent = D.ev.filter(e => e.i === it.id).sort((a, b) => b.t - a.t).slice(0, 6), say = e => ({ in: `Received ${e.q}`, count: `Counted ${e.q}`, sale: e.q < 0 ? `Returned ${-e.q}` : `Sold ${e.q}`, waste: `Tossed ${e.q}`, move: `Moved ${e.q} to ${stand(e.to)}`, hist: `Imported sale of ${e.q}` })[e.k];
  const opt = v => c.stands.map(x => `<option value="${esc(x.id)}" ${x.id === v ? 'selected' : ''}>${esc(x.name)}</option>`).join(''), sel = Object.fromEntries(Object.entries(KINDS));
  return dh(it.name) + `<div class="db"><div class="hero">${pic(it)}<div><div class="big num">${units(qty(it.id), it.unit)}</div><p class="${s[0]}">${esc(s[1])}</p><p>${money(price(it))} each, ${esc(it.cat)}</p>${p.packs ? `<p class="soft">Buy ${p.packs} case${p.packs > 1 ? 's' : ''} of ${n0(num(it.pack, 1))}</p>` : ''}${H.manage ? `<button data-a="edit" data-id="${esc(it.id)}" style="margin-top:8px">Edit item or photo</button>` : ''}</div></div>
    <table><tbody>${c.stands.map(x => `<tr><td>${esc(x.name)}</td><td class="r num"><b>${n0(qty(it.id, x.id))}</b></td></tr>`).join('')}</tbody></table>
    <div class="gap"><div class="seg">${Object.entries(sel).filter(([k]) => k !== 'move' || c.stands.length > 1).map(([k, t]) => `<button data-a="kind" data-v="${k}" aria-pressed="${m.k === k}">${t}</button>`).join('')}</div>
      <div class="grid2"><label class="f">${m.k === 'count' ? 'There are now' : 'How many'}<input id="mq" type="number" min="0" step="any" inputmode="decimal" data-i="mv.q" value="${esc(m.q)}"></label>${num(it.pack, 1) > 1 && ['in', 'move', 'count'].includes(m.k) ? `<label class="f">Counted in<select id="mby" data-i="mv.by"><option value="each">Single ${esc(it.unit === 'each' ? 'items' : (it.unit || 'item') + 's')}</option><option value="case" ${m.by === 'case' ? 'selected' : ''}>Cases of ${n0(num(it.pack, 1))}</option></select></label>` : ''}<label class="f">${m.k === 'move' ? 'From' : 'Where'}<select id="ml" data-i="mv.l">${opt(m.l)}</select></label>${m.k === 'move' ? `<label class="f">To<select id="mt" data-i="mv.to">${opt(m.to)}</select></label>` : ''}</div><button class="go" data-a="record">${{ in: 'Add to stock', count: 'Save this count', sale: 'Record sale', move: 'Move stock', waste: 'Record as tossed', back: 'Take back into stock' }[m.k]}</button></div>
    ${c.fields.some(f => it.custom[f.id]) ? `<table><tbody>${c.fields.filter(f => it.custom[f.id]).map(f => `<tr><td class="soft">${esc(f.name)}</td><td class="r">${f.type === 'date' && E.parseDay(it.custom[f.id]) ? `<span class="${it.custom[f.id] < E.addDays(today(), 7) ? 'warn' : ''}">${day(it.custom[f.id], { month: 'short', day: 'numeric', year: 'numeric' })}</span>` : esc(it.custom[f.id])}</td></tr>`).join('')}</tbody></table>` : ''}
    <div class="qr">${qrSvg(linkFor(it.id))}<div class="gap"><p><b>QR and NFC.</b> Both open this item.</p>${it.tags.map(t => `<div class="row small"><span>NFC ${esc(t)}</span>${H.manage ? `<button class="text" data-a="untag" data-id="${esc(it.id)}" data-v="${esc(t)}">Unlink</button>` : ''}</div>`).join('')}<div class="row">${H.manage ? `<button data-a="link" data-id="${esc(it.id)}">Link a tag</button>` : ''}${canNFC() ? `<button data-a="writenfc" data-id="${esc(it.id)}">Write NFC tag</button>` : ''}<button data-a="copy" data-v="${esc(linkFor(it.id))}">Copy link</button></div></div></div>
    <div><h3>Latest</h3><ul class="log">${recent.map(e => `<li><span>${esc(say(e))}, ${esc(stand(e.l))}</span><span class="soft">${new Date(e.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></li>`).join('') || '<li>Nothing recorded yet.</li>'}</ul></div></div>`;
}
function dEdit(d) {
  const x = d.x, c = cfg(), f = (k, t, extra = '', hint = '') => `<label class="f">${t}<input id="e-${k}" data-i="ed" data-k="${k}" value="${esc(x[k] ?? '')}" ${extra}>${hint ? `<small>${hint}</small>` : ''}</label>`, N = 'type="number" min="0" step="any" inputmode="decimal"';
  return dh(d.id ? 'Edit ' + (S.items[d.id]?.name || '') : 'New item') + `<form class="db" data-f="edit"><div class="drop" data-drop><div class="row" style="align-items:flex-start;gap:16px">${d.crop ? `<canvas id="crop" width="600" height="600" tabindex="0" aria-label="Drag to position the photo"></canvas>` : pic(x, 'pic').replace('class="pic', 'style="width:150px;height:150px;border-radius:16px;aspect-ratio:1" class="pic')}<div class="gap" style="flex:1 1 200px"><b>Photo</b>${d.crop ? `<label class="f">Zoom<input id="zoom" type="range" min="1" max="4" step=".01" data-i="zoom" value="${d.crop.z}"></label><p class="small soft">Drag the photo to position it.</p>` : '<p class="small soft">Choose, drop or paste a picture, or take one.</p>'}<div class="row"><label class="btn"><input type="file" accept="image/*" id="ph1" data-i="photo">Choose photo</label><label class="btn"><input type="file" accept="image/*" capture="environment" id="ph2" data-i="photo">Take photo</label>${x.photo || d.crop ? '<button type="button" class="text" data-a="nophoto">Remove photo</button>' : ''}</div></div></div>
    ${x.photo || d.crop ? '' : `<p class="small soft" style="margin:12px 0 6px">Or use a drawing</p><div class="arts">${Art.keys.map(k => `<button type="button" data-a="art" data-v="${k}" aria-pressed="${x.art === k}" aria-label="${k}"><img src="${Art.uri[k]}" alt=""></button>`).join('')}</div>`}</div>
    <div class="grid2">${f('name', 'Name', 'required maxlength="60"')}<label class="f">Category<select id="e-cat" data-i="ed" data-k="cat">${c.cats.map(v => `<option ${v === x.cat ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>${f('price', 'Price', N + ' required')}${f('cost', 'Cost each', N)}${f('unit', 'Counted by', 'maxlength="20" placeholder="each, bottle, bag"')}${f('pack', 'Number in a case', 'type="number" min="1" step="1"')}${f('min', 'Reorder point', N, 'Warn at or below this')}${f('lead', 'Days to get more', 'type="number" min="0" max="10" step="1"')}${f('supplier', 'Supplier', 'maxlength="60"')}${f('barcode', 'Barcode', 'maxlength="40" inputmode="numeric"')}${f('guess', 'Usual sales per day', N, 'Used until there is sales history')}${c.fields.map(v => `<label class="f">${esc(v.name)}<input id="x-${esc(v.id)}" data-i="edc" data-k="${esc(v.id)}" type="${v.type}" ${v.type === 'number' ? 'step="any"' : 'maxlength="200"'} value="${esc(x.custom?.[v.id] ?? '')}"></label>`).join('')}</div>
    <div class="row sp"><button class="go" ${d.busy ? 'disabled' : ''}>${d.busy ? 'Saving…' : 'Save item'}</button>${d.id ? `<button type="button" class="danger" data-a="delitem" data-id="${esc(d.id)}">Delete item</button>` : ''}</div>${d.err ? `<p class="bad" role="alert">${esc(d.err)}</p>` : ''}</form>`;
}
function dScan(d) {
  const link = ui.linking && item(ui.linking), eg = H.kind === 'sample' && !link ? items().slice(0, 3) : [];
  return dh(link ? 'Link a tag to ' + link.name : 'Scan or tap') + `<div class="db">${link ? '<p>Tap the NFC tag on your reader, or scan any barcode. Its number will open this item from now on.</p>' : `<label class="f">When something is scanned<select id="scanDo" data-i="scanDo">${[['open', 'Open the item'], ['sell', 'Add it to the order'], ['in', 'Receive one case']].map(([v, t]) => `<option value="${v}" ${v === ui.scanDo ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`}
    ${d.cam ? '<video id="cam" playsinline muted></video>' : ''}<div class="row">${d.cam ? '<button data-a="camoff">Stop camera</button>' : '<button class="go" data-a="camon">Use the camera</button>'}<label class="btn"><input type="file" accept="image/*" capture="environment" id="shot" data-i="shot">Scan from a photo</label></div>
    <p class="small soft">${canNFC() ? (d.nfc ? 'NFC is on. Hold a tag to the back of this phone.' : '<button class="go" data-a="nfcon">Turn on NFC</button>') : 'USB and Bluetooth NFC readers and barcode scanners work here with no setup, as long as they send Enter after the number.'}</p>
    <form data-f="code" class="row end"><label class="f" style="flex:1">Or type the number<input id="code" name="code" autocomplete="off" autocapitalize="off"></label><button>Find</button></form>
    ${eg.length ? `<div><b>No tag handy? Pretend to tap one:</b><div class="row" style="margin-top:8px">${eg.map(i => `<button data-a="fake" data-v="${esc(linkFor(i.id))}">${esc(i.name)}</button>`).join('')}</div></div>` : ''}${d.msg ? `<div class="note" role="status"><span>${esc(d.msg)}</span></div>` : ''}${d.unknown && H.manage && !link ? `<label class="f">Link ${esc(d.unknown)} to an item<select id="linkto" data-i="linkto"><option value="">Choose an item</option>${items().map(i => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('')}</select></label>` : ''}</div>`;
}
function dAuth(d) {
  const t = d.tab ??= 'join', I = (k, l, type = 'text', ex = '') => `<label class="f">${l}<input id="au-${k}" name="${k}" type="${type}" required maxlength="120" value="${type === 'password' ? '' : esc(d.v?.[k] || '')}" ${ex}></label>`, acct = !d.me && (t === 'in' || true);
  return dh({ in: 'Sign in', join: 'Join a school', create: 'Open a new school' }[t]) + `<form class="db" data-f="auth"><div class="seg">${[...(d.me ? [] : [['in', 'Sign in']]), ['join', 'Join with a code'], ['create', 'New school']].map(([k, l]) => `<button type="button" data-a="authtab" data-v="${k}" aria-pressed="${t === k}">${l}</button>`).join('')}</div>
    ${t === 'join' ? '<p>Your manager has the school code, on the Setup page.</p>' : t === 'create' ? '<p>You will be the manager. The setup code comes from whoever runs this app.</p>' : ''}
    <div class="grid2">${t === 'join' ? I('code', 'School code', 'text', 'autocapitalize="characters" autocomplete="off"') : t === 'create' ? I('code', 'Setup code', 'text', 'autocapitalize="characters" autocomplete="off"') + I('school', 'School or park name') : ''}${t !== 'in' ? I('name', 'Your name', 'text', 'autocomplete="name"') : ''}${acct ? I('email', 'Email', 'email', 'autocomplete="email"') + I('password', 'Password', 'password', t === 'in' ? 'autocomplete="current-password"' : 'minlength="8" autocomplete="new-password"') : ''}</div>
    ${acct && t !== 'in' ? '<label class="c"><input type="checkbox" id="au-have" name="have"> I already have a login</label>' : ''}<button class="go" ${d.busy ? 'disabled' : ''}>${d.busy ? 'One moment…' : { in: 'Sign in', join: 'Join school', create: 'Open school' }[t]}</button>${d.err ? `<p class="bad" role="alert">${esc(d.err)}</p>` : ''}</form>`;
}

/* ---------- photo crop ---------- */
async function takePhoto(file) {
  const d = ui.dlg; if (!file || d?.type !== 'edit') return;
  try { const img = await createImageBitmap(file); if (ui.dlg !== d) return; d.crop = { img, z: 1, x: 0, y: 0 }; d.err = ''; } catch { d.err = 'That picture could not be opened. Try a JPEG or PNG.'; }
  drawDlg();
}
function drawCrop(cv = $('#crop')) {
  const k = ui.dlg?.crop; if (!k || !cv) return; const { img } = k, s = cv.width / Math.min(img.width, img.height) * k.z, w = img.width * s, h = img.height * s, mx = (w - cv.width) / 2, my = (h - cv.height) / 2;
  k.x = Math.max(-mx, Math.min(mx, k.x)); k.y = Math.max(-my, Math.min(my, k.y));
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 600); g.drawImage(img, k.x - mx, k.y - my, w, h);
}
let drag; const cropMove = (x, y) => { const k = ui.dlg.crop, r = 600 / $('#crop').clientWidth; k.x += x * r; k.y += y * r; drawCrop(); };
document.addEventListener('pointerdown', e => { if (e.target.id === 'crop') { drag = [e.clientX, e.clientY]; e.target.setPointerCapture(e.pointerId); } });
document.addEventListener('pointermove', e => { if (drag && e.target.id === 'crop') { cropMove(e.clientX - drag[0], e.clientY - drag[1]); drag = [e.clientX, e.clientY]; } });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => drag = null);
for (const t of ['dragover', 'dragleave', 'drop']) document.addEventListener(t, e => { const z = e.target.closest?.('[data-drop]'); if (!z) return; e.preventDefault(); z.classList.toggle('over', t === 'dragover'); if (t === 'drop') takePhoto(e.dataTransfer.files[0]); });
document.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/')); if (f && ui.dlg?.type === 'edit') { e.preventDefault(); takePhoto(f); } });

/* ---------- scanning ---------- */
const norm = s => s.replace(/[\s:-]/g, '').toUpperCase().replace(/^0+(?=\d{8,})/, '');
let lastScan = ['', 0];
function scanned(text, serial) {
  text = String(text || '').trim(); const key = text || serial; if (!key) return;
  if (key === lastScan[0] && Date.now() - lastScan[1] < 1800) return; lastScan = [key, Date.now()];
  navigator.vibrate?.(60);
  const m = /#item-([\w-]+)/.exec(text), codes = [text, serial].filter(Boolean).map(norm);
  if (ui.linking) { const id = ui.linking; if (m) return note('That is one of this app’s own links. Tap a tag that has its own number.'); return tie(id, serial || text); }
  const it = m ? item(m[1]) : items().find(i => i.id === text || (i.barcode && codes.includes(norm(i.barcode))) || i.tags.some(t => codes.includes(norm(t))));
  if (!it) { if (ui.dlg?.type !== 'scan') openDlg({ type: 'scan' }); ui.dlg.unknown = m ? '' : serial || text; return note(m ? 'That item is not in this stand.' : `Nothing uses ${serial || text} yet.`); }
  const act = ui.view === 'sell' && !ui.dlg ? 'sell' : ui.dlg?.type === 'scan' ? ui.scanDo : 'open';
  if (act === 'sell') { addTo(it.id); note(`${it.name} added. ${Object.values(ui.basket).reduce((a, b) => a + b, 0)} in the order.`); }
  else if (act === 'in') { const l = ui.loc || cfg().stands.at(-1).id, q = num(it.pack, 1); commit(`Received ${q} ${it.name} at ${stand(l)}`, [ledger([{ k: 'in', i: it.id, l, q }])], ui.dlg?.type !== 'scan'); note(`Received ${q} ${it.name} at ${stand(l)}. ${n0(qty(it.id, l))} there now.`); }
  else { stopCam(); openDlg({ type: 'item', id: it.id }); }
}
function note(msg) { if (ui.dlg?.type === 'scan') { ui.dlg.msg = msg; const cam = stream; drawDlg(); if (cam) attachCam(); } else toast(msg); }
function tie(id, code) {
  const c = norm(code), other = items().find(i => i.id !== id && i.tags.some(t => norm(t) === c)), ch = [];
  if (other) ch.push(['items', other.id, { ...S.items[other.id], tags: other.tags.filter(t => norm(t) !== c) }]);
  ch.push(['items', id, { ...S.items[id], tags: [...new Set([...item(id).tags, c])] }]);
  ui.linking = null; stopCam(); ui.dlg = { type: 'item', id }; commit(`Tag linked to ${item(id).name}${other ? `, no longer ${other.name}` : ''}`, ch);
}
let buf = '', bt = 0; // USB readers type very fast and finish with Enter
document.addEventListener('keydown', e => {
  if (e.target.matches?.('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey) return;
  const now = performance.now(); if (now - bt > 60) buf = ''; bt = now;
  if (e.key === 'Enter' && buf.length > 3) { e.preventDefault(); const b = buf; buf = ''; scanned(b); } else if (e.key.length === 1) buf += e.key;
}, true);
let stream, camTimer, detector;
const decode = async (cv) => {
  try { if ('BarcodeDetector' in self) { detector ??= new BarcodeDetector(); const r = await detector.detect(cv); if (r[0]) return r[0].rawValue; } } catch {}
  const g = cv.getContext('2d', { willReadFrequently: true }), p = g.getImageData(0, 0, cv.width, cv.height); return jsQR(p.data, cv.width, cv.height)?.data;
};
const attachCam = () => { const v = $('#cam'); if (v && stream) { v.srcObject = stream; v.play().catch(() => {}); } };
async function startCam() {
  const d = ui.dlg;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch { return note('The camera is not available here. Use “Scan from a photo” instead.'); }
  if (ui.dlg !== d) return stopCam();
  d.cam = true; drawDlg(); attachCam(); const cv = document.createElement('canvas');
  const tick = async () => { const v = $('#cam'); if (!stream) return; if (v?.videoWidth) { const k = Math.min(1, 800 / v.videoWidth); cv.width = v.videoWidth * k; cv.height = v.videoHeight * k; cv.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, cv.width, cv.height); const t = await decode(cv); if (t && stream) scanned(t); } camTimer = setTimeout(tick, 160); }; tick();
}
function stopCam() { clearTimeout(camTimer); stream?.getTracks().forEach(t => t.stop()); stream = null; if (ui.dlg) ui.dlg.cam = false; }
let nfcStop;
async function nfcOn() {
  try { nfcStop = new AbortController(); const r = new NDEFReader(); await r.scan({ signal: nfcStop.signal }); ui.dlg.nfc = true; note('NFC is on.');
    r.onreading = e => { let t = ''; for (const x of e.message.records) if (x.recordType === 'url' || x.recordType === 'text') t = new TextDecoder(x.encoding || 'utf-8').decode(x.data); scanned(ui.linking ? '' : t, e.serialNumber); };
    r.onreadingerror = () => note('That tag could not be read. Try again.'); } catch (e) { note('NFC did not start: ' + e.message); }
}

/* ---------- actions ---------- */
const addTo = id => { ui.basket[id] = (ui.basket[id] || 0) + 1; render(); };
const setCfg = (p, say = false) => commit('Setup changed', [['config', 'main', { ...cfg(), ...p }]], say);
const withPrice = (i, v, from = Date.now()) => ({ ...S.items[i.id], prices: [...i.prices.filter(p => p.from !== from), { from, price: v }].sort((a, b) => a.from - b.from) });
async function give(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  if (inClaude && framed) { const d = await claude.use('downloads').catch(() => null); if (!d) return toast('Downloads are not available in this view.'); try { await d.save({ filename: name, data: blob }); } catch { toast('The download was not saved.'); } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
async function labels() {
  const big = ui.sheet === 'big', list = shown().filter(i => ui.picked[i.id] !== false), per = big ? 6 : 30, X = 300, font = getComputedStyle(document.documentElement).getPropertyValue('--show');
  for (let pg = 0; pg * per < list.length; pg++) {
    const cv = document.createElement('canvas'); cv.width = 8.5 * X; cv.height = 11 * X; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    list.slice(pg * per, pg * per + per).forEach((it, n) => {
      const [cols, w, h, x0, y0, gx] = big ? [2, 3.75, 3.25, .5, .6, 0] : [3, 2.625, 1, .1875, .5, .125], x = (x0 + n % cols * (w + gx)) * X, y = (y0 + Math.floor(n / cols) * h) * X, s = (big ? 1.95 : .92) * X;
      const q = qrcode(0, 'M'); q.addData(linkFor(it.id)); q.make(); const m = q.getModuleCount(), c = Math.floor(s / (m + 8)), ox = big ? x + (w * X - c * m) / 2 : x + 4 * c + 12, oy = big ? y + .95 * X : y + (h * X - c * m) / 2;
      g.fillStyle = '#000'; for (let r = 0; r < m; r++) for (let k = 0; k < m; k++) if (q.isDark(r, k)) g.fillRect(ox + k * c, oy + r * c, c, c);
      const fit = (t, size, max) => { do g.font = `${size}px ${font}`; while (g.measureText(t).width > max && --size > 24); };
      g.textAlign = big ? 'center' : 'left'; g.textBaseline = 'middle'; const tx = big ? x + w * X / 2 : ox + c * m + 30, mw = big ? (w - .4) * X : x + w * X - tx - 20, pr = ui.showPrice;
      fit(it.name, big ? 110 : 62, mw); g.fillText(it.name, tx, big ? y + .5 * X : y + (pr ? .36 : .5) * X); if (pr) { fit(money(price(it)), big ? 100 : 74, mw); g.fillText(money(price(it)), tx, big ? y + 2.95 * X : y + .68 * X); }
    });
    await give(`labels-${pg + 1}.png`, await new Promise(r => cv.toBlob(r, 'image/png')));
  }
}
function importFile(text, name) {
  if (/\.json$/i.test(name) || text.trim()[0] === '{') {
    const j = JSON.parse(text); if (j?.app !== 'snack-stand' || !COLS.every(c => j.data?.[c] && typeof j.data[c] === 'object')) throw new Error('That is not a backup from this app.');
    const ch = COLS.flatMap(c => Object.entries(j.data[c]).filter(([id, v]) => /^[\w~-]{1,120}$/.test(id) && !(c === 'config' && id === 'sample') && v && typeof v === 'object').map(([id, v]) => [c, id, v]));
    return commit(`Restored ${Object.keys(j.data.items).length} items from the backup`, ch);
  }
  const rows = E.parseCSV(text.replace(/^\ufeff/, '')), h = rows.shift()?.map(x => x.toLowerCase()) || [], col = (...n) => h.findIndex(x => n.some(k => x.startsWith(k))), at = (r, i) => i < 0 ? '' : r[i] ?? '', cash = s => num(String(s).replace(/[^\d.-]/g, ''));
  const find = n => items().find(i => i.name.toLowerCase() === n.toLowerCase()), cd = col('date', 'day'), cq = col('quantity', 'qty', 'sold', 'units');
  if (cd >= 0 && cq >= 0) {
    const ci = col('item', 'name', 'product'); let skip = 0; const evs = [];
    for (const r of rows) { const d = E.parseDay(at(r, cd)), it = find(at(r, ci)), q = cash(at(r, cq)); if (!d || !it || !(q > 0)) { skip++; continue; } evs.push({ id: rid(8), t: +E.toDate(d), k: 'hist', i: it.id, l: cfg().stands[0].id, q }); }
    if (!evs.length) throw new Error('No rows matched. Item names must match your item list, with a date and a quantity.');
    const ch = []; for (let n = 0; n < evs.length; n += 1000) ch.push(['ledger', `import~${rid(8)}~${n}`, { events: evs.slice(n, n + 1000) }]);
    return commit(`Imported ${evs.length} sales rows${skip ? `, skipped ${skip}` : ''}`, ch);
  }
  const cn = col('name', 'item'); if (cn < 0) throw new Error('The first row needs column names, including “name”.');
  const ch = [], cats = [...cfg().cats], [cc, cp, cco, cu, ck, cm, cl, cs, cb] = [col('cat'), col('price'), col('cost'), col('unit'), col('case', 'pack'), col('reorder', 'min'), col('lead'), col('supplier'), col('barcode', 'upc')];
  for (const r of rows) {
    const nm = at(r, cn).slice(0, 60); if (!nm) continue; const old = find(nm), cat = at(r, cc) || old?.cat || cats[0]; if (!cats.includes(cat)) cats.push(cat);
    const x = old ? { ...S.items[old.id], cat } : { name: nm, cat, cost: 0, unit: 'each', pack: 1, min: 0, lead: 2, supplier: '', barcode: '', guess: 0, tags: [], custom: {}, prices: [], n: Date.now() + ch.length };
    if (at(r, cco)) x.cost = cash(at(r, cco)); if (at(r, cu)) x.unit = at(r, cu); if (at(r, ck)) x.pack = Math.max(1, cash(at(r, ck))); if (at(r, cm)) x.min = cash(at(r, cm)); if (at(r, cl)) x.lead = Math.min(10, cash(at(r, cl))); if (at(r, cs)) x.supplier = at(r, cs); if (at(r, cb)) x.barcode = at(r, cb);
    if (at(r, cp) && (!old || cash(at(r, cp)) !== price(old))) x.prices = [...x.prices, { from: Date.now(), price: Math.max(0, cash(at(r, cp))) }];
    ch.push(['items', old?.id || rid(7), x]);
  }
  if (!ch.length) throw new Error('No items found in that file.');
  const n = ch.length; if (cats.length !== cfg().cats.length) ch.push(['config', 'main', { ...cfg(), cats }]);
  commit(`Imported ${n} items`, ch);
}
async function begin(keep) {
  const src = H.kind === 'sample' ? S : sampleData(), main = src.config.main, ch = [], h = live || H; if (H !== h) switchTo(h);
  const own = { ...DEFAULTS, ...(keep ? main : {}), name: H.school?.name || (keep && main.name !== sampleData().config.main.name ? main.name : 'My Snack Stand') };
  ch.push(['config', 'main', own]);
  if (keep) for (const [id, x] of Object.entries(src.items)) { const y = { ...clone(x), tags: [], barcode: id === 'water' && x.barcode === '012345678905' ? '' : x.barcode, prices: [{ from: Date.now(), price: E.priceAt(x) }], custom: {} }; if (y.photo?.startsWith('data:')) try { y.photo = await H.photo(toBlob(y.photo)); } catch { delete y.photo; } ch.push(['items', id, y]); }
  commit('Your stand is ready. Open an item and use Count to enter what you have.', ch, false); toast(undo.pop()[0]); go('stock');
}
const go = v => { if (location.hash !== '#' + v) location.hash = v; else route(); };
const acts = {
  undo: doUndo, close: closeDlg, scan: () => { ui.linking = null; openDlg({ type: 'scan' }); },
  item: e => openDlg({ type: 'item', id: e.dataset.id }), cat: e => { ui.cat = e.dataset.v; render(); }, low: () => { ui.low = !ui.low; render(); },
  new: () => openDlg({ type: 'edit', id: null, x: { name: '', cat: ui.cat || cfg().cats[0], unit: 'each', pack: 1, min: 10, lead: 2, price: '', cost: '', custom: {}, tags: [], prices: [] } }),
  edit: e => { const i = item(e.dataset.id); openDlg({ type: 'edit', id: i.id, x: { ...clone(i), price: price(i) } }); },
  art: e => { ui.dlg.x.art = e.dataset.v; drawDlg(); }, nophoto: () => { delete ui.dlg.crop; delete ui.dlg.x.photo; drawDlg(); },
  delitem: e => { const i = item(e.dataset.id); closeDlg(); commit(`${i.name} deleted`, [['items', i.id, null]]); },
  kind: e => { ui.dlg.mv.k = e.dataset.v; drawDlg(); },
  record: () => {
    const { id, mv: m } = ui.dlg, i = item(id), box = ['in', 'move', 'count'].includes(m.k) && m.by === 'case' ? num(i.pack, 1) : 1, q = num(m.q, -1) * box;
    if (q < 0 || (!q && m.k !== 'count')) return toast('Enter how many first.');
    const ev = m.k === 'back' ? { k: 'sale', q: -q, p: price(i) } : m.k === 'sale' ? { k: 'sale', q, p: price(i) } : m.k === 'move' ? { k: 'move', q, to: m.to } : { k: m.k, q };
    commit(`${i.name}: ${KINDS[m.k].toLowerCase()} ${n0(q)}`, [ledger([{ ...ev, i: id, l: m.l }])]); m.q = 1; drawDlg();
  },
  add: e => addTo(e.dataset.id), less: e => { const id = e.dataset.id; if (--ui.basket[id] <= 0) delete ui.basket[id]; render(); }, clear: () => { ui.basket = {}; render(); },
  ring: () => { const b = Object.entries(ui.basket).filter(([id]) => item(id)), l = sellLoc(), o = rid(6), tot = b.reduce((a, [id, q]) => a + q * price(item(id)), 0); ui.basket = {}; commit(`Sale recorded, ${money(tot)}`, [ledger(b.map(([i, q]) => ({ k: 'sale', i, l, q, p: price(item(i)), b: o })))]); },
  labels, link: e => { ui.linking = e.dataset.id; openDlg({ type: 'scan' }); }, untag: e => { const i = item(e.dataset.id); commit('Tag unlinked', [['items', i.id, { ...S.items[i.id], tags: i.tags.filter(t => t !== e.dataset.v) }]]); },
  copy: e => copy(e.dataset.v), fake: e => { lastScan = ['', 0]; scanned(e.dataset.v); }, camon: startCam, camoff: () => { stopCam(); drawDlg(); }, nfcon: nfcOn,
  writenfc: async e => { toast('Hold a blank tag to the back of this phone.'); try { await new NDEFReader().write({ records: [{ recordType: 'url', data: linkFor(e.dataset.id) }] }); toast('Tag written. Tap it with any phone to open this item.'); } catch (x) { toast('Tag not written: ' + x.message); } },
  reprice: () => { const b = ui.bulk, from = b.when ? +new Date(b.when) : Date.now(); if (b.when && !(from > Date.now())) return toast('Pick a start time in the future, or leave it blank.'); const ch = items().filter(i => (!b.cat || i.cat === b.cat) && newPrice(i) !== price(i)).map(i => ['items', i.id, withPrice(i, newPrice(i), from)]); b.when = ''; commit(`${ch.length} price${ch.length > 1 ? 's' : ''} ${from > Date.now() ? 'scheduled' : 'updated'}`, ch); },
  unprice: e => { const i = item(e.dataset.id); commit('Price change canceled', [['items', i.id, { ...S.items[i.id], prices: i.prices.filter(p => p.from !== +e.dataset.v) }]]); },
  full: () => { const b = $('#boardEl'); (b.requestFullscreen?.() || Promise.reject()).catch(() => toast('Full screen is not available here.')); },
  delev: e => commit('Event removed', [['events', e.dataset.id, null]]),
  copybuy: () => copy(items().filter(i => !i.off && plan(i).packs && packsOf(i) > 0).map(i => `${i.supplier || 'No supplier'}: ${i.name}, ${packsOf(i)} case${packsOf(i) > 1 ? 's' : ''} of ${num(i.pack, 1)}`).sort().join('\n')),
  order: () => { const lines = items().filter(i => !i.off && plan(i).packs && packsOf(i) > 0).map(i => ({ i: i.id, q: packsOf(i) * num(i.pack, 1) })); if (!lines.length) return toast('Every line is set to 0 cases.'); ui.order = {}; commit(`${lines.length} items marked as ordered`, [['orders', rid(8), { t: Date.now(), status: 'open', lines }]]); },
  receive: e => { const id = e.dataset.id, o = S.orders[id], l = document.getElementById('rc-' + id).value; commit(`Order received at ${stand(l)}`, [['orders', id, { ...o, status: 'received' }], ledger(o.lines.map(x => ({ k: 'in', i: x.i, l, q: x.q })))]); },
  cancelorder: e => commit('Order canceled', [['orders', e.dataset.id, { ...S.orders[e.dataset.id], status: 'canceled' }]]),
  colors: e => { const [brand, ground] = e.dataset.v.split(','); setCfg({ brand, ground }); },
  listadd: e => { const k = e.dataset.k, a = clone(cfg()[k]); a.push(k === 'cats' ? 'New category' + (a.includes('New category') ? ' ' + a.length : '') : k === 'stands' ? { id: rid(5), name: 'New stand' } : { id: rid(5), name: 'New detail', type: 'text' }); setCfg({ [k]: a }); const el = document.getElementById(`${k}-${a.length - 1}`); el?.focus(); el?.select(); },
  listdel: e => { const k = e.dataset.k, n = +e.dataset.n, a = clone(cfg()[k]), x = a[n]; if (k !== 'fields' && a.length < 2) return toast('Keep at least one.'); if (k === 'stands' && items().some(i => qty(i.id, x.id))) return toast(`Move or count out the stock at ${x.name} first.`); if (k === 'cats' && items().some(i => i.cat === x)) return toast(`Items still use ${x}. Move them to another category first.`); a.splice(n, 1); setCfg({ [k]: a }, true); },
  export: e => { const v = e.dataset.v, c = cfg(); if (v === 'backup') return give(`stand-backup-${today()}.json`, JSON.stringify({ app: 'snack-stand', saved: new Date().toISOString(), data: S }), 'application/json');
    const rows = v === 'stock' ? [['Item', 'Category', ...c.stands.map(s => s.name), 'Total', 'Price', 'Cost', 'Supplier', ...c.fields.map(f => f.name)], ...items().map(i => [i.name, i.cat, ...c.stands.map(s => qty(i.id, s.id)), qty(i.id), price(i), num(i.cost), i.supplier, ...c.fields.map(f => i.custom[f.id] || '')])]
      : [['Date', 'Item', 'Quantity', 'Stand', 'Price'], ...D.ev.filter(x => x.k === 'sale' || x.k === 'hist').sort((a, b) => a.t - b.t).map(x => [E.dayKey(x.t), item(x.i)?.name || 'Removed item', x.q, stand(x.l), x.p ?? ''])]; give(`${v}-${today()}.csv`, '\ufeff' + E.toCSV(rows), 'text/csv'); },
  resample: async () => { await Local.clear('sample').catch(() => {}); S = sampleData(); undo.length = 0; for (const c of COLS) for (const [id, x] of Object.entries(S[c])) Local.write('sample', c, id, x).catch(() => {}); compute(); render(); toast('Sample reset.'); },
  start: () => { if (!live && !inClaude) live = { kind: 'device', manage: true, photo: asData }; $('#view').innerHTML = `<div class="panel"><h2>Start your own stand</h2><p style="margin:8px 0 16px">${inClaude ? 'It is saved with this page and shared with everyone you give Contributor or Editor access.' : 'It is saved in this browser.'} Stock and sales start at zero.</p><div class="row"><button class="go" data-a="begin" data-v="items">Keep this snack list</button><button data-a="begin" data-v="empty">Start empty</button><button class="text" data-a="nope">Not yet</button></div></div>`; },
  nope: () => render(), begin: e => { e.disabled = true; begin(e.dataset.v === 'items'); },
  auth: async e => { const me = await Cloud.me(); openDlg({ type: 'auth', me: !!me, tab: e.dataset.v === 'more' || me ? 'join' : 'in' }); }, authtab: e => { ui.dlg.tab = e.dataset.v; ui.dlg.err = ''; drawDlg(); },
  signout: async () => { if (pend.size) return toast('Some changes have not sent yet. Reconnect before signing out.'); await Cloud.signOut(); H.close?.(); location.hash = ''; location.reload(); },
  newcode: async () => { try { ui.people.code = await Cloud.newCode(H.school.id); render(); toast('New code made. The old one no longer works.'); } catch (e) { toast(e.message); } },
  kick: async e => { const id = e.dataset.id; if (ui.kick !== id) { ui.kick = id; return render(); } ui.kick = ''; try { await Cloud.setMember(H.school.id, id, null); await loadPeople(); } catch (x) { toast(x.message); } }
};
const asData = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
const copy = async t => { try { await navigator.clipboard.writeText(t); toast('Copied.'); } catch { toast('Copying is blocked here.'); } };
async function loadPeople() { const h = H; try { const [list, code, me] = await Promise.all([Cloud.people(h.school.id), h.manage ? Cloud.code(h.school.id) : null, Cloud.me()]); if (H === h) { ui.people = { list, code, me: me.id }; if (ui.view === 'setup') render(); } } catch { toast('Could not load the people list.'); } }
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) acts[b.dataset.a](b); else if (e.target === $('#dlg')) closeDlg(); });
$('#dlg').addEventListener('cancel', e => { e.preventDefault(); closeDlg(); });

// Fields that react while typing
document.addEventListener('input', e => {
  const t = e.target, k = t.dataset.i;
  if (k === 'q') { ui.q = t.value; render(); } else if (k === 'ed') ui.dlg.x[t.dataset.k] = t.value; else if (k === 'edc') (ui.dlg.x.custom ??= {})[t.dataset.k] = t.value;
  else if (k === 'zoom') { ui.dlg.crop.z = +t.value; drawCrop(); } else if (k === 'mv.q') ui.dlg.mv.q = t.value; else if (k === 'bulk.amount') { ui.bulk.amount = t.value; clearTimeout(t._t); t._t = setTimeout(render, 500); }
});
const changes = {
  sellAt: t => { ui.sellAt = t.value; render(); }, item: t => { ui.item = t.value; render(); }, sheet: t => ui.sheet = t.value, showPrice: t => ui.showPrice = t.checked, pick: t => { ui.picked[t.dataset.id] = t.checked; render(); }, scanDo: t => ui.scanDo = t.value,
  packs: t => { ui.order[t.dataset.id] = Math.max(0, Math.round(num(t.value))); render(); }, price: t => { const i = item(t.dataset.id), v = E.roundTo(Math.max(0, num(t.value, price(i))), .01); if (v !== price(i)) commit(`${i.name} is now ${money(v)}`, [['items', i.id, withPrice(i, v)]]); else render(); },
  avail: t => { const i = item(t.dataset.id); commit(`${i.name} is ${t.checked ? 'back on' : 'off'} the menu`, [['items', i.id, { ...S.items[i.id], off: !t.checked }]]); },
  photo: t => takePhoto(t.files[0]), linkto: t => t.value && tie(t.value, ui.dlg.unknown),
  shot: async t => { try { const im = await createImageBitmap(t.files[0]), k = Math.min(1, 1400 / Math.max(im.width, im.height)), cv = document.createElement('canvas'); cv.width = im.width * k; cv.height = im.height * k; cv.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, cv.width, cv.height); const r = await decode(cv); lastScan = ['', 0]; r ? scanned(r) : note('No code found in that photo. Move closer and try again.'); } catch { note('That picture could not be opened.'); } },
  list: t => { const k = t.dataset.k, a = clone(cfg()[k]), n = +t.dataset.n, v = t.value.trim(); if (!v || (k === 'cats' && a.includes(v))) return render(); if (k === 'cats') { const old = a[n]; a[n] = v; commit('Category renamed', [['config', 'main', { ...cfg(), cats: a }], ...items().filter(i => i.cat === old).map(i => ['items', i.id, { ...S.items[i.id], cat: v }]), ...Object.entries(S.events).filter(([, x]) => x.cat === old).map(([id, x]) => ['events', id, { ...x, cat: v }])]); } else { a[n].name = v; setCfg({ [k]: a }); } },
  ftype: t => { const a = clone(cfg().fields); a[+t.dataset.n].type = t.value; setCfg({ fields: a }); },
  import: async t => { const f = t.files[0]; if (!f) return; try { importFile(await f.text(), f.name); } catch (e) { toast(e instanceof SyntaxError ? 'That file could not be read.' : e.message); } t.value = ''; },
  role: async t => { try { await Cloud.setMember(H.school.id, t.dataset.id, t.value); toast('Access changed.'); } catch (e) { toast(e.message); } loadPeople(); }, school: t => { mem.set('school', t.value); location.reload(); }
};
document.addEventListener('change', e => {
  const t = e.target, k = t.dataset.i; if (t.id === 'loc') { ui.loc = t.value; mem.set('loc', ui.loc); return render(); } if (!k) return;
  if (changes[k]) return changes[k](t);
  if (k.startsWith('cfg.')) { const f = k.slice(4); let v = t.value.trim(); if (f === 'cover') v = Math.min(25, Math.max(1, Math.round(num(v, 7)))); if (f === 'service') v = +v; if (f === 'name' && !v) return render(); if (f === 'url' && v && !/^https?:\/\//.test(v)) { toast('Start the link with https://'); return render(); } setCfg({ [f]: v }); }
  else if (k.startsWith('bulk.')) { ui.bulk[k.slice(5)] = t.value; render(); } else if (k.startsWith('mv.') && k !== 'mv.q') { ui.dlg.mv[k.slice(3)] = t.value; drawDlg(); }
});
const forms = {
  event: f => { const v = Object.fromEntries(new FormData(f)); f.reset(); commit(`${v.name} added`, [['events', rid(7), { name: v.name.trim(), date: v.date, x: +v.x, cat: v.cat }]]); },
  code: f => { const v = f.code.value.trim(); f.reset(); if (v) { lastScan = ['', 0]; scanned(v); } },
  edit: async () => {
    const d = ui.dlg, x = d.x, old = d.id && item(d.id); if (d.busy) return; d.busy = true; d.err = '';
    const go = $('#dlg .go'); go.disabled = true; go.textContent = 'Saving…';
    try {
      if (d.crop) { const cv = $('#crop'), b = await new Promise(r => cv.toBlob(r, 'image/jpeg', .84)); x.photo = await (H.photo || asData)(b); delete d.crop; }
      const id = d.id || rid(7), p = Math.max(0, num(x.price)), y = { ...(S.items[id] || {}), name: x.name.trim(), cat: x.cat, unit: (x.unit || 'each').trim(), supplier: (x.supplier || '').trim(), barcode: (x.barcode || '').trim(), art: x.art || null, off: !!x.off, tags: S.items[id]?.tags || [], custom: x.custom || {}, n: x.n ?? Date.now() };
      for (const k of ['cost', 'min', 'lead', 'guess']) y[k] = Math.max(0, num(x[k])); y.pack = Math.max(1, Math.round(num(x.pack, 1))); y.lead = Math.min(10, y.lead);
      if (x.photo) y.photo = x.photo; else delete y.photo;
      y.prices = S.items[id]?.prices || []; if (!old || price(old) !== p) y.prices = [...y.prices, { from: Date.now(), price: p }];
      ui.dlg = { type: 'item', id, mv: old ? undefined : { k: 'count', q: 0, by: 'each', l: ui.loc || cfg().stands[0].id, to: '' } }; commit(old ? `${y.name} saved` : `${y.name} added. Now enter how many you have.`, [['items', id, y]]);
    } catch (e) { d.busy = false; d.err = 'Not saved: ' + (e.message || 'try again.'); if (ui.dlg === d) drawDlg(); }
  },
  auth: async f => {
    const d = ui.dlg, v = Object.fromEntries(new FormData(f)); if (d.busy) return; d.v = { ...v, password: '' }; d.busy = true; d.err = ''; const t = d.tab, b = f.querySelector('.go'); b.disabled = true; b.textContent = 'One moment…';
    try {
      if (!d.me) { t === 'in' || v.have ? await Cloud.signIn(v.email, v.password) : await Cloud.signUp(t, v.code, v.email, v.password); d.me = true; }
      if (t === 'join') mem.set('school', await Cloud.join(v.code, v.name)); if (t === 'create') mem.set('school', await Cloud.create(v.code, v.school, v.name));
      d.busy = false; schools = await Cloud.schools();
      if (!schools.length) { d.tab = 'join'; d.err = 'You are signed in but not in a school yet. Enter a school code.'; return drawDlg(); }
      closeDlg(); if (/^#join-/.test(location.hash)) history.replaceState(null, '', '#stock'); await openSchool();
    } catch (e) { d.busy = false; d.err = /Failed to fetch|NetworkError/.test(e.message) ? 'No connection. Try again in a moment.' : e.message; if (ui.dlg === d) drawDlg(); }
  }
};
document.addEventListener('submit', e => { const f = e.target.dataset.f; if (f) { e.preventDefault(); forms[f](e.target); } });

/* ---------- start ---------- */
let wantItem = '';
function route() {
  const h = location.hash.slice(1), m = /^item-([\w-]+)$/.exec(h), j = /^join-(\w+)$/.exec(h);
  if (m) { wantItem = m[1]; openWanted(); }
  else if (j && Cloud.sb && !inClaude) Cloud.me().then(me => openDlg({ type: 'auth', tab: 'join', me: !!me, v: { code: j[1] } }));
  else { ui.view = VIEWS[h] ? h : 'stock'; if (ui.view === 'setup' && H.kind === 'school') loadPeople(); render(); scrollTo(0, 0); }
}
function openWanted() { if (!wantItem || H.kind === 'wait' || (H.kind === 'sample' && dbState === 'wait')) return; const i = item(wantItem); if (!S.config.main) return; wantItem = ''; i ? openDlg({ type: 'item', id: i.id }) : toast('That item is not in this stand.'); }
addEventListener('hashchange', route);
function arrive(data) { S = Object.fromEntries(COLS.map(c => [c, { ...data[c] }])); overlay(); compute(); render(); openWanted(); }
function switchTo(h) { H = h; problem = ''; undo.length = 0; ui.basket = {}; ui.picked = {}; ui.item = ''; S = blank(); if (h.S) arrive(h.S); else { compute(); } }
async function openSample() {
  const kept = await Local.load('sample').catch(() => null), fresh = !kept?.config.main;
  if (H.kind !== 'wait') return;
  H = { kind: 'sample', manage: true, photo: asData }; S = fresh ? sampleData() : refreshSample(kept);
  if (fresh || S.config.sample.day !== kept.config.sample?.day) for (const c of COLS) for (const [id, x] of Object.entries(S[c])) Local.write('sample', c, id, x).catch(() => {});
  compute(); render(); openWanted();
}
async function openSchool() {
  const s = schools.find(x => x.id === mem.get('school')) || schools[0]; mem.set('school', s.id); H.close?.(); pend.clear();
  const early = []; let h = null; const on = { data: d => h ? H === h && arrive(d) : early.push(d), status: ok => { online = ok; mode(); }, error: m => { problem = m; mode(); } };
  h = await Cloud.open(s, on); const back = await Local.load('pend-' + s.id).catch(() => null);
  if (back) for (const c of COLS) for (const [id, doc] of Object.entries(back[c])) pend.set(c + '/' + id, { col: c, id, doc: doc.gone ? null : doc, v: 1 });
  switchTo(h); for (const k of pend.keys()) push(k); if (ui.view === 'setup') loadPeople();
}
async function boot(saved) {
  if (saved?.ui) Object.assign(ui, saved.ui, { dlg: null });
  const h = location.hash.slice(1); if (VIEWS[h]) ui.view = h;
  if (inClaude) {
    const slow = setTimeout(() => { if (dbState === 'wait') { dbState = 'slow'; openSample().then(openWanted); } }, 8000);
    artifactHome({
      data: d => { clearTimeout(slow); dbState = 'ready'; pendingData = d; settle(); }, error: m => { problem = m; mode(); }, status() {}
    }).then(x => { live = x; if (!x) { clearTimeout(slow); dbState = 'none'; if (H.kind === 'wait') openSample(); else mode(); } else settle(); });
    let pendingData; function settle() {
      if (!live || !pendingData) return;
      if (H === live) return arrive(pendingData);
      if (pendingData.config.main) { switchTo(live); if (ui.dlg?.type !== 'item' || !item(ui.dlg.id)) closeDlg(); }
      else if (H.kind === 'wait') openSample(); else mode();
    }
  } else {
    let done = false;
    if (Cloud.sb) try { if (await Cloud.me()) { schools = await Cloud.schools(); if (schools.length) { await openSchool(); done = true; } } } catch { $('#view').innerHTML = '<div class="panel"><h2>No connection</h2><p style="margin:8px 0 14px">Your school’s stand could not be loaded. Check the internet and try again.</p><button class="go" onclick="location.reload()">Try again</button></div>'; return; }
    if (!done) { const own = await Local.load('device').catch(() => null); if (own?.config.main) { switchTo({ kind: 'device', manage: true, photo: asData, S: own }); } else await openSample(); }
  }
  if (/^(item|join)-/.test(h)) route();
}
const redraw = new ResizeObserver(() => { if (ui.view === 'forecast' && $('#chart')) chart(); }); redraw.observe($('#view'));
setInterval(() => { if (H.kind !== 'wait' && !document.activeElement?.matches('input,select,textarea')) { compute(); render(); } }, 60000); // scheduled prices and a new day take effect without a reload
self.claude?.hot?.snapshot?.(() => ({ ui: { ...ui, dlg: null, people: null } }));
self.claude?.hot?.ready ? claude.hot.ready(boot) : boot(self.claude?.hot?.data);
}
