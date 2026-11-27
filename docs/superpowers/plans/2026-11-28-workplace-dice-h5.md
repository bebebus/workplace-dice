# Workplace Dice H5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a zero-dependency, standalone H5 dice mini-game (open-roll + party cup dual mode, shake-to-roll, synthesized Web Audio, haptic vibration) ready to deploy on an independent HTTPS server and register in the IM Workplace.

**Architecture:** Pure static ES modules under `public/` separated cleanly into testable headless logic (`dice-core.js`), sensory feedback (`audio.js`, `haptics.js`), and mobile-first DOM/CSS tabletop UI (`index.html`, `style.css`, `app.js`), paired with an offline Service Worker (`sw.js`), vector/PNG icons, and an `nginx:alpine` container setup. All core game/sensor/config invariants are covered by Node's built-in test runner (`node --test`) with zero npm dependencies.

**Tech Stack:** Vanilla HTML5, CSS3, ES Modules (browser + Node 22), Web Audio API, DeviceMotionEvent API, Vibration API, Service Worker, Nginx (`nginx:alpine`), Node built-in `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-28-workplace-dice-h5-design.md`

## Global Constraints

- Zero external CDN dependencies (no remote fonts, scripts, styles, or audio files).
- Zero npm runtime or dev dependencies (`package.json` uses Node 22 built-in `node --test`).
- Unbiased dice sampling `[1..6]` via rejection sampling over `crypto.getRandomValues` (no `Math.random()`, no biased `% 6` over 256/2^32).
- Cup mode must never expose unrevealed roll results in visible text or `history` prior to explicit `revealCup()`.
- `nginx.conf` must NOT emit `X-Frame-Options: DENY` or `SAMEORIGIN` so Web Workplace cross-origin `iframe` embedding works.
- Must work cleanly on iOS WebKit where `navigator.vibrate` is absent and `DeviceMotionEvent.requestPermission` requires a user gesture under HTTPS.
- All code lives in standalone repo `/Users/fitz/works/workplace-dice`; `im-platform` remains untouched.

## Review Focus

1. **Unrevealed cup leak:** Starting a new roll in `"cup"` mode while `"revealed"` must immediately transition `cupState` to `"closed"` before new dice land, and neither `finishRoll()` nor `startPeek()` may push unrevealed dice to `history`; only `revealCup()` records the round (and only once per roll).
2. **Stuck peek on interrupted gesture:** Holding "按住偷看" and sliding off the button, losing window focus, switching tabs, or receiving a `pointercancel` must immediately close the cup.
3. **Invalid accelerometer data & shake bounce:** `DeviceMotionEvent` samples containing `null`/`NaN`/`Infinity` must be safely ignored, and continuous shaking must obey the 800ms cooldown and never trigger overlapping rolls while `rolling === true`.
4. **Restricted or corrupted `localStorage`:** If `localStorage` throws (sandboxed iframe / private mode) or contains corrupted JSON or out-of-range dice counts, initialization and setting updates must fall back cleanly without throwing.
5. **Cross-origin iframe & Service Worker cache freshness:** `nginx.conf` must omit `X-Frame-Options: DENY`/`SAMEORIGIN` and serve `sw.js` and `index.html` with `no-cache` so updates roll out cleanly without breaking Web Workplace embedding.

---

### Task 1: Project Scaffold & Headless Dice Core (`dice-core.js`)

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `public/dice-core.js`
- Test: `tests/dice-core.test.mjs`

**Interfaces:**
- Consumes: none (pure ES module, no DOM globals required; accepts injectable `randomUint32` and `storage` adapters).
- Produces:
  - `MIN_DICE = 1`, `MAX_DICE = 6`, `MAX_HISTORY = 10`, `DEFAULT_SHAKE_THRESHOLD = 16`, `DEFAULT_SHAKE_COOLDOWN_MS = 800`
  - `rollDie(randomUint32?: () => number): number` — returns integer `1..6` via rejection sampling (`limit = 4294967292`)
  - `rollDice(count: number, randomUint32?: () => number): number[]` — clamps `count` to `[1..6]`
  - `summarizeDice(values: number[]): { total: number, counts: Array<{ face: number, count: number }> }`
  - `formatFaceSummary(values: number[]): string` — e.g. `[6, 3, 6]` → `"1个三 · 2个六"` (ordered by face 1..6)
  - `createGameStore(options?: { storage?: { getItem(k): string|null, setItem(k, v): void }, storageKey?: string, initialValues?: { open?: number[], cup?: number[] } })` returning `{ getState, setMode, setDiceCount, startRoll, finishRoll, startPeek, endPeek, revealCup, closeCup, clearHistory, updateSettings }`
  - `createShakeDetector(options?: { threshold?: number, cooldownMs?: number, alpha?: number })` returning `{ feed(sample: { ax: number|null, ay: number|null, az: number|null, includesGravity?: boolean }, nowMs: number): boolean, reset(): void }`

