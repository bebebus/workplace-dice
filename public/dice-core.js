export const MIN_DICE = 1;
export const MAX_DICE = 6;
export const MAX_HISTORY = 10;
export const DEFAULT_SHAKE_THRESHOLD = 16;
export const DEFAULT_SHAKE_COOLDOWN_MS = 800;

const UINT32_LIMIT = 4294967292; // Math.floor(2^32 / 6) * 6 for unbiased rejection sampling
const DEFAULT_STORAGE_KEY = "workplace-dice:v1";
const DEFAULT_MODE_COUNTS = { open: 2, cup: 5 };
const DEFAULT_SETTINGS = { sound: true, vibrate: true, shake: false };
const FACE_LABELS = ["", "一", "二", "三", "四", "五", "六"];

function defaultRandomUint32() {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0];
}

function clampDiceCount(count, fallback = MIN_DICE) {
  if (typeof count !== "number" || !Number.isFinite(count)) {
    return fallback;
  }
  return Math.min(MAX_DICE, Math.max(MIN_DICE, Math.trunc(count)));
}

function buildDefaultValues(count) {
  return Array.from({ length: count }, (_, idx) => (idx % MAX_DICE) + 1);
}

function normalizeDiceValues(values, count) {
  const targetLen = clampDiceCount(count, MIN_DICE);
  if (!Array.isArray(values) || values.length === 0) {
    return buildDefaultValues(targetLen);
  }
  const out = [];
  for (let i = 0; i < targetLen; i++) {
    const raw = values[i];
    if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= MAX_DICE) {
      out.push(raw);
    } else if (typeof raw === "number" && Number.isFinite(raw)) {
      out.push(Math.min(MAX_DICE, Math.max(1, Math.trunc(raw))));
    } else {
      out.push((i % MAX_DICE) + 1);
    }
  }
  return out;
}

function resolveDefaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isValidPersistedCount(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_DICE && value <= MAX_DICE;
}

/**
 * Unbiased single-die roll [1..6] using rejection sampling over 32-bit uints.
 */
export function rollDie(randomUint32 = defaultRandomUint32) {
  while (true) {
    const value = randomUint32();
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new TypeError("randomUint32 must return an unsigned 32-bit integer");
    }
    if (value < UINT32_LIMIT) {
      return (value % MAX_DICE) + 1;
    }
  }
}

/**
 * Roll `count` dice clamped to [MIN_DICE..MAX_DICE].
 */
export function rollDice(count, randomUint32 = defaultRandomUint32) {
  const n = clampDiceCount(count, MIN_DICE);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(rollDie(randomUint32));
  }
  return out;
}

/**
 * Compute sum and ordered per-face counts for dice values [1..6].
 */
export function summarizeDice(values) {
  const countsByFace = [0, 0, 0, 0, 0, 0, 0];
  let total = 0;
  if (Array.isArray(values)) {
    for (const v of values) {
      if (Number.isInteger(v) && v >= 1 && v <= MAX_DICE) {
        countsByFace[v] += 1;
        total += v;
      }
    }
  }
  const counts = [];
  for (let face = 1; face <= MAX_DICE; face++) {
    if (countsByFace[face] > 0) {
      counts.push({ face, count: countsByFace[face] });
    }
  }
  return { total, counts };
}

/**
 * Format dice face counts into Chinese party-cup summary, e.g. "1个三 · 2个六".
 */
export function formatFaceSummary(values) {
  const { counts } = summarizeDice(values);
  return counts.map(({ face, count }) => `${count}个${FACE_LABELS[face]}`).join(" · ");
}

/**
 * Headless state store governing open/cup modes, roll lifecycle, peek/reveal, history, and settings.
 */
