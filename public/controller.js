// The controller: webcam hand tracking -> gestures -> commands for displays.
//
// Every display has a position in "pointing space" (the normalised 0..1 area
// of the camera view). Point at that spot to lock the display, pinch to grab
// its top panel, release over another display (or flick toward it) to pass it
// on, hold a fist to possess the display and drive it with your hand.

import { Link, CARD_PRESETS, makeCard, cardFromInput, blip, uid } from './shared.js';
import { readHand } from './gestures.js';

const params = new URLSearchParams(location.search);
const room = params.get('room') || 'stark';
const $ = (s) => document.querySelector(s);
const video = $('#video');
const canvas = $('#overlay');
const g = canvas.getContext('2d');

const HOLD_MS = 650;        // fist / palm must be held this long
const LOCK_RADIUS = 0.2;    // how close the cursor must be to a display marker
const THROW_SPEED = 1.6;    // cursor units / second that counts as a flick

/* ---------------------------------------------------------------- state */
const displays = new Map(); // id -> {id, name, cards, seen, possessed}
const positions = JSON.parse(localStorage.getItem(`stark-pos-${room}`) || '{}');
let input = 'none';         // 'camera' | 'mouse' | 'none'
let hand = null;            // latest reading from gestures.js / mouse
let state = 'idle';         // idle | grabbing | holding | possess
let target = null;          // locked display id
let lastTarget = null;
let held = null;            // {card, source}
let possessed = null;       // display id
let grabReq = null;
let calibrating = [];       // queue of display ids waiting to be aimed
let poseSince = { pose: null, t: 0 };
let wasPinch = false;
const trail = [];           // recent cursor samples for flick detection

const link = new Link(room, onMessage);
link.onStatus = (s) => {
  $('#link-status').textContent = s === 'lan' ? 'Linked over LAN' : s === 'local' ? 'Linked to windows in this browser' : 'Reconnecting…';
  if (s !== 'reconnecting') link.send({ type: 'roll' });
};
link.ready.then(() => link.send({ type: 'roll' }));

function onMessage(m) {
  if (m.type === 'hello') {
    const known = displays.has(m.from);
    displays.set(m.from, { id: m.from, name: m.name, cards: m.cards || [], seen: Date.now() });
    if (!known) renderList();
    else updateListCounts();
  } else if (m.type === 'bye') {
    displays.delete(m.from);
    if (target === m.from) target = null;
    renderList();
  } else if (m.type === 'grabbed') {
    const current = grabReq && m.req === grabReq.req;
    if (current) grabReq = null;
    if (m.card && current && state === 'grabbing') {
      held = { card: m.card, source: m.source };
      state = 'holding';
      blip('grab');
    } else if (m.card) {
      // We gave up waiting (or moved on); put it back where it came from.
      link.send({ type: 'drop', to: m.source, card: m.card });
    } else if (current && state === 'grabbing') {
      state = 'idle';
    }
  }
}

// Forget displays that stopped sending heartbeats.
setInterval(() => {
  let gone = false;
  for (const [id, d] of displays) if (Date.now() - d.seen > 8000) { displays.delete(id); gone = true; }
  if (gone) renderList();
}, 2000);

/* ------------------------------------------------------- display layout */
function posOf(id) {
  if (positions[id]) return positions[id];
  // Uncalibrated displays spread left-to-right, alphabetically (stable order).
  const free = [...displays.values()].filter((d) => !positions[d.id])
    .sort((a, b) => a.name.localeCompare(b.name)).map((d) => d.id);
  const i = free.indexOf(id), n = free.length;
  return { x: (i + 1) / (n + 1), y: 0.42, auto: true };
}
function savePositions() { localStorage.setItem(`stark-pos-${room}`, JSON.stringify(positions)); }

function nearestDisplay(p, radius = LOCK_RADIUS) {
  let best = null, bd = radius;
  for (const id of displays.keys()) {
    const q = posOf(id);
    const d = Math.hypot(q.x - p.x, (q.y - p.y) * 0.8);
    if (d < bd) { bd = d; best = id; }
  }
  return best;
}

/** Where a flick would land: the display best aligned with the motion. */
function throwTarget(p, v) {
  const speed = Math.hypot(v.x, v.y);
  if (speed < THROW_SPEED) return null;
  let best = null, bestScore = 0.75; // must be within ~40° of the flick
  for (const id of displays.keys()) {
    const q = posOf(id);
    const dx = q.x - p.x, dy = q.y - p.y, dist = Math.hypot(dx, dy);
    if (dist < 0.05) continue;
    const align = (dx * v.x + dy * v.y) / (dist * speed);
    const score = align - dist * 0.1;
    if (score > bestScore) { bestScore = score; best = id; }
  }
  return best;
}

