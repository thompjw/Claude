// Turns 21 MediaPipe hand landmarks into a cursor and a pose.
// Landmarks: 0 wrist, 4 thumb tip, 5/9/13/17 knuckles, 6/10/14/18 middle
// joints, 8/12/16/20 finger tips. Coordinates are normalised image space.

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.5);

/** A finger is extended when its tip is clearly farther from the wrist than its middle joint. */
function extended(lm, tip, pip) {
  return dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.12;
}

/**
 * @param lm landmarks of one hand
 * @param wasPinch previous pinch state (for hysteresis, so it doesn't flicker)
 * @returns {{x:number,y:number,pinch:boolean,pose:'point'|'pinch'|'fist'|'palm'|'other'}}
 */
export function readHand(lm, wasPinch) {
  const scale = dist(lm[0], lm[9]) || 1e-3; // palm length, makes thresholds distance-independent
  const pinchRatio = dist(lm[4], lm[8]) / scale;
  const pinch = wasPinch ? pinchRatio < 0.5 : pinchRatio < 0.3;

  const index = extended(lm, 8, 6);
  const middle = extended(lm, 12, 10);
  const ring = extended(lm, 16, 14);
  const pinky = extended(lm, 20, 18);
  const count = index + middle + ring + pinky;

  let pose = 'other';
  if (pinch) pose = 'pinch';
  else if (count === 0) pose = 'fist';
  else if (count === 4 && dist(lm[4], lm[5]) / scale > 0.55) pose = 'palm';
  else if (index && !ring && !pinky) pose = 'point';

  // Cursor: the index knuckle barely moves when you pinch or curl, so it is a
  // steadier anchor than the fingertip. Mirror x so it moves like a mirror.
  const ax = (lm[5].x * 0.7 + lm[8].x * 0.3);
  const ay = (lm[5].y * 0.7 + lm[8].y * 0.3);
  // Stretch the comfortable middle of the frame over the full range.
  const x = clamp(((1 - ax) - 0.15) / 0.7, 0, 1);
  const y = clamp((ay - 0.12) / 0.62, 0, 1);

  return { x, y, pinch, pose };
}

function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
