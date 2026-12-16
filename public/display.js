// A display (TV / monitor). Shows holographic cards, reacts when the
// controller points at it, hands cards over when grabbed, receives thrown
// cards, and can be "possessed": driven by the controller's hand as a cursor.

import { Link, CARD_PRESETS, makeCard, renderCardBody, blip } from './shared.js';

const params = new URLSearchParams(location.search);
const room = params.get('room') || 'stark';
let name = params.get('name') || localStorage.getItem('stark-display-name');

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const cursorEl = $('#cursor');

if (!name) {
  document.body.classList.add('setup');
  $('#setup-name').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#setup-input').value.trim();
    if (!v) return;
    localStorage.setItem('stark-display-name', v);
    params.set('name', v);
    location.search = params.toString();
  });
} else {
  start();
}

function start() {
  const id = `d-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const storeKey = `stark-cards-${room}-${id}`;
  document.title = `${name} · Stark Display`;
  $('#idle-name').textContent = name;
  $('#name-tag').textContent = `${name} · room ${room}`;

  /** @type {Array} ordered back-to-front */
  let cards;
  try { cards = JSON.parse(localStorage.getItem(storeKey)); } catch { /* fresh */ }
  if (!Array.isArray(cards)) {
    // Seed each display with a different demo panel so there is something to grab.
    const presets = Object.values(CARD_PRESETS);
    const h = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    cards = [makeCard({ ...presets[h % presets.length] })];
  }

  const live = new Map(); // card id -> {el, dispose}
  let controller = null; // id of controller that possesses us
  let focusTimer = null;

  const link = new Link(room, onMessage, id);
  link.onStatus = (s) => {
    const el = $('#status');
    el.textContent = s === 'lan' ? 'Linked · LAN' : s === 'local' ? 'Linked · this browser' : 'Reconnecting…';
    el.classList.toggle('ok', s !== 'reconnecting');
    if (s !== 'reconnecting') announce();
  };

  function save() {
    // Data-URL images can be large; storage failure just means no persistence.
    try { localStorage.setItem(storeKey, JSON.stringify(cards)); } catch { /* quota */ }
  }

  function announce() {
    link.send({
      type: 'hello', name,
      cards: cards.map((c) => ({ id: c.id, type: c.type, title: c.title })),
      possessed: !!controller,
    });
  }
  setInterval(announce, 2500);

  function changed() { save(); render(); announce(); }

  /* --------------------------------------------------------------- render */
  function render() {
    document.body.classList.toggle('has-cards', cards.length > 0);
    const keep = new Set(cards.map((c) => c.id));
    for (const [cid, v] of live) {
      if (!keep.has(cid)) { v.dispose(); v.el.remove(); live.delete(cid); }
    }
    cards.forEach((c, i) => {
      let v = live.get(c.id);
      if (!v) {
        const el = document.createElement('div');
        el.className = 'card';
        el.dataset.id = c.id;
        el.innerHTML = `<div class="card-head"><span class="label"></span>
          <button data-act="max" title="Maximize">⤢</button><button data-act="close" title="Dismiss">✕</button></div>`;
        el.querySelector('.label').textContent = c.title || c.type;
        const body = renderCardBody(c);
        el.append(body.el);
        stage.append(el);
        v = { el, dispose: body.dispose };
        live.set(c.id, v);
        if (c.arrive) {
          el.classList.add('arrive');
          el.addEventListener('animationend', () => el.classList.remove('arrive'), { once: true });
          delete c.arrive;
        }
      }
      const s = v.el.style;
      const max = c.max;
      s.left = `${(max ? 0.5 : c.x) * 100}%`;
      s.top = `${(max ? 0.5 : c.y) * 100}%`;
      s.width = `${(max ? 0.96 : c.w) * 100}vw`;
      s.height = `${(max ? 0.9 : c.h) * 100}vh`;
      s.zIndex = String(i + 1);
    });
  }

  function topCard() { return cards[cards.length - 1]; }
  function raise(c) { cards = cards.filter((x) => x !== c).concat(c); }

  function setFocus(on) {
    for (const v of live.values()) v.el.classList.remove('focus');
    const t = topCard();
    if (on && t) live.get(t.id)?.el.classList.add('focus');
  }

  /* ------------------------------------------------------------- messages */
  function onMessage(m) {
    switch (m.type) {
      case 'roll':
        announce();
        break;
      case 'target':
        if (m.to !== id) break;
        document.body.classList.toggle('targeted', m.on);
        setFocus(m.on);
        clearTimeout(focusTimer);
        // Safety: drop the lock if the controller vanishes mid-target.
        if (m.on) focusTimer = setTimeout(() => { document.body.classList.remove('targeted'); setFocus(false); }, 4000);
        if (m.on) blip('lock');
        break;
      case 'grab': {
        if (m.to !== id) break;
        const c = topCard();
        link.send({ type: 'grabbed', to: m.from, req: m.req, source: id, card: c || null });
        if (!c) break;
        blip('grab');
        const v = live.get(c.id);
        cards = cards.filter((x) => x !== c);
        if (v) {
          // Animate out, then let render() clean it up.
          live.delete(c.id);
          v.el.classList.add('leave');
          setTimeout(() => { v.dispose(); v.el.remove(); }, 400);
        }
        changed();
        break;
      }
      case 'drop':
      case 'add': {
        if (m.to !== id || !m.card) break;
        const c = { ...m.card, arrive: true, max: false };
        // Land roughly where the hand was heading, else center.
        c.x = clamp(m.at?.x ?? 0.5, 0.22, 0.78);
        c.y = clamp(m.at?.y ?? 0.5, 0.25, 0.75);
        // Cascade so a new panel never hides exactly behind/over another.
        for (let i = 0; i < 6 && cards.some((k) => Math.hypot(k.x - c.x, k.y - c.y) < 0.04); i++) {
          c.x = clamp(c.x + 0.05, 0.22, 0.78);
          c.y = clamp(c.y + 0.06, 0.25, 0.75);
        }
        cards = cards.filter((x) => x.id !== c.id).concat(c);
        blip('drop');
        changed();
        break;
      }
      case 'possess':
        if (m.to !== id) break;
        controller = m.on ? m.from : null;
        document.body.classList.toggle('possessed', !!controller);
        if (!controller) endPointer();
        blip(m.on ? 'possess' : 'release');
        announce();
        break;
      case 'cursor':
        if (m.to !== id || m.from !== controller) break;
        remotePointer(m.x * innerWidth, m.y * innerHeight, m.down);
        break;
      case 'clear':
        if (m.to !== id) break;
        cards = [];
        changed();
        break;
    }
  }

  /* ------------------------------------------------------- pointer logic
     One code path for the remote (possessed) hand cursor and the local mouse:
     press on a card to raise + drag it; press-release on a button clicks it. */
  let press = null;

  function pointerDown(x, y) {
    const el = document.elementFromPoint(x, y);
    const cardEl = el?.closest('.card');
    const btn = el?.closest('button');
    const c = cardEl && cards.find((k) => k.id === cardEl.dataset.id);
    press = { x, y, btn, card: c, moved: false, ox: c ? c.x * innerWidth - x : 0, oy: c ? c.y * innerHeight - y : 0 };
    if (c) { raise(c); render(); }
  }

  function pointerMove(x, y) {
    if (!press) return;
    if (Math.hypot(x - press.x, y - press.y) > 12) press.moved = true;
    const c = press.card;
    if (c && press.moved && !press.btn) {
      c.max = false;
      // Keep at least a third of the panel on screen.
      c.x = clamp((x + press.ox) / innerWidth, c.w * 0.2, 1 - c.w * 0.2);
      c.y = clamp((y + press.oy) / innerHeight, c.h * 0.2, 1 - c.h * 0.2);
      render();
    }
  }

  function pointerUp() {
    if (!press) return;
    const { btn, card, moved } = press;
    press = null;
    if (btn && !moved && card) {
      blip('click');
      if (btn.dataset.act === 'close') cards = cards.filter((k) => k !== card);
      if (btn.dataset.act === 'max') card.max = !card.max;
    }
    changed();
  }

  function endPointer() { if (press) pointerUp(); cursorEl.classList.remove('down'); }

  let wasDown = false;
  function remotePointer(x, y, down) {
    cursorEl.style.transform = `translate(${x}px, ${y}px)`;
    cursorEl.style.left = '0';
    cursorEl.style.top = '0';
    cursorEl.classList.toggle('down', down);
    if (down && !wasDown) pointerDown(x, y);
    else if (down) pointerMove(x, y);
    else if (wasDown) pointerUp();
    wasDown = down;
  }

  stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); pointerDown(e.clientX, e.clientY); });
  stage.addEventListener('pointermove', (e) => pointerMove(e.clientX, e.clientY));
  stage.addEventListener('pointerup', pointerUp);
  addEventListener('resize', render);
  addEventListener('keydown', (e) => { if (e.key === 'f') document.documentElement.requestFullscreen?.(); });
  addEventListener('beforeunload', () => link.send({ type: 'bye' }));

  render();
}

function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