/* ------------------------------------------------------------- sidebar */
function renderList() {
  const box = $('#displays');
  if (!displays.size) {
    box.innerHTML = `<div class="empty muted">No displays yet. On each TV or monitor open
      <code>${location.origin.startsWith('http') ? location.origin : '…'}/display?name=Kitchen%20TV</code>
      — or press <b>Open display window</b> to try it on this computer.</div>`;
    return;
  }
  box.innerHTML = '';
  for (const d of displays.values()) {
    const el = document.createElement('div');
    el.className = 'disp';
    el.dataset.id = d.id;
    el.innerHTML = `<b></b><small></small><button class="btn">Aim</button>`;
    el.querySelector('b').textContent = d.name;
    el.querySelector('.btn').onclick = () => startCalibration([d.id]);
    box.append(el);
  }
  updateListCounts();
}
function updateListCounts() {
  for (const el of document.querySelectorAll('.disp')) {
    const d = displays.get(el.dataset.id);
    if (!d) continue;
    const p = posOf(d.id);
    el.querySelector('small').textContent = `${d.cards.length} panel${d.cards.length === 1 ? '' : 's'} · ${p.auto ? 'auto-placed' : 'aimed'}`;
    el.classList.toggle('locked', target === d.id);
  }
}
renderList();

function startCalibration(ids) {
  calibrating = ids.slice();
  hint();
}

$('#btn-calibrate').onclick = () => startCalibration([...displays.keys()]);
$('#btn-open').onclick = () => {
  const n = displays.size + 1;
  const names = ['Main Screen', 'Left Monitor', 'Right Monitor', 'Workshop TV', 'Lab Wall'];
  const name = names[n - 1] || `Display ${n}`;
  const page = location.protocol === 'file:' ? 'display.html' : 'display';
  window.open(`${page}?name=${encodeURIComponent(name)}&room=${encodeURIComponent(room)}`,
    `display-${n}`, `width=900,height=560,left=${60 + n * 60},top=${60 + n * 40}`);
};

function beamTarget() { return target || lastTarget || displays.keys().next().value; }
$('#btn-send').onclick = () => {
  const card = cardFromInput($('#compose').value);
  const to = beamTarget();
  if (!card || !to) return;
  link.send({ type: 'add', to, card });
  $('#compose').value = '';
  blip('drop');
};
$('#btn-preset').onclick = () => {
  const to = beamTarget();
  if (!to) return;
  const presets = Object.values(CARD_PRESETS);
  link.send({ type: 'add', to, card: makeCard({ ...presets[Math.floor(Math.random() * presets.length)] }) });
  blip('drop');
};
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragover'); });
addEventListener('dragleave', () => document.body.classList.remove('dragover'));
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  const to = beamTarget();
  if (!file || !to) {
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (text) $('#compose').value = text;
    return;
  }
  if (!file.type.startsWith('image/') || file.size > 4e6) { $('#drop-hint').textContent = 'Images up to 4 MB only.'; return; }
  const r = new FileReader();
  r.onload = () => link.send({ type: 'add', to, card: makeCard({ type: 'image', title: file.name.toUpperCase(), data: { url: r.result } }) });
  r.readAsDataURL(file);
});

/* ---------------------------------------------------------------- input */
$('#btn-cam').onclick = startCamera;
$('#btn-mouse').onclick = () => setInput(input === 'mouse' ? 'none' : 'mouse');

function setInput(mode) {
  input = mode;
  $('#btn-cam').classList.toggle('on', mode === 'camera');
  $('#btn-mouse').classList.toggle('on', mode === 'mouse');
  if (mode !== 'camera' && video.srcObject) {
    video.srcObject.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }
  if (mode === 'none') { hand = null; }
  hint();
}