- [ ] **Step 1: Initialize `package.json` and `.gitignore`**

Create `package.json` with `"name": "workplace-dice"`, `"private": true`, `"type": "module"`, `"scripts": { "test": "node --test tests/*.test.mjs", "serve": "node scripts/dev-server.mjs" }` and `.gitignore` ignoring `.DS_Store`, `node_modules/`, `coverage/`.

- [ ] **Step 2: Write failing tests in `tests/dice-core.test.mjs`**

```javascript
import test from "node:test";
import assert from "node:assert/strict";
import {
  rollDie,
  rollDice,
  summarizeDice,
  formatFaceSummary,
  createGameStore,
  createShakeDetector,
} from "../public/dice-core.js";

test("rollDie rejects values >= 4294967292 and maps unbiasedly to 1..6", () => {
  const seq = [4294967295, 4294967292, 0, 5, 6];
  let idx = 0;
  const rng = () => seq[idx++];
  assert.equal(rollDie(rng), 1);
  assert.equal(rollDie(rng), 6);
  assert.equal(rollDie(rng), 1);
  assert.equal(idx, 5);
});

test("rollDice clamps count to [1..6]", () => {
  const fixed = () => 2; // face 3
  assert.deepEqual(rollDice(0, fixed), [3]);
  assert.deepEqual(rollDice(99, fixed), [3, 3, 3, 3, 3, 3]);
  assert.deepEqual(rollDice(5, fixed), [3, 3, 3, 3, 3]);
});

test("summarizeDice and formatFaceSummary compute total and Chinese face counts", () => {
  const summary = summarizeDice([6, 1, 6, 4, 1]);
  assert.equal(summary.total, 18);
  assert.deepEqual(summary.counts, [
    { face: 1, count: 2 },
    { face: 4, count: 1 },
    { face: 6, count: 2 },
  ]);
  assert.equal(formatFaceSummary([6, 1, 6, 4, 1]), "2个一 · 1个四 · 2个六");
});

test("open mode defaults to 2 dice and records history immediately on finishRoll", () => {
  const store = createGameStore();
  assert.equal(store.getState().mode, "open");
  assert.equal(store.getState().diceCount, 2);
  assert.equal(store.startRoll(1000), true);
  assert.equal(store.startRoll(1010), false); // prevents overlapping roll
  store.finishRoll([4, 6], 1500);
  const state = store.getState();
  assert.equal(state.rolling, false);
  assert.deepEqual(state.values, [4, 6]);
  assert.equal(state.total, 10);
  assert.equal(state.history.length, 1);
  assert.deepEqual(state.history[0].values, [4, 6]);
});

test("cup mode defaults to 5 dice, hides values until revealed, and never leaks unrevealed roll to history", () => {
  const store = createGameStore();
  store.setMode("cup");
  assert.equal(store.getState().diceCount, 5);
  assert.equal(store.getState().cupState, "closed");

  assert.equal(store.startRoll(1000), true);
  store.finishRoll([1, 2, 6, 6, 5], 1600);
  assert.equal(store.getState().cupState, "closed");
  assert.equal(store.getState().history.length, 0);

  store.startPeek();
  assert.equal(store.getState().cupState, "peeking");
  assert.equal(store.getState().history.length, 0);
  store.endPeek();
  assert.equal(store.getState().cupState, "closed");

  store.revealCup(2000);
  assert.equal(store.getState().cupState, "revealed");
  assert.equal(store.getState().history.length, 1);
  store.revealCup(2100); // idempotent
  assert.equal(store.getState().history.length, 1);

  // Starting next roll from revealed state immediately covers cup
  assert.equal(store.startRoll(3000), true);
  assert.equal(store.getState().cupState, "closed");
});

test("history caps at 10 entries and clearHistory empties it", () => {
  const store = createGameStore();
  for (let i = 0; i < 12; i++) {
    store.startRoll(i * 1000);
    store.finishRoll([1, (i % 6) + 1], i * 1000 + 200);
  }
  assert.equal(store.getState().history.length, 10);
  store.clearHistory();
  assert.equal(store.getState().history.length, 0);
});

test("createGameStore survives throwing or corrupted storage", () => {
  const broken = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
  };
  const store1 = createGameStore({ storage: broken });
  assert.equal(store1.getState().settings.sound, true);
  store1.updateSettings({ sound: false });
  assert.equal(store1.getState().settings.sound, false);

  const corrupt = {
    getItem() {
      return "{bad json";
    },
    setItem() {},
  };
  const store2 = createGameStore({ storage: corrupt });
  assert.equal(store2.getState().diceCount, 2);
});

test("shake detector filters gravity, ignores invalid samples, and enforces 800ms cooldown", () => {
  const detector = createShakeDetector({ threshold: 16, cooldownMs: 800 });
  assert.equal(detector.feed({ ax: null, ay: NaN, az: 0 }, 100), false);
  // Steady gravity alone should not trigger
  for (let t = 0; t < 10; t++) {
    assert.equal(
      detector.feed({ ax: 0, ay: 0, az: 9.8, includesGravity: true }, 200 + t * 20),
      false
    );
  }
  // Sharp spike triggers once
  assert.equal(
    detector.feed({ ax: 20, ay: 12, az: 9.8, includesGravity: true }, 1000),
    true
  );
  // Within 800ms cooldown must not trigger
  assert.equal(
    detector.feed({ ax: -22, ay: 15, az: 9.8, includesGravity: true }, 1500),
    false
  );
  // After cooldown triggers again
  assert.equal(
    detector.feed({ ax: 22, ay: -15, az: 9.8, includesGravity: true }, 1900),
    true
  );
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test tests/dice-core.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../public/dice-core.js`.

