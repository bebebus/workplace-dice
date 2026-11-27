const PATTERN_ROLL = [24, 40, 24, 40, 32];
const PATTERN_LAND = 38;
const PATTERN_CUP = 18;

function resolveNavigator(nav) {
  if (nav !== undefined) {
    return nav;
  }
  try {
    return typeof globalThis.navigator !== "undefined" ? globalThis.navigator : null;
  } catch {
    return null;
  }
}

/**
 * Creates a safe vibration wrapper over navigator.vibrate.
 * Degrades cleanly on iOS WebKit and environments without Vibration API support.
 */
export function createHaptics(nav) {
  const target = resolveNavigator(nav);

  function isSupported() {
    try {
      return typeof target?.vibrate === "function";
    } catch {
      return false;
    }
  }

  function trigger(pattern) {
    if (!isSupported()) {
      return false;
    }
    try {
      return Boolean(target.vibrate(pattern));
    } catch {
      return false;
    }
  }

  return {
    isSupported,
    vibrateRoll() {
      return trigger(PATTERN_ROLL);
    },
    vibrateLand() {
      return trigger(PATTERN_LAND);
    },
    vibrateCup() {
      return trigger(PATTERN_CUP);
    },
  };
}
