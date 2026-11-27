import test from "node:test";
import assert from "node:assert/strict";
import {
  MIN_DICE,
  MAX_DICE,
  MAX_HISTORY,
  DEFAULT_SHAKE_THRESHOLD,
  DEFAULT_SHAKE_COOLDOWN_MS,
  rollDie,
  rollDice,
  summarizeDice,
  formatFaceSummary,
  createGameStore,
  createShakeDetector,
} from "../public/dice-core.js";

test("exports expected constants", () => {
  assert.equal(MIN_DICE, 1);
  assert.equal(MAX_DICE, 6);
  assert.equal(MAX_HISTORY, 10);
  assert.equal(DEFAULT_SHAKE_THRESHOLD, 16);
  assert.equal(DEFAULT_SHAKE_COOLDOWN_MS, 800);
});

test("rollDie uses crypto.getRandomValues by default and produces 1..6", () => {
  for (let i = 0; i < 20; i++) {
    const face = rollDie();
    assert.ok(Number.isInteger(face) && face >= 1 && face <= 6);
  }
  const rolled = rollDice(4);
  assert.equal(rolled.length, 4);
  assert.ok(rolled.every((v) => Number.isInteger(v) && v >= 1 && v <= 6));
});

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
  assert.equal(formatFaceSummary([6, 3, 6]), "1个三 · 2个六");
});

test("open mode defaults to 2 dice and records history immediately on finishRoll", () => {
  const store = createGameStore();
  const initial = store.getState();
  assert.equal(initial.mode, "open");
  assert.equal(initial.diceCount, 2);
  assert.deepEqual(initial.modeCounts, { open: 2, cup: 5 });
  assert.equal(initial.hasRolled, false);
  assert.equal(initial.values.length, 2);
  assert.equal(store.startRoll(1000), true);
  assert.equal(store.startRoll(1010), false); // prevents overlapping roll
  store.finishRoll([4, 6], 1500);
  const state = store.getState();
  assert.equal(state.rolling, false);
  assert.equal(state.hasRolled, true);
  assert.deepEqual(state.values, [4, 6]);
  assert.equal(state.total, 10);
  assert.deepEqual(state.faceCounts, [
    { face: 4, count: 1 },
    { face: 6, count: 1 },
  ]);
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

  store.closeCup();
  assert.equal(store.getState().cupState, "closed");
  store.revealCup(2200); // re-revealing same roll does not duplicate history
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

test("createGameStore survives throwing or corrupted storage and clamps persisted counts", () => {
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
  assert.equal(store1.getState().settings.vibrate, true);
  assert.equal(store1.getState().settings.shake, false);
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

  const outOfRange = {
    getItem() {
      return JSON.stringify({
        modeCounts: { open: 99, cup: -2 },
        settings: { sound: "yes", vibrate: false, shake: true },
      });
    },
    setItem() {},
  };
  const store3 = createGameStore({ storage: outOfRange });
  assert.equal(store3.getState().modeCounts.open, 2);
  assert.equal(store3.getState().modeCounts.cup, 5);
  assert.equal(store3.getState().settings.sound, true);
  assert.equal(store3.getState().settings.vibrate, false);
  assert.equal(store3.getState().settings.shake, true);
});

test("getState returns defensive snapshots and setDiceCount persists per-mode counts", () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
  };
  const store = createGameStore({
    storage,
    storageKey: "test-dice",
    initialValues: { open: [3, 5], cup: [1, 2, 3, 4, 5] },
  });
  const snap = store.getState();
  snap.values[0] = 99;
  snap.modeCounts.open = 6;
  snap.settings.sound = false;
  assert.deepEqual(store.getState().values, [3, 5]);
  assert.equal(store.getState().modeCounts.open, 2);
  assert.equal(store.getState().settings.sound, true);

  store.setDiceCount(4);
  assert.equal(store.getState().diceCount, 4);
  assert.equal(store.getState().values.length, 4);

  const reloaded = createGameStore({ storage, storageKey: "test-dice" });
  assert.equal(reloaded.getState().modeCounts.open, 4);
  assert.equal(reloaded.getState().modeCounts.cup, 5);
});

test("shake detector filters gravity, ignores invalid samples, and enforces 800ms cooldown", () => {
  const detector = createShakeDetector({ threshold: 16, cooldownMs: 800 });
  assert.equal(detector.feed({ ax: null, ay: NaN, az: 0 }, 100), false);
  assert.equal(detector.feed({ ax: Infinity, ay: 0, az: 0 }, 120), false);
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
  // Reset clears cooldown and gravity state
  detector.reset();
  assert.equal(
    detector.feed({ ax: 18, ay: 0, az: 0, includesGravity: false }, 1950),
    true
  );
});