- [ ] **Step 4: Implement `public/dice-core.js`**

Implement all exported constants and functions matching the Interfaces block above. Use `globalThis.crypto.getRandomValues(new Uint32Array(1))[0]` as default `randomUint32`. Persist `settings` (`sound`, `vibrate`, `shake`) and per-mode dice counts safely inside `try/catch`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test tests/dice-core.test.mjs`
Expected: PASS (all 8 tests passing, 0 failures).

- [ ] **Step 6: Commit**

```bash
git add package.json .gitignore docs/superpowers/ public/dice-core.js tests/dice-core.test.mjs
git commit -m "feat: add dice core state machine, unbiased RNG, and shake detector"
```

---

### Task 2: Sensory Modules (`audio.js` & `haptics.js`)

**Files:**
- Create: `public/audio.js`
- Create: `public/haptics.js`
- Test: `tests/sensory.test.mjs`

**Interfaces:**
- Consumes: Web Audio API (`AudioContext` / `webkitAudioContext`) via injectable factory, `navigator.vibrate` via injectable navigator object.
- Produces:
  - `public/audio.js`: `createSoundEngine(options?: { createContext?: () => AudioContext | null })` returning `{ isSupported(): boolean, unlock(): boolean, playShake(): boolean, playLand(diceCount?: number): boolean, playCupLift(): boolean, playCupClose(): boolean }`
  - `public/haptics.js`: `createHaptics(nav?: { vibrate?: (pattern: number | number[]) => boolean })` returning `{ isSupported(): boolean, vibrateRoll(): boolean, vibrateLand(): boolean, vibrateCup(): boolean }`

- [ ] **Step 1: Write failing tests in `tests/sensory.test.mjs`**

```javascript
import test from "node:test";
import assert from "node:assert/strict";
import { createSoundEngine } from "../public/audio.js";
import { createHaptics } from "../public/haptics.js";