export function createGameStore(options = {}) {
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const storageKey =
    typeof options.storageKey === "string" && options.storageKey.length > 0
      ? options.storageKey
      : DEFAULT_STORAGE_KEY;

  const modeCounts = { ...DEFAULT_MODE_COUNTS };
  const settings = { ...DEFAULT_SETTINGS };

  if (storage && typeof storage.getItem === "function") {
    try {
      const raw = storage.getItem(storageKey);
      if (typeof raw === "string" && raw.length > 0) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          if (parsed.modeCounts && typeof parsed.modeCounts === "object") {
            if (isValidPersistedCount(parsed.modeCounts.open)) {
              modeCounts.open = parsed.modeCounts.open;
            }
            if (isValidPersistedCount(parsed.modeCounts.cup)) {
              modeCounts.cup = parsed.modeCounts.cup;
            }
          }
          if (parsed.settings && typeof parsed.settings === "object") {
            for (const key of ["sound", "vibrate", "shake"]) {
              if (typeof parsed.settings[key] === "boolean") {
                settings[key] = parsed.settings[key];
              }
            }
          }
        }
      }
    } catch {
      // Ignore storage access or parse errors and fall back to defaults.
    }
  }

  let mode = "open";
  let rolling = false;
  let cupState = "closed";
  let cupRecorded = false;
  const modeHasRolled = { open: false, cup: false };
  const modeValues = {
    open: normalizeDiceValues(options.initialValues?.open, modeCounts.open),
    cup: normalizeDiceValues(options.initialValues?.cup, modeCounts.cup),
  };
  let history = [];

  function persist() {
    if (!storage || typeof storage.setItem !== "function") {
      return;
    }
    try {
      storage.setItem(
        storageKey,
        JSON.stringify({
          modeCounts: { open: modeCounts.open, cup: modeCounts.cup },
          settings: { sound: settings.sound, vibrate: settings.vibrate, shake: settings.shake },
        })
      );
    } catch {
      // Ignore restricted or full storage errors.
    }
  }

  function recordHistory(entryMode, values, nowMs) {
    const clonedValues = values.slice();
    const { total } = summarizeDice(clonedValues);
    const timestamp = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : Date.now();
    history.unshift({
      mode: entryMode,
      values: clonedValues,
      total,
      faceSummary: formatFaceSummary(clonedValues),
      timestamp,
    });
    if (history.length > MAX_HISTORY) {
      history = history.slice(0, MAX_HISTORY);
    }
  }

  function getState() {
    const currentValues = modeValues[mode];
    const summary = summarizeDice(currentValues);
    return {
      mode,
      diceCount: modeCounts[mode],
      modeCounts: { open: modeCounts.open, cup: modeCounts.cup },
      values: currentValues.slice(),
      total: summary.total,
      faceCounts: summary.counts.map((c) => ({ face: c.face, count: c.count })),
      rolling,
      cupState,
      hasRolled: modeHasRolled[mode],
      history: history.map((entry) => ({
        mode: entry.mode,
        values: entry.values.slice(),
        total: entry.total,
        faceSummary: entry.faceSummary,
        timestamp: entry.timestamp,
      })),
      settings: { sound: settings.sound, vibrate: settings.vibrate, shake: settings.shake },
    };
  }

  function setMode(nextMode) {
    if (rolling || (nextMode !== "open" && nextMode !== "cup")) {
      return false;
    }
    if (mode === "cup" && cupState === "peeking") {
      cupState = "closed";
    }
    mode = nextMode;
    return true;
  }

  function setDiceCount(count) {
    if (rolling) {
      return false;
    }
    const nextCount = clampDiceCount(count, modeCounts[mode]);
    modeCounts[mode] = nextCount;
    modeValues[mode] = normalizeDiceValues(modeValues[mode], nextCount);
    if (mode === "cup") {
      cupState = "closed";
      modeHasRolled.cup = false;
      cupRecorded = false;
    }
    persist();
    return true;
  }

  function startRoll() {
    if (rolling) {
      return false;
    }
    rolling = true;
    if (mode === "cup") {
      // Immediately cover cup before new dice land so old or new values never leak.
      cupState = "closed";
      cupRecorded = false;
    }
    return true;
  }

  function finishRoll(values, nowMs = Date.now()) {
    if (!rolling) {
      return false;
    }
    const nextValues =
      Array.isArray(values) && values.length > 0
        ? normalizeDiceValues(values, modeCounts[mode])
        : rollDice(modeCounts[mode]);
    modeValues[mode] = nextValues;
    modeHasRolled[mode] = true;
    rolling = false;
    if (mode === "open") {
      recordHistory("open", nextValues, nowMs);
    }
    return true;
  }

  function startPeek() {
    if (mode !== "cup" || rolling || cupState !== "closed") {
      return false;
    }
    cupState = "peeking";
    return true;
  }

  function endPeek() {
    if (mode !== "cup" || cupState !== "peeking") {
      return false;
    }
    cupState = "closed";
    return true;
  }

  function revealCup(nowMs = Date.now()) {
    if (mode !== "cup" || rolling) {
      return false;
    }
    cupState = "revealed";
    if (modeHasRolled.cup && !cupRecorded) {
      recordHistory("cup", modeValues.cup, nowMs);
      cupRecorded = true;
    }
    return true;
  }

  function closeCup() {
    if (mode !== "cup" || rolling) {
      return false;
    }
    cupState = "closed";
    return true;
  }

  function clearHistory() {
    history = [];
  }

  function updateSettings(patch) {
    if (patch && typeof patch === "object") {
      for (const key of ["sound", "vibrate", "shake"]) {
        if (typeof patch[key] === "boolean") {
          settings[key] = patch[key];
        }
      }
    }
    persist();
    return { sound: settings.sound, vibrate: settings.vibrate, shake: settings.shake };
  }

  return {
    getState,
    setMode,
    setDiceCount,
    startRoll,
    finishRoll,
    startPeek,
    endPeek,
    revealCup,
    closeCup,
    clearHistory,
    updateSettings,
  };
}