// Mouse mode stands in for the hand: handy for testing and setup.
const mouse = { x: 0.5, y: 0.5, down: false, space: false, esc: false, inside: false };
const view = $('#view');
view.addEventListener('pointermove', (e) => {
  const r = view.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) / r.width;
  mouse.y = (e.clientY - r.top) / r.height;
  mouse.inside = true;
});
view.addEventListener('pointerleave', () => { mouse.inside = false; });
view.addEventListener('pointerdown', (e) => { if (input === 'mouse') { view.setPointerCapture(e.pointerId); mouse.down = true; } });
view.addEventListener('pointerup', () => { mouse.down = false; });
addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space') { mouse.space = true; e.preventDefault(); }
  if (e.key === 'Escape') { mouse.esc = true; if (possessed) release(); }
});
addEventListener('keyup', (e) => {
  if (e.code === 'Space') mouse.space = false;
  if (e.key === 'Escape') mouse.esc = false;
});

let landmarker = null;
async function startCamera() {
  if (input === 'camera') return setInput('none');
  $('#hint').textContent = 'Loading hand tracking…';
  try {
    if (!landmarker) landmarker = await loadLandmarker();
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: 'user' } });
    video.srcObject = stream;
    await video.play();
    setInput('camera');
  } catch (err) {
    console.error(err);
    $('#hint').textContent = `Camera unavailable: ${err.message || err}. Try mouse mode.`;
  }
}

async function loadLandmarker() {
  // Prefer the copy served by server.js (works offline on the LAN), else CDN.
  const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  let base = '/vendor/mediapipe';
  let vision;
  try { vision = await import(`${base}/vision_bundle.mjs`); } catch {
    base = CDN;
    vision = await import(`${CDN}/vision_bundle.mjs`);
  }
  const files = await vision.FilesetResolver.forVisionTasks(`${base}/wasm`);
  let model = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
  try {
    const info = await (await fetch('/api/info')).json();
    if (info.localModel) model = '/vendor/hand_landmarker.task';
  } catch { /* no server */ }
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: model, delegate },
    runningMode: 'VIDEO', numHands: 1,
    minHandDetectionConfidence: 0.6, minTrackingConfidence: 0.5,
  });
  try { return await vision.HandLandmarker.createFromOptions(files, opts('GPU')); }
  catch { return vision.HandLandmarker.createFromOptions(files, opts('CPU')); }
}

/* ----------------------------------------------------------- main loop */
let lastVideoTime = -1;
let pinchState = false;
let smooth = null;

function sample(now) {
  if (input === 'mouse') {
    if (!mouse.inside && !mouse.down) return null;
    return {
      x: mouse.x, y: mouse.y, pinch: mouse.down,
      pose: mouse.space ? 'fist' : mouse.esc ? 'palm' : mouse.down ? 'pinch' : 'point',
      landmarks: null,
    };
  }
  if (input === 'camera' && landmarker && video.readyState >= 2) {
    if (video.currentTime === lastVideoTime) return hand;
    lastVideoTime = video.currentTime;
    const res = landmarker.detectForVideo(video, now);
    const lm = res.landmarks?.[0];
    if (!lm) { smooth = null; return null; }
    const r = readHand(lm, pinchState);
    pinchState = r.pinch;
    // Low-pass the cursor; follow faster when moving fast so it isn't laggy.
    if (!smooth) smooth = { x: r.x, y: r.y };
    const d = Math.hypot(r.x - smooth.x, r.y - smooth.y);
    const a = Math.min(0.85, 0.25 + d * 6);
    smooth.x += (r.x - smooth.x) * a;
    smooth.y += (r.y - smooth.y) * a;
    return { ...r, x: smooth.x, y: smooth.y, landmarks: lm };
  }
  return null;
}

let lastTargetPing = 0;
function setTarget(id, now) {
  if (id === target) {
    if (id && now - lastTargetPing > 1500) { link.send({ type: 'target', to: id, on: true }); lastTargetPing = now; }
    return;
  }
  if (target) link.send({ type: 'target', to: target, on: false });
  target = id;
  if (id) { lastTarget = id; link.send({ type: 'target', to: id, on: true }); lastTargetPing = now; blip('lock'); }
  updateListCounts();
}

function possess(id) {
  setTarget(null, performance.now());
  possessed = id;
  state = 'possess';
  link.send({ type: 'possess', to: id, on: true });
  blip('possess');
}
function release() {
  if (!possessed) return;
  link.send({ type: 'cursor', to: possessed, x: 0.5, y: 0.5, down: false });
  link.send({ type: 'possess', to: possessed, on: false });
  possessed = null;
  state = 'idle';
  blip('release');
}

