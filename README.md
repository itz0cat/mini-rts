# Mini RTS — Mobile-First 1v1 Medieval Strategy

A fast, server-authoritative 1v1 real-time strategy game designed for **mobile browsers** (Android & iOS) with custom pixel-art medieval sprites, a sunset landscape menu backdrop, custom banner colors, collapsible HUD, and real-time WebSocket multiplayer via **Node.js + Socket.IO + Phaser 3**.

Works completely offline on localhost or over a mobile hotspot / Wi-Fi LAN — no cloud hosting or paid APIs required.

## Quick Start

```bash
npm install
npm start
```

The server binds to `0.0.0.0:3000` (override with `PORT=4000 npm start`) and prints both the **Local** and **LAN** URLs.

## Playing With Two Phones (Hotspot / Wi-Fi)

1. **Phone running the server:** Connect to the other person's hotspot (or turn on your own hotspot and have them connect).
2. Find the host phone's IP address (`ifconfig` / `hostname -I`, or check the `LAN:` line printed by `npm start`).
3. **Host phone browser:** Open `http://localhost:3000`
4. **Friend's phone browser:** Open `http://<host-phone-ip>:3000` *(must be `http://`, not `https://`)*
5. Pick your **Banner Color**, enter your name, then tap **Host Match** (keep **Show in Public Lobbies** checked).
6. On the second phone, tap **Public Lobbies → Join** (or **Join Code** with the 6-letter code).
7. Both tap **Ready Up** — match starts after a 3-second countdown!

## Mobile Controls

- **Tap:** Select a unit/building. With units selected, tap ground to move, tap an enemy to attack, or tap Gold/Tree/Stone to gather.
- **Drag:** Pan the camera smoothly.
- **Box button:** Toggle drag-to-box-select multiple units.
- **Two-finger pinch** (or floating **`+` / `−` / `HQ`** buttons): Zoom camera and jump back to your base.
- **Army button:** Appears once you have military units — selects your whole army in one tap.
- **Hide / Show Controls & Map toggle:** Collapse the bottom command bar and minimap anytime for a full-screen battlefield view.
- **Build / Train:** Shows only what you can currently afford and use (`All` toggles viewing unaffordable building costs; `Train` appears when a completed production building is selected).

## Commands

| Command | Description |
| --- | --- |
| `npm start` | Start the server (`0.0.0.0:3000`) |
| `npm run dev` | Start with Node watch mode |
| `npm run assets` | Regenerate pixel-art sprites |
| `node scripts/generate-backdrop.js` | Regenerate the sunset landscape menu backdrop |
| `npm test` | Run server unit tests |
| `npm run test:e2e` | Run 2-client live Socket.IO E2E multiplayer test |
| `npm run test:all` | Run all unit + E2E tests |
