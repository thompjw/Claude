# Stark Display Link

A Tony Stark style gesture system for TVs and monitors. You point at a screen in the room to lock it, pinch to grab what's on it, and throw it to another screen. Hold a fist to take over a screen and drive it with your hand.

```
 webcam + hand tracking            Wi-Fi / LAN                 any browser
 ┌──────────────┐   point / pinch   ┌────────┐   SSE    ┌──────────────────┐
 │  controller  │ ────────────────▶ │ server │ ───────▶ │ display  (TV 1)  │
 │ (your laptop)│ ◀──────────────── │  .js   │ ───────▶ │ display  (TV 2)  │
 └──────────────┘    panels, state  └────────┘          │ display  (proj.) │
                                                        └──────────────────┘
```

## Gestures

| Gesture | What it does |
|---|---|
| ☝️ **Point** | Lock the display you're aiming at. Its screen shows targeting brackets. |
| 🤏 **Pinch, move, release** | Grab the display's top panel and drop it on another display. |
| 🤏 **Pinch + flick** | Throw the panel toward a display. It lands on the one in that direction. |
| ✊ **Fist (hold ~0.7 s)** | Possess the locked display. Your hand becomes its cursor: pinch to click or drag panels, ⤢ to maximise, ✕ to dismiss. |
| 🖐️ **Open palm (hold)** | Release the display. |

You can also use mouse mode (for setup, or when there's no webcam): moving the mouse points, click-drag pinches, holding `Space` makes a fist and `Esc` is an open palm.

## Run it

You'll need Node 18 or later.

```bash
npm install
npm run fetch-model   # optional: saves the hand model locally so it runs offline
npm start             # serves on port 8080 (PORT=… to change)
```

1. **On every TV or monitor**, open the browser and go to `http://<your-pc-ip>:8080/display?name=Living%20Room%20TV`. The server prints the right IP when it starts. Press `f` for fullscreen. Smart-TV browsers, a Fire TV / Chromecast with a browser, or a mini PC on HDMI all work.
2. **On the computer with the webcam**, open `http://localhost:8080/controller` and click **Camera**.
3. **Calibrate.** Click **Calibrate all**. For each display in turn, point at where it physically is in the room and pinch. The positions are saved. Until you calibrate, displays are spaced left to right in alphabetical order.

To try it with no TVs, click **+ Open display window** on the controller. That opens displays as extra windows on the same machine.

### Beaming content

Type or paste into **Beam content**: text, an image or video URL, a web page, or a YouTube link. It's sent to the locked display, or to the last one you locked. You can also drag an image file onto the sidebar. Every panel can then be grabbed and thrown like any other.

### Notes

- Browsers only allow camera access on `localhost` or HTTPS. Run the controller on the machine that runs the server, or put the server behind HTTPS.
- Each display keeps its panels across reloads (in `localStorage`, per display name).
- Use `?room=name` on every page to run separate, isolated setups on one server.
- Some websites refuse to load inside frames. Those pages show up blank in a web panel.
- Hand tracking runs in the browser with [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker). No video leaves the machine.

## Files

| File | Purpose |
|---|---|
| `server.js` | Zero-dependency static server and message relay (POST in, Server-Sent Events out) |
| `public/controller.*` | Camera view, room map, gesture state machine, sidebar |
| `public/gestures.js` | Landmarks → cursor + pose (point / pinch / fist / palm) |
| `public/display.*` | Display screen: panels, lock brackets, possession cursor |
| `public/shared.js` | Message link (LAN or same-browser `BroadcastChannel`), panel rendering, UI sounds |
| `public/hud.css` | Holographic theme |