let lastCursorSend = 0;
function step(now) {
  hand = sample(now);

  const pose = hand?.pose ?? null;
  if (pose !== poseSince.pose) poseSince = { pose, t: now };
  const heldFor = now - poseSince.t;
  const pinch = !!hand?.pinch;
  const pinchDown = pinch && !wasPinch;
  const pinchUp = !pinch && wasPinch;
  wasPinch = pinch;

  if (hand) {
    trail.push({ x: hand.x, y: hand.y, t: now });
    while (trail.length && now - trail[0].t > 120) trail.shift();
  } else trail.length = 0;

  if (state === 'possess') {
    if (!displays.has(possessed)) { possessed = null; state = 'idle'; }
    else if (pose === 'palm' && heldFor > HOLD_MS) release();
    else if (hand && now - lastCursorSend > 33) {
      // The middle of the camera view maps onto the whole possessed screen.
      const x = clamp((hand.x - 0.12) / 0.76, 0, 1), y = clamp((hand.y - 0.12) / 0.76, 0, 1);
      link.send({ type: 'cursor', to: possessed, x, y, down: pinch }, true);
      lastCursorSend = now;
    }
  } else if (calibrating.length) {
    setTarget(null, now);
    if (hand && pinchDown) {
      const id = calibrating.shift();
      positions[id] = { x: hand.x, y: hand.y };
      savePositions();
      blip('drop');
      updateListCounts();
    }
  } else if (state === 'idle') {
    setTarget(hand ? nearestDisplay(hand) : null, now);
    if (pinchDown && target) {
      grabReq = { req: uid(), t: now, from: target };
      state = 'grabbing';
      link.send({ type: 'grab', to: target, req: grabReq.req });
    } else if (pose === 'fist' && heldFor > HOLD_MS && target) {
      possess(target);
    }
  } else if (state === 'grabbing') {
    if (now - (grabReq?.t ?? 0) > 1500 || !pinch) { state = 'idle'; }
  } else if (state === 'holding') {
    setTarget(hand ? nearestDisplay(hand, LOCK_RADIUS * 1.4) : null, now);
    if (pinchUp || !hand) {
      const v = velocity();
      const thrown = hand ? throwTarget(hand, v) : null;
      const to = thrown || target || held.source;
      const dest = displays.has(to) ? to : held.source;
      link.send({ type: 'drop', to: dest, card: held.card, at: thrown ? { x: 0.5 + Math.sign(v.x) * -0.2, y: 0.5 } : undefined });
      blip('drop');
      held = null;
      state = 'idle';
      setTarget(null, now);
    }
  }

  draw(now, pose, heldFor);
  hint();
  requestAnimationFrame(step);
}
requestAnimationFrame(step);

function velocity() {
  if (trail.length < 2) return { x: 0, y: 0 };
  const a = trail[0], b = trail[trail.length - 1];
  const dt = Math.max(1, b.t - a.t) / 1000;
  return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
}

/* ---------------------------------------------------------------- drawing */
const HOLO = '#4fe3ff', HOT = '#ffb648';
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];

