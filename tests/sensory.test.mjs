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
  assert.deepEqual(seen, [[24, 40, 24, 40, 32], 38, 18]);

  const throwing = createHaptics({
    vibrate() {
      throw new Error("blocked");
    },
  });
  assert.equal(throwing.vibrateRoll(), false);
  assert.equal(throwing.vibrateLand(), false);
  assert.equal(throwing.vibrateCup(), false);
});

test("haptics degrades cleanly when navigator is null or omitted in headless env", () => {
  const withNull = createHaptics(null);
  assert.equal(withNull.isSupported(), false);
  assert.equal(withNull.vibrateRoll(), false);

  const withDefault = createHaptics();
  assert.equal(typeof withDefault.isSupported(), "boolean");
});

test("sound engine degrades gracefully when AudioContext is unavailable", () => {
  const silent = createSoundEngine({ createContext: () => null });
  assert.equal(silent.isSupported(), false);
  assert.equal(silent.unlock(), false);
  assert.equal(silent.playShake(), false);
  assert.equal(silent.playLand(3), false);
  assert.equal(silent.playCupLift(), false);
  assert.equal(silent.playCupClose(), false);

  const throwingFactory = createSoundEngine({
    createContext() {
      throw new Error("AudioContext blocked");
    },
  });
  assert.equal(throwingFactory.isSupported(), false);
  assert.equal(throwingFactory.unlock(), false);
  assert.equal(throwingFactory.playShake(), false);
});

test("sound engine unlocks suspended context and synthesizes shake, land, and cup cues", () => {
  let factoryCalls = 0;
  const { ctx, calls } = createFakeAudioContext();
  const sound = createSoundEngine({
    createContext: () => {
      factoryCalls++;
      return ctx;
    },
  });
  // Lazily constructed: factory should not be called during createSoundEngine()
  assert.equal(factoryCalls, 0);
  assert.equal(sound.isSupported(), true);
  assert.equal(sound.unlock(), true);
  assert.equal(factoryCalls, 1);
  assert.equal(calls.resumed, 1);
  assert.equal(sound.playShake(), true);
  assert.equal(sound.playLand(4), true);
  assert.equal(sound.playCupLift(), true);
  assert.equal(sound.playCupClose(), true);
  // Context is cached across calls
  assert.equal(factoryCalls, 1);
  assert.ok(calls.starts >= 8);
});

test("sound engine clamps diceCount in playLand and handles default options safely", () => {
  const { ctx, calls } = createFakeAudioContext();
  ctx.state = "running";
  const sound = createSoundEngine({ createContext: () => ctx });
  assert.equal(sound.playLand(0), true);
  const startsForMin = calls.starts;
  assert.ok(startsForMin >= 2);

  assert.equal(sound.playLand(99), true);
  const startsForMax = calls.starts - startsForMin;
  assert.ok(startsForMax >= 12);
  assert.ok(startsForMax <= 24);

  // Default options in Node headless env (no AudioContext)
  const defaultEngine = createSoundEngine();
  assert.equal(defaultEngine.isSupported(), false);
  assert.equal(defaultEngine.playShake(), false);
});