/**
 * High-pass accelerometer shake detector with gravity filtering and trigger cooldown.
 */
export function createShakeDetector(options = {}) {
  const threshold =
    typeof options.threshold === "number" && Number.isFinite(options.threshold) && options.threshold > 0
      ? options.threshold
      : DEFAULT_SHAKE_THRESHOLD;
  const cooldownMs =
    typeof options.cooldownMs === "number" && Number.isFinite(options.cooldownMs) && options.cooldownMs >= 0
      ? options.cooldownMs
      : DEFAULT_SHAKE_COOLDOWN_MS;
  const alpha =
    typeof options.alpha === "number" && Number.isFinite(options.alpha) && options.alpha >= 0 && options.alpha < 1
      ? options.alpha
      : 0.8;

  let hasGravitySample = false;
  let gravity = { x: 0, y: 0, z: 0 };
  let lastTriggerMs = -Infinity;

  function feed(sample, nowMs) {
    if (!sample || typeof sample !== "object" || typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
      return false;
    }
    const { ax, ay, az, includesGravity = false } = sample;
    if (
      typeof ax !== "number" ||
      typeof ay !== "number" ||
      typeof az !== "number" ||
      !Number.isFinite(ax) ||
      !Number.isFinite(ay) ||
      !Number.isFinite(az)
    ) {
      return false;
    }

    let lx = ax;
    let ly = ay;
    let lz = az;

    if (includesGravity) {
      if (!hasGravitySample) {
        gravity = { x: ax, y: ay, z: az };
        hasGravitySample = true;
      } else {
        gravity.x = alpha * gravity.x + (1 - alpha) * ax;
        gravity.y = alpha * gravity.y + (1 - alpha) * ay;
        gravity.z = alpha * gravity.z + (1 - alpha) * az;
      }
      lx = ax - gravity.x;
      ly = ay - gravity.y;
      lz = az - gravity.z;
    }

    const magnitude = Math.hypot(lx, ly, lz);
    if (magnitude >= threshold && nowMs - lastTriggerMs >= cooldownMs) {
      lastTriggerMs = nowMs;
      return true;
    }
    return false;
  }

  function reset() {
    hasGravitySample = false;
    gravity = { x: 0, y: 0, z: 0 };
    lastTriggerMs = -Infinity;
  }

  return { feed, reset };
}