function draw(now, pose, heldFor) {
  const dpr = devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (canvas.width !== W * dpr || canvas.height !== H * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = '11px ui-monospace, Menlo, monospace';
  g.textAlign = 'center';

  // Possession: draw the mapped screen area instead of the room map.
  if (state === 'possess') {
    const name = displays.get(possessed)?.name ?? '';
    g.strokeStyle = HOLO; g.lineWidth = 1.5; g.setLineDash([6, 6]);
    g.strokeRect(0.12 * W, 0.12 * H, 0.76 * W, 0.76 * H);
    g.setLineDash([]);
    g.fillStyle = HOLO;
    g.fillText(`POSSESSING ${name.toUpperCase()} — THIS BOX IS ITS SCREEN`, W / 2, 0.12 * H - 10);
  } else {
    // Display markers.
    for (const d of displays.values()) {
      const p = posOf(d.id);
      const x = p.x * W, y = p.y * H;
      const locked = d.id === target;
      const r = locked ? 46 + Math.sin(now / 120) * 3 : 36;
      g.strokeStyle = locked ? HOT : HOLO;
      g.globalAlpha = calibrating[0] === d.id ? 0.3 + 0.7 * Math.abs(Math.sin(now / 200)) : 1;
      g.lineWidth = locked ? 2.5 : 1.2;
      hex(x, y, r);
      g.lineWidth = 1;
      g.globalAlpha *= 0.4;
      hex(x, y, r * 0.7);
      g.globalAlpha = 1;
      g.fillStyle = locked ? HOT : '#cfefff';
      g.font = '600 13px system-ui, sans-serif';
      g.fillText(d.name.toUpperCase(), x, y + r + 20);
      g.font = '11px ui-monospace, Menlo, monospace';
      g.fillStyle = locked ? HOT : HOLO;
      g.fillText(`${d.cards.length} PANEL${d.cards.length === 1 ? '' : 'S'}${p.auto ? '' : ' · AIMED'}`, x, y + 4);
      // Lock radius ring when close.
      if (locked) {
        g.strokeStyle = 'rgba(255,182,72,.25)';
        g.beginPath(); g.arc(x, y, LOCK_RADIUS * W, 0, Math.PI * 2); g.stroke();
      }
    }
  }

  if (!hand) return;

  if (hand.landmarks) {
    g.strokeStyle = 'rgba(79,227,255,.55)';
    g.lineWidth = 1.5;
    const P = (i) => [(1 - hand.landmarks[i].x) * W, hand.landmarks[i].y * H];
    g.beginPath();
    for (const [a, b] of BONES) { g.moveTo(...P(a)); g.lineTo(...P(b)); }
    g.stroke();
    g.fillStyle = HOLO;
    for (let i = 0; i < 21; i++) { const [x, y] = P(i); g.fillRect(x - 2, y - 2, 4, 4); }
  }

  // Cursor reticle with hold-progress arc.
  const cx = hand.x * W, cy = hand.y * H;
  const col = hand.pinch ? HOT : HOLO;
  g.strokeStyle = col; g.lineWidth = 2;
  g.beginPath(); g.arc(cx, cy, hand.pinch ? 10 : 16, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + now / 900;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * 22, cy + Math.sin(a) * 22); g.lineTo(cx + Math.cos(a) * 30, cy + Math.sin(a) * 30); g.stroke();
  }
  const charging = (pose === 'fist' && target && state === 'idle') || (pose === 'palm' && state === 'possess');
  if (charging) {
    g.strokeStyle = pose === 'fist' ? HOT : HOLO; g.lineWidth = 4;
    g.beginPath(); g.arc(cx, cy, 38, -Math.PI / 2, -Math.PI / 2 + Math.min(1, heldFor / HOLD_MS) * Math.PI * 2); g.stroke();
  }

  if (state === 'holding' && held) {
    const w = 150, h = 92;
    g.save();
    g.globalAlpha = 0.9;
    g.fillStyle = 'rgba(10,40,58,.85)'; g.strokeStyle = HOT; g.lineWidth = 1.5;
    g.fillRect(cx + 26, cy - h - 10, w, h); g.strokeRect(cx + 26, cy - h - 10, w, h);
    g.fillStyle = HOT; g.textAlign = 'left';
    g.fillText((held.card.title || held.card.type).toUpperCase().slice(0, 22), cx + 36, cy - h + 8);
    g.fillStyle = '#cfefff';
    g.fillText(`FROM ${(displays.get(held.source)?.name || '?').toUpperCase()}`.slice(0, 22), cx + 36, cy - 22);
    g.restore();
  }
}

function hex(x, y, r) {
  g.beginPath();
  for (let i = 0; i <= 6; i++) {
    const a = Math.PI / 6 + i * Math.PI / 3;
    g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  g.stroke();
}

/* ---------------------------------------------------------------- hints */
let lastHint = '';
function hint() {
  let text, mode;
  if (input === 'none') { text = 'Start the camera, or use mouse mode'; mode = 'Standby'; }
  else if (calibrating.length) {
    text = `Point where ${displays.get(calibrating[0])?.name ?? 'the display'} is, then pinch`;
    mode = 'Calibrating';
  } else if (state === 'possess') { text = 'Pinch to click / drag · hold open palm to release'; mode = 'Possession'; }
  else if (state === 'holding') { text = 'Release over a display — or flick toward one'; mode = 'Carrying panel'; }
  else if (!displays.size) { text = 'Waiting for displays to come online…'; mode = 'Scanning'; }
  else if (!hand) { text = input === 'camera' ? 'Raise your hand' : 'Move the mouse over this area'; mode = 'Tracking'; }
  else if (target) { text = 'Pinch to grab · hold fist to possess'; mode = 'Target locked'; }
  else { text = 'Point at a display'; mode = 'Tracking'; }
  const key = text + mode + (hand?.pose ?? '');
  if (key === lastHint) return;
  lastHint = key;
  $('#hint').textContent = text;
  $('#mode-tag').textContent = mode;
  $('#pose-tag').textContent = hand?.pose ? `POSE: ${hand.pose}` : '';
}

function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