function createFakeAudioContext() {
  const calls = { resumed: 0, buffers: 0, oscillators: 0, starts: 0 };
  const makeParam = () => ({
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
  });
  const ctx = {
    state: "suspended",
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    resume() {
      calls.resumed++;
      this.state = "running";
      return Promise.resolve();
    },
    createBuffer(_ch, len) {
      calls.buffers++;
      return { getChannelData: () => new Float32Array(len) };
    },
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start() {
          calls.starts++;
        },
        stop() {},
      };
    },
    createBiquadFilter() {
      return { type: "", frequency: makeParam(), Q: makeParam(), connect() {} };
    },
    createGain() {
      return { gain: makeParam(), connect() {} };
    },
    createOscillator() {
      calls.oscillators++;
      return {
        type: "sine",
        frequency: makeParam(),
        connect() {},
        start() {
          calls.starts++;
        },
        stop() {},
      };
    },
  };
  return { ctx, calls };
}

test("haptics reports unsupported on iOS-like navigator and degrades safely", () => {
  const ios = createHaptics({});
  assert.equal(ios.isSupported(), false);
  assert.equal(ios.vibrateRoll(), false);
  assert.equal(ios.vibrateLand(), false);
  assert.equal(ios.vibrateCup(), false);
});

test("haptics invokes navigator.vibrate patterns and catches errors", () => {
  const seen = [];
  const android = createHaptics({
    vibrate(pattern) {
      seen.push(pattern);
      return true;
    },
  });
  assert.equal(android.isSupported(), true);
  assert.equal(android.vibrateRoll(), true);
  assert.equal(android.vibrateLand(), true);
  assert.equal(android.vibrateCup(), true);
  assert.equal(seen.length, 3);

  const throwing = createHaptics({
    vibrate() {
      throw new Error("blocked");
    },
  });
  assert.equal(throwing.vibrateRoll(), false);
});

test("sound engine degrades gracefully when AudioContext is unavailable", () => {
  const silent = createSoundEngine({ createContext: () => null });
  assert.equal(silent.isSupported(), false);
  assert.equal(silent.unlock(), false);
  assert.equal(silent.playShake(), false);
  assert.equal(silent.playLand(3), false);
});

