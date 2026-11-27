const MIN_DICE = 1;
const MAX_DICE = 6;
const SHAKE_OFFSETS_SEC = [0, 0.068, 0.14, 0.22, 0.305];

function getAudioContextConstructor() {
  if (typeof globalThis === "undefined") {
    return null;
  }
  if (typeof globalThis.AudioContext === "function") {
    return globalThis.AudioContext;
  }
  if (typeof globalThis.webkitAudioContext === "function") {
    return globalThis.webkitAudioContext;
  }
  return null;
}

function clampDiceCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return MIN_DICE;
  }
  return Math.min(MAX_DICE, Math.max(MIN_DICE, Math.trunc(value)));
}

function safeResume(ctx) {
  if (!ctx || typeof ctx.resume !== "function") {
    return;
  }
  try {
    const result = ctx.resume();
    if (result && typeof result.catch === "function") {
      result.catch(() => {});
    }
  } catch {
    // Ignore autoplay or state errors
  }
}

function createNoiseBuffer(ctx, durationSec) {
  const sampleRate = typeof ctx.sampleRate === "number" && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
  const frameCount = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, frameCount, sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i++) {
    channel[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function triggerNoiseBurst(ctx, startTime, durationSec, filterType, startFreq, endFreq, qValue, peakGain) {
  const source = ctx.createBufferSource();
  source.buffer = createNoiseBuffer(ctx, durationSec);

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq !== startFreq) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);
  }
  filter.Q.setValueAtTime(qValue, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.004, durationSec * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  source.start(startTime);
  source.stop(startTime + durationSec + 0.01);
}

function triggerToneClick(ctx, startTime, durationSec, oscType, startFreq, endFreq, peakGain, filterFreq, qValue) {
  const osc = ctx.createOscillator();
  osc.type = oscType;
  osc.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);
  }

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(filterFreq, startTime);
  filter.Q.setValueAtTime(qValue, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.01);
}

function triggerWarmBody(ctx, startTime, durationSec, startFreq, endFreq, peakGain) {
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(startFreq, startTime);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.01);
}

/**
 * Creates a procedural Web Audio sound synthesizer for dice and cup interactions.
 * Lazily instantiates the AudioContext and degrades cleanly when unavailable.
 */
export function createSoundEngine(options = {}) {
  const customFactory = typeof options?.createContext === "function" ? options.createContext : null;
  let cachedContext = null;
  let contextResolved = false;

  function resolveContext() {
    if (contextResolved) {
      return cachedContext;
    }
    contextResolved = true;
    try {
      if (customFactory) {
        cachedContext = customFactory() || null;
      } else {
        const Ctor = getAudioContextConstructor();
        cachedContext = Ctor ? new Ctor() : null;
      }
    } catch {
      cachedContext = null;
    }
    return cachedContext;
  }

  function getActiveContext() {
    const ctx = resolveContext();
    if (!ctx) {
      return null;
    }
    if (ctx.state === "suspended") {
      safeResume(ctx);
    }
    return ctx;
  }

  function isSupported() {
    if (customFactory) {
      return resolveContext() !== null;
    }
    return contextResolved ? cachedContext !== null : getAudioContextConstructor() !== null;
  }

  function unlock() {
    try {
      const ctx = resolveContext();
      if (!ctx) {
        return false;
      }
      if (ctx.state === "suspended") {
        safeResume(ctx);
      }
      return true;
    } catch {
      return false;
    }
  }

  function playShake() {
    try {
      const ctx = getActiveContext();
      if (!ctx) {
        return false;
      }
      const now = ctx.currentTime || 0;
      for (let i = 0; i < SHAKE_OFFSETS_SEC.length; i++) {
        const t = now + SHAKE_OFFSETS_SEC[i];
        const centerFreq = 2100 + (i % 3) * 380;
        const clickFreq = 2400 + (i % 2) * 520;
        triggerNoiseBurst(ctx, t, 0.045, "bandpass", centerFreq, centerFreq * 0.78, 2.8, 0.14);
        triggerToneClick(ctx, t + 0.002, 0.028, "triangle", clickFreq, clickFreq * 0.48, 0.12, 2300, 6.5);
      }
      return true;
    } catch {
      return false;
    }
  }

  function playLand(diceCount = 1) {
    try {
      const ctx = getActiveContext();
      if (!ctx) {
        return false;
      }
      const count = clampDiceCount(diceCount);
      const now = ctx.currentTime || 0;
      for (let i = 0; i < count; i++) {
        const t0 = now + i * 0.036;
        const basePitch = 1650 + (i % 3) * 260;

        // Primary impact click
        triggerNoiseBurst(ctx, t0, 0.032, "bandpass", 2400, 1400, 3.2, 0.16);
        triggerToneClick(ctx, t0, 0.026, "triangle", basePitch, basePitch * 0.45, 0.18, 1950, 7.5);

        // Secondary softer settle bounce
        const t1 = t0 + 0.052;
        triggerNoiseBurst(ctx, t1, 0.02, "bandpass", 2700, 1800, 3.6, 0.075);
        triggerToneClick(ctx, t1, 0.018, "triangle", basePitch * 1.18, basePitch * 0.62, 0.085, 2200, 8.0);
      }
      return true;
    } catch {
      return false;
    }
  }

  function playCupLift() {
    try {
      const ctx = getActiveContext();
      if (!ctx) {
        return false;
      }
      const now = ctx.currentTime || 0;
      triggerNoiseBurst(ctx, now, 0.15, "lowpass", 240, 920, 1.2, 0.16);
      triggerWarmBody(ctx, now, 0.14, 115, 195, 0.13);
      return true;
    } catch {
      return false;
    }
  }

  function playCupClose() {
    try {
      const ctx = getActiveContext();
      if (!ctx) {
        return false;
      }
      const now = ctx.currentTime || 0;
      triggerNoiseBurst(ctx, now, 0.12, "lowpass", 680, 160, 1.4, 0.18);
      triggerWarmBody(ctx, now, 0.11, 145, 58, 0.2);
      return true;
    } catch {
      return false;
    }
  }

  return {
    isSupported,
    unlock,
    playShake,
    playLand,
    playCupLift,
    playCupClose,
  };
}
