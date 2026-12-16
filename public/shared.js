// Shared pieces: the message link between controller and displays, and the
// holographic "cards" (content panels) that live on displays.

export const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * Message link. Uses the relay server (SSE + POST) when the page is served by
 * server.js, so phones/TVs/PCs on the LAN can talk. Falls back to
 * BroadcastChannel, which links windows of one browser (e.g. several monitors
 * on one PC) even when the files are opened straight from disk.
 */
export class Link {
  constructor(room, onMessage, id = uid()) {
    this.id = id;
    this.room = room;
    this.onMessage = onMessage;
    this.mode = 'connecting';
    this.queue = [];
    this.sending = false;
    this.ready = this.#connect();
  }

  async #connect() {
    let server = false;
    if (location.protocol.startsWith('http')) {
      try {
        const r = await fetch('/api/ping', { cache: 'no-store' });
        server = r.ok && (await r.json()).ok === true;
      } catch { /* static hosting */ }
    }
    if (server) {
      this.mode = 'lan';
      this.es = new EventSource(`/api/events?room=${encodeURIComponent(this.room)}`);
      this.es.onmessage = (e) => this.#receive(e.data);
      this.es.onopen = () => this.onStatus?.('lan');
      this.es.onerror = () => this.onStatus?.('reconnecting');
    } else {
      this.mode = 'local';
      this.bc = new BroadcastChannel(`stark-${this.room}`);
      this.bc.onmessage = (e) => this.#receive(e.data);
      this.onStatus?.('local');
    }
  }

  #receive(raw) {
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
    if (!msg || msg.from === this.id) return;
    if (msg.to && msg.to !== this.id && msg.to !== '*') return;
    this.onMessage(msg);
  }

  /** Send a message. `lossy` messages (cursor stream) collapse if backed up. */
  send(msg, lossy = false) {
    msg.from = this.id;
    if (this.mode === 'local') return this.bc.postMessage(JSON.stringify(msg));
    if (this.mode !== 'lan') { this.ready.then(() => this.send(msg, lossy)); return; }
    if (lossy) {
      const i = this.queue.findIndex((m) => m.lossy && m.msg.type === msg.type);
      if (i >= 0) { this.queue[i].msg = msg; return; }
    }
    this.queue.push({ msg, lossy });
    this.#pump();
  }

  async #pump() {
    if (this.sending) return;
    this.sending = true;
    while (this.queue.length) {
      const { msg } = this.queue.shift();
      try {
        await fetch(`/api/send?room=${encodeURIComponent(this.room)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(msg),
        });
      } catch { /* dropped; heartbeats resync state */ }
    }
    this.sending = false;
  }
}

/* ------------------------------------------------------------------ cards */

export const CARD_PRESETS = {
  clock: { type: 'clock', title: 'CHRONO' },
  radar: { type: 'radar', title: 'PERIMETER SCAN' },
  diag: { type: 'diag', title: 'ARC REACTOR // DIAGNOSTICS' },
  globe: { type: 'globe', title: 'GLOBAL NET' },
};

export function makeCard(partial) {
  return { id: uid(), x: 0.5, y: 0.5, w: 0.42, h: 0.46, ...partial };
}

/** Guess a card type from something the user pasted. */
export function cardFromInput(text) {
  const t = text.trim();
  if (!t) return null;
  if (/^data:image\//.test(t) || /\.(png|jpe?g|gif|webp|svg|avif)(\?.*)?$/i.test(t)) {
    return makeCard({ type: 'image', title: 'IMAGE', data: { url: t } });
  }
  if (/\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(t)) {
    return makeCard({ type: 'video', title: 'VIDEO FEED', data: { url: t } });
  }
  const yt = t.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})/);
  if (yt) {
    return makeCard({
      type: 'web', title: 'YOUTUBE',
      data: { url: `https://www.youtube.com/embed/${yt[1]}?autoplay=1&mute=1` },
    });
  }
  if (/^https?:\/\//i.test(t)) {
    return makeCard({ type: 'web', title: new URL(t).hostname.toUpperCase(), data: { url: t } });
  }
  return makeCard({ type: 'note', title: 'MEMO', data: { text: t } });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Build the DOM body of a card. Returns {el, dispose}. */