test("sound engine unlocks suspended context and synthesizes shake, land, and cup cues", () => {
  const { ctx, calls } = createFakeAudioContext();
  const sound = createSoundEngine({ createContext: () => ctx });
  assert.equal(sound.isSupported(), true);
  assert.equal(sound.unlock(), true);
  assert.equal(calls.resumed, 1);
  assert.equal(sound.playShake(), true);
  assert.equal(sound.playLand(4), true);
  assert.equal(sound.playCupLift(), true);
  assert.equal(sound.playCupClose(), true);
  assert.ok(calls.starts >= 8);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/sensory.test.mjs`
Expected: FAIL with `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 3: Implement `public/audio.js` and `public/haptics.js`**

- `public/audio.js`: Lazily construct `AudioContext` (or injected `createContext`). Synthesize realistic short filtered noise bursts + high-Q ceramic/acrylic clicks for `playShake()` (5 staggered bursts over ~320ms), `playLand(diceCount)` (1..6 staggered double-bounce clicks), and warm low-frequency swoosh/thud for `playCupLift()` / `playCupClose()`.
- `public/haptics.js`: Check `typeof nav?.vibrate === "function"`, expose crisp patterns (`vibrateRoll`: `[24, 40, 24, 40, 32]`, `vibrateLand`: `38`, `vibrateCup`: `18`), guard every call with `try/catch`.

- [ ] **Step 4: Run full test suite**

Run: `npm test`
Expected: PASS (all tests in `dice-core.test.mjs` and `sensory.test.mjs` pass).

- [ ] **Step 5: Commit**

```bash
git add public/audio.js public/haptics.js tests/sensory.test.mjs
git commit -m "feat: add Web Audio dice sound synthesizer and haptics wrapper"
```

---

### Task 3: Mobile-First H5 Tabletop UI, Icons, Offline SW & Dev Server

**Files:**
- Create: `public/index.html`
- Create: `public/style.css`
- Create: `public/app.js`
- Create: `public/manifest.json`
- Create: `public/sw.js`
- Create: `public/icon.svg`
- Create: `public/icon.png` (512×512 PNG for Manager workplace app icon upload)
- Create: `scripts/dev-server.mjs`

**Interfaces:**
- Consumes: `createGameStore`, `createShakeDetector`, `rollDice`, `formatFaceSummary` from `./dice-core.js`; `createSoundEngine` from `./audio.js`; `createHaptics` from `./haptics.js`.
- Produces: Complete standalone web app at `public/index.html` served cleanly by `scripts/dev-server.mjs` (local preview) or any static server.

- [ ] **Step 1: Create crisp vector icon `public/icon.svg` and generate 512×512 `public/icon.png`**

Design an iconic rounded square emerald-and-gold tabletop badge featuring an ivory die (face 6 / classic red-dot 1/4 accent) in `public/icon.svg`, and render `public/icon.png` (512×512) cleanly (via local Python/macOS `qlmanage` or `sips` / pure Python PNG generator so it's crisp and self-contained).

- [ ] **Step 2: Create `public/index.html`, `public/style.css`, and `public/app.js`**

Requirements pinned from spec & Review Focus:
- **Layout**: Single-screen responsive layout (`100dvh`, `env(safe-area-inset-top/bottom)`), dark warm tabletop emerald felt + walnut rim + ivory 3D-styled rounded dice (classic red pips for faces `1` and `4`, deep charcoal pips for `2, 3, 5, 6`) + gilded dark dice cup. Desktop screens center the tabletop neatly inside a framed mobile-proportioned card (ideal for Web Workplace iframe).
- **Top bar**: Segmented mode tabs (`明牌` / `骰盅`) + 3 compact toggle buttons (`音效`, `震动`, `摇一摇`). When `haptics.isSupported() === false`, visually indicate unsupported state on the vibrate toggle and show a brief toast if tapped (`当前设备不支持网页震动`).
- **Open mode**: Felt tray rendering 1～6 dice in a balanced grid (1 big die, 2 side-by-side, 3 triangle/row, 4 2×2, 5 3+2, 6 3×2), toss/tumble CSS animation (`prefers-reduced-motion` respected), clear `总点数：N`, tap tray or button or Spacebar or shake phone to roll, dice count selector `1..6`, collapsible recent 10 rolls strip with `清空`.
- **Cup mode**: Stylized dark-gold dice cup covering the dice when `cupState === "closed"`. Rolling shakes the entire cup with sound + vibration, always covering first if previously open.
  - `按住偷看`: binds `pointerdown` to `startPeek()` (tilts/lifts the cup partially to reveal the dice + Chinese face summary only while held), and binds `pointerup`, `pointercancel`, `pointerleave`, plus window `blur` and `document` `visibilitychange` to `endPeek()` so the cup can never get stuck open.
  - `开盖` / `盖回`: toggles `revealCup()` / `closeCup()`. When revealed, lifts the cup cleanly out of the way and displays the face breakdown (e.g. `2个六 · 1个四 · 2个一`) and total.
- **Shake-to-roll**: Toggling `摇一摇` on calls `DeviceMotionEvent.requestPermission()` inside the click handler when present (iOS 13+ HTTPS); if denied or unavailable (e.g. HTTP / desktop), informs the user with a concise inline toast and keeps toggle off.
- **Offline SW registration**: `app.js` registers `./sw.js` silently if `'serviceWorker' in navigator` under secure context.

- [ ] **Step 3: Create `public/manifest.json`, `public/sw.js`, and `scripts/dev-server.mjs`**

- `public/manifest.json`: Chinese app name `摇骰子`, theme color `#0f2e24`, standalone display, icons referencing `./icon.svg` and `./icon.png`.
- `public/sw.js`: Cache-first for static app shell (`./`, `./index.html`, `./style.css`, `./app.js`, `./dice-core.js`, `./audio.js`, `./haptics.js`, `./manifest.json`, `./icon.svg`, `./icon.png`), cleaning old caches on activate.
- `scripts/dev-server.mjs`: Minimal Node `http.createServer` serving `public/` on `PORT` (default `8088`) with exact MIME types for `.html`, `.css`, `.js`, `.json`, `.svg`, `.png`.

- [ ] **Step 4: Verify in live browser (interactive test)**

Start `node scripts/dev-server.mjs` locally and verify via browser subagent (or automated inspection + visual screenshot):
- Open mode loads with 0 console errors, rolling updates dice & total & history, count switching 1–6 works.
- Cup mode switches to 5 dice covered, roll keeps dice hidden and history unchanged, hold-to-peek previews and re-hides on release, reveal shows dice + face summary and records 1 history entry.
- Sound/vibrate/shake toggles and clear history work cleanly; layout fits mobile viewport (390×844) and desktop iframe viewport without overflow.

- [ ] **Step 5: Commit**

```bash
git add public/ scripts/dev-server.mjs
git commit -m "feat: implement mobile-first H5 dice tabletop UI, icons, and offline SW"
```

---

### Task 4: Independent Server Deployment & Workplace Integration Docs

**Files:**
- Create: `Dockerfile`
- Create: `nginx.conf`
- Create: `README.md`
- Test: `tests/deploy-config.test.mjs`

**Interfaces:**
- Consumes: `public/` static assets.
- Produces: Ready-to-run `nginx:alpine` Docker image, standalone Nginx vhost config, and operator deployment + 简聊管理后台工作台配置 guide.

- [ ] **Step 1: Write failing config & asset integrity test in `tests/deploy-config.test.mjs`**

```javascript
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

test("public bundle has zero external http(s) asset references", () => {
  for (const file of ["index.html", "style.css", "app.js", "dice-core.js", "audio.js", "haptics.js", "sw.js"]) {
    const content = fs.readFileSync(path.join(root, "public", file), "utf8");
    assert.doesNotMatch(content, /https?:\/\//i, `${file} must not reference external URLs`);
  }
});

test("required static assets and PNG icon exist", () => {
  const png = fs.readFileSync(path.join(root, "public", "icon.png"));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(fs.existsSync(path.join(root, "public", "icon.svg")));
  assert.ok(fs.existsSync(path.join(root, "public", "sw.js")));
});

test("nginx.conf allows cross-origin iframe embedding and avoids stale SW/HTML cache", () => {
  const conf = fs.readFileSync(path.join(root, "nginx.conf"), "utf8");
  assert.doesNotMatch(conf, /X-Frame-Options\s+"?(DENY|SAMEORIGIN)/i);
  assert.match(conf, /location\s*=\s*\/sw\.js/);
  assert.match(conf, /no-cache/i);
  assert.match(conf, /X-Content-Type-Options\s+"nosniff"/i);
});

test("Dockerfile copies public static files into nginx html root", () => {
  const df = fs.readFileSync(path.join(root, "Dockerfile"), "utf8");
  assert.match(df, /FROM\s+nginx:/i);
  assert.match(df, /COPY\s+public\//);
  assert.match(df, /COPY\s+nginx\.conf/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/deploy-config.test.mjs`
Expected: FAIL because `nginx.conf` and `Dockerfile` do not exist yet.

- [ ] **Step 3: Create `nginx.conf`, `Dockerfile`, and `README.md`**

- `nginx.conf`: Listens on 80, serves `/usr/share/nginx/html`, gzip enabled, `index.html` and `sw.js` with `Cache-Control: no-cache, no-store, must-revalidate`, static assets with cache headers, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and **NO** `X-Frame-Options: DENY`/`SAMEORIGIN` so Web Workplace iframe works across domains.
- `Dockerfile`: Lightweight `FROM nginx:1.27-alpine`, copies `nginx.conf` to `/etc/nginx/conf.d/default.conf` and `public/` to `/usr/share/nginx/html`, exposes 80.
- `README.md`: Concise Chinese guide covering:
  1. 本地预览与测试命令（`npm run serve`、`npm test`）
  2. 独立服务器部署方式（方式 A：Docker 一键起服务 + 反代 HTTPS；方式 B：直接上传 `public/` 目录到 Nginx / Cloudflare Pages / 静态托管）
  3. 简聊管理后台「工作台应用管理」配置清单（应用名 `摇骰子`、图标上传 `public/icon.png`、打开方式 `0 网页`、打开位置 `0 端内`、OAuth `关闭`、Web/App 路由填独立服务器 HTTPS 地址）及 HTTPS 启用 iOS 摇一摇的注意事项。

- [ ] **Step 4: Run full test suite**

Run: `npm test`
Expected: PASS across all test files (`dice-core.test.mjs`, `sensory.test.mjs`, `deploy-config.test.mjs`), 0 failures.

- [ ] **Step 5: Commit**

```bash
git add Dockerfile nginx.conf README.md tests/deploy-config.test.mjs
git commit -m "chore: add standalone Docker/Nginx deployment config and operator README"
```