export function renderCardBody(card) {
  const el = document.createElement('div');
  el.className = `card-body card-${card.type}`;
  let timer = null;

  switch (card.type) {
    case 'clock': {
      el.innerHTML = '<div class="clock-time"></div><div class="clock-date"></div>';
      const tick = () => {
        const d = new Date();
        el.firstChild.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        el.lastChild.textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();
      };
      tick();
      timer = setInterval(tick, 1000);
      break;
    }
    case 'radar': {
      const blips = Array.from({ length: 6 }, () => {
        const a = Math.random() * Math.PI * 2, r = 15 + Math.random() * 30;
        return `<circle class="blip" cx="${50 + Math.cos(a) * r}" cy="${50 + Math.sin(a) * r}" r="1.4" style="animation-delay:${(-Math.random() * 4).toFixed(2)}s"/>`;
      }).join('');
      el.innerHTML = `<svg viewBox="0 0 100 100" class="radar">
        <circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="32"/><circle cx="50" cy="50" r="18"/>
        <line x1="4" y1="50" x2="96" y2="50"/><line x1="50" y1="4" x2="50" y2="96"/>
        <g class="sweep"><path d="M50 50 L50 4 A46 46 0 0 1 82.5 17.5 Z"/></g>${blips}</svg>`;
      break;
    }
    case 'diag': {
      const rows = ['OUTPUT', 'PALLADIUM', 'THRUST', 'SHIELD', 'COOLANT', 'UPLINK'];
      el.innerHTML = `<div class="reactor small"><i></i><i></i><i></i></div><div class="bars">${rows
        .map((r) => `<div class="bar"><span>${r}</span><b><em></em></b><code>0%</code></div>`).join('')}</div>`;
      const upd = () => el.querySelectorAll('.bar').forEach((b) => {
        const v = 40 + Math.random() * 60;
        b.querySelector('em').style.width = `${v}%`;
        b.querySelector('code').textContent = `${v.toFixed(0)}%`;
      });
      upd();
      timer = setInterval(upd, 1400);
      break;
    }
    case 'globe': {
      const lines = Array.from({ length: 7 }, (_, i) => `<ellipse cx="50" cy="50" rx="${6 + i * 7}" ry="44" class="mer" style="animation-delay:${-i * 0.9}s"/>`).join('');
      el.innerHTML = `<svg viewBox="0 0 100 100" class="globe"><circle cx="50" cy="50" r="44"/>
        <ellipse cx="50" cy="50" rx="44" ry="14"/><ellipse cx="50" cy="30" rx="36" ry="9"/><ellipse cx="50" cy="70" rx="36" ry="9"/>
        <g class="spin">${lines}</g></svg>`;
      break;
    }
    case 'note':
      el.innerHTML = `<p>${esc(card.data?.text || '')}</p>`;
      break;
    case 'image':
      el.innerHTML = `<img alt="" src="${esc(card.data.url)}">`;
      break;
    case 'video':
      el.innerHTML = `<video src="${esc(card.data.url)}" autoplay muted loop playsinline></video>`;
      break;
    case 'web':
      el.innerHTML = `<iframe src="${esc(card.data.url)}" allow="autoplay; fullscreen" referrerpolicy="no-referrer"></iframe>`;
      break;
    default:
      el.textContent = card.type;
  }
  return { el, dispose: () => clearInterval(timer) };
}

/* ------------------------------------------------------------------ sound */

let ctx;
/** Tiny synthesized UI blips; no audio files needed. */
export function blip(kind) {
  try {
    ctx ||= new AudioContext();
    const tones = {
      lock: [880, 0.05], grab: [520, 0.09], drop: [1320, 0.12],
      possess: [220, 0.35], release: [660, 0.2], click: [1600, 0.03],
    };
    const [f, dur] = tones[kind] || [700, 0.05];
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = kind === 'possess' ? 'sawtooth' : 'sine';
    o.frequency.setValueAtTime(f, ctx.currentTime);
    if (kind === 'possess') o.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + dur);
    if (kind === 'drop') o.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + dur);
    g.gain.setValueAtTime(0.07, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + dur);
  } catch { /* audio blocked until first user gesture */ }
}
