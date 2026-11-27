import {
  MIN_DICE,
  MAX_DICE,
  rollDice,
  formatFaceSummary,
  createGameStore,
  createShakeDetector,
} from "./dice-core.js";
import { createSoundEngine } from "./audio.js";
import { createHaptics } from "./haptics.js";

const PIP_SLOTS = {
  1: [5],
  2: [3, 7],
  3: [3, 5, 7],
  4: [1, 3, 7, 9],
  5: [1, 3, 5, 7, 9],
  6: [1, 3, 4, 6, 7, 9],
};

const OPEN_ROLL_MS = 450;
const CUP_ROLL_MS = 480;
const REDUCED_ROLL_MS = 140;

const store = createGameStore();
const sound = createSoundEngine();
const haptics = createHaptics();
const shakeDetector = createShakeDetector();

const els = {
  tabOpen: document.getElementById("tabOpen"),
  tabCup: document.getElementById("tabCup"),
  btnSound: document.getElementById("btnSound"),
  btnVibrate: document.getElementById("btnVibrate"),
  btnShake: document.getElementById("btnShake"),
  feltTray: document.getElementById("feltTray"),
  trayStatus: document.getElementById("trayStatus"),
  diceGrid: document.getElementById("diceGrid"),
  diceCup: document.getElementById("diceCup"),
  cupLabel: document.getElementById("cupLabel"),
  trayReadout: document.getElementById("trayReadout"),
  toast: document.getElementById("toast"),
  countPills: document.getElementById("countPills"),
  openActions: document.getElementById("openActions"),
  cupActions: document.getElementById("cupActions"),
  btnRollOpen: document.getElementById("btnRollOpen"),
  btnRollCup: document.getElementById("btnRollCup"),
  btnPeek: document.getElementById("btnPeek"),
  btnReveal: document.getElementById("btnReveal"),
  btnHistoryToggle: document.getElementById("btnHistoryToggle"),
  historyCount: document.getElementById("historyCount"),
  historyPreview: document.getElementById("historyPreview"),
  btnClearHistory: document.getElementById("btnClearHistory"),
  historyListWrap: document.getElementById("historyListWrap"),
  historyList: document.getElementById("historyList"),
};

const vibrateSupported = haptics.isSupported();
const reducedMotionQuery =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;

let historyExpanded = false;
let shakeListenerActive = false;
let rollTimer = null;
let flickerTimer = null;
let landTimer = null;
let toastTimer = null;
let justLanded = false;
let activePeekPointerId = null;

function isReducedMotion() {
  return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
}

function showToast(message, durationMs = 2400) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, durationMs);
}

function formatHistoryTime(timestamp) {
  try {
    const d = new Date(timestamp);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  } catch {
    return "";
  }
}

function updateDieFace(die, face) {
  const normalized = Number.isInteger(face) && face >= 1 && face <= MAX_DICE ? face : 1;
  if (die.dataset.face === String(normalized) && die.firstElementChild) {
    return;
  }
  die.dataset.face = String(normalized);
  die.setAttribute("aria-label", `${normalized}点`);

  let faceEl = die.firstElementChild;
  if (!faceEl) {
    faceEl = document.createElement("div");
    faceEl.className = "die-face";
    die.appendChild(faceEl);
  } else {
    faceEl.replaceChildren();
  }

  const slots = PIP_SLOTS[normalized] || PIP_SLOTS[1];
  const colorClass = normalized === 1 || normalized === 4 ? "pip-red" : "pip-ink";
  for (const pos of slots) {
    const pip = document.createElement("span");
    pip.className = `pip ${colorClass} pip-pos-${pos}`;
    faceEl.appendChild(pip);
  }
}

function createDieElement(face, index, rolling, landed) {
  const die = document.createElement("div");
  die.className = "die";
  if (rolling) {
    die.classList.add("is-rolling");
  } else if (landed) {
    die.classList.add("just-landed");
  }
  die.style.setProperty("--die-index", String(index));
  updateDieFace(die, face);
  return die;
}

function renderDiceGrid(values, count, rolling) {
  const existing = els.diceGrid.children;
  const canReuse =
    els.diceGrid.dataset.count === String(count) && existing.length === count;

  if (canReuse) {
    for (let i = 0; i < count; i++) {
      const die = existing[i];
      die.classList.toggle("is-rolling", rolling);
      die.classList.toggle("just-landed", !rolling && justLanded);
      updateDieFace(die, values[i] ?? 1);
    }
    return;
  }

  els.diceGrid.dataset.count = String(count);
  els.diceGrid.replaceChildren();
  for (let i = 0; i < count; i++) {
    const val = values[i] ?? 1;
    els.diceGrid.appendChild(createDieElement(val, i, rolling, justLanded));
  }
}

function flickerOpenDice(values) {
  const dice = els.diceGrid.children;
  for (let i = 0; i < dice.length; i++) {
    updateDieFace(dice[i], values[i] ?? 1);
  }
}

function renderHistory(state) {
  const { history } = state;
  els.historyCount.textContent = String(history.length);
  els.btnClearHistory.disabled = history.length === 0;

  if (history.length === 0) {
    els.historyPreview.textContent = "暂无记录";
  } else {
    els.historyPreview.textContent = history
      .slice(0, 3)
      .map((entry) => `${entry.total}(${entry.values.join("+")})`)
      .join(" · ");
  }

  els.btnHistoryToggle.setAttribute("aria-expanded", String(historyExpanded));
  els.historyListWrap.hidden = !historyExpanded;

  els.historyList.replaceChildren();
  if (!historyExpanded) {
    return;
  }

  if (history.length === 0) {
    const empty = document.createElement("li");
    empty.className = "history-item";
    const span = document.createElement("span");
    span.className = "history-detail";
    span.textContent = "投掷或开盖后记录最近 10 次点数";
    empty.appendChild(span);
    els.historyList.appendChild(empty);
    return;
  }

  for (const entry of history) {
    const li = document.createElement("li");
    li.className = "history-item";

    const left = document.createElement("div");
    left.className = "history-item-left";

    const tag = document.createElement("span");
    tag.className = `history-mode-tag ${entry.mode === "cup" ? "is-cup" : "is-open"}`;
    tag.textContent = entry.mode === "cup" ? "骰盅" : "明牌";

    const total = document.createElement("span");
    total.className = "history-total";
    total.textContent = `${entry.total}点`;

    const detail = document.createElement("span");
    detail.className = "history-detail";
    detail.textContent =
      entry.mode === "cup"
        ? `${entry.values.join("+")} · ${entry.faceSummary}`
        : `(${entry.values.join("+")})`;

    left.append(tag, total, detail);

    const time = document.createElement("span");
    time.className = "history-time";
    time.textContent = formatHistoryTime(entry.timestamp);

    li.append(left, time);
    els.historyList.appendChild(li);
  }
}

function renderReadout(state) {
  els.trayReadout.replaceChildren();

  if (state.mode === "cup" && state.cupState === "closed") {
    const hint = document.createElement("span");
    hint.className = "cup-closed-hint";
    if (state.rolling) {
      hint.textContent = "骰子翻滚中…";
    } else if (state.hasRolled) {
      hint.textContent = "已扣盅藏牌 · 按住偷看可掀开一角";
    } else {
      hint.textContent = "点击「摇一摇」或骰盅开始本局";
    }
    els.trayReadout.appendChild(hint);
    return;
  }

  if (state.mode === "open" && state.rolling) {
    const hint = document.createElement("span");
    hint.className = "cup-closed-hint";
    hint.textContent = "正在掷骰…";
    els.trayReadout.appendChild(hint);
    return;
  }

  if (state.mode === "cup" || state.diceCount > 1) {
    const summary = document.createElement("span");
    summary.className = "summary-line";
    summary.textContent = formatFaceSummary(state.values);
    els.trayReadout.appendChild(summary);
  }

  const totalLine = document.createElement("div");
  totalLine.className = "total-line";
  totalLine.append("总点数：");
  const strong = document.createElement("strong");
  strong.textContent = String(state.total);
  totalLine.appendChild(strong);
  els.trayReadout.appendChild(totalLine);
}

function render() {
  const state = store.getState();

  // Top bar tabs & toggles
  const isOpen = state.mode === "open";
  els.tabOpen.classList.toggle("is-active", isOpen);
  els.tabOpen.setAttribute("aria-selected", String(isOpen));
  els.tabCup.classList.toggle("is-active", !isOpen);
  els.tabCup.setAttribute("aria-selected", String(!isOpen));

  els.btnSound.setAttribute("aria-pressed", String(state.settings.sound));
  if (vibrateSupported) {
    els.btnVibrate.classList.remove("is-unsupported");
    els.btnVibrate.setAttribute("aria-pressed", String(state.settings.vibrate));
  } else {
    els.btnVibrate.classList.add("is-unsupported");
    els.btnVibrate.setAttribute("aria-pressed", "false");
  }
  els.btnShake.setAttribute("aria-pressed", String(shakeListenerActive && state.settings.shake));

  // Tray status
  if (isOpen) {
    els.trayStatus.textContent = state.rolling
      ? "掷骰中…"
      : state.hasRolled
        ? "点击骰盘或按空格再摇一次"
        : "点击骰盘或下方按钮摇骰";
  } else if (state.rolling) {
    els.trayStatus.textContent = "摇晃骰盅中…";
  } else if (state.cupState === "peeking") {
    els.trayStatus.textContent = "偷看中 · 松手立即盖回";
  } else if (state.cupState === "revealed") {
    els.trayStatus.textContent = "已开盖亮牌";
  } else if (state.hasRolled) {
    els.trayStatus.textContent = "已摇好 · 已扣盅";
  } else {
    els.trayStatus.textContent = "聚会骰盅 · 摇完自动扣盅";
  }

  // Dice grid & Cup overlay (never render unrevealed cup values while closed!)
  if (isOpen) {
    els.diceCup.hidden = true;
    els.diceCup.classList.remove("is-shaking");
    els.diceGrid.hidden = false;
    renderDiceGrid(state.values, state.diceCount, state.rolling);
  } else {
    els.diceCup.hidden = false;
    els.diceCup.dataset.cupState = state.cupState;
    els.diceCup.classList.toggle("is-shaking", state.rolling);
    els.cupLabel.textContent = state.rolling
      ? "摇盅中…"
      : state.hasRolled
        ? "已摇好 · 已扣"
        : "已扣盅";

    if (state.cupState === "closed") {
      // Strictly avoid putting unrevealed dice values into the DOM.
      els.diceGrid.replaceChildren();
      els.diceGrid.dataset.count = String(state.diceCount);
      els.diceGrid.hidden = true;
    } else {
      els.diceGrid.hidden = false;
      renderDiceGrid(state.values, state.diceCount, false);
    }
  }

  renderReadout(state);

  // Dice count selector
  for (const pill of els.countPills.querySelectorAll(".count-pill")) {
    const count = Number.parseInt(pill.dataset.count, 10);
    pill.classList.toggle("is-active", count === state.diceCount);
    pill.setAttribute("aria-pressed", String(count === state.diceCount));
    pill.disabled = state.rolling;
  }

  // Action buttons
  els.openActions.hidden = !isOpen;
  els.cupActions.hidden = isOpen;

  els.btnRollOpen.disabled = state.rolling;
  els.btnRollOpen.textContent = state.rolling ? "掷骰中…" : "摇 一 摇";

  els.btnRollCup.disabled = state.rolling;
  els.btnRollCup.textContent = state.rolling ? "摇盅中…" : "摇一摇";

  const peekDisabled = state.rolling || state.cupState === "revealed";
  els.btnPeek.disabled = peekDisabled;
  els.btnPeek.classList.toggle("is-peeking", state.cupState === "peeking");

  els.btnReveal.disabled = state.rolling;
  const isRevealed = state.cupState === "revealed";
  els.btnReveal.textContent = isRevealed ? "盖回" : "开盖";
  els.btnReveal.classList.toggle("is-revealed", isRevealed);

  renderHistory(state);
}

function clearTimers() {
  clearTimeout(rollTimer);
  clearInterval(flickerTimer);
  clearTimeout(landTimer);
}

function triggerRoll(fromUserGesture = true) {
  if (fromUserGesture) {
    sound.unlock();
  }
  const before = store.getState();
  if (!store.startRoll()) {
    return;
  }

  clearTimers();
  justLanded = false;
  const state = store.getState();

  if (state.settings.sound) {
    sound.playShake();
  }
  if (state.settings.vibrate && vibrateSupported) {
    haptics.vibrateRoll();
  }

  render();

  const duration = isReducedMotion()
    ? REDUCED_ROLL_MS
    : before.mode === "cup"
      ? CUP_ROLL_MS
      : OPEN_ROLL_MS;

  if (state.mode === "open" && !isReducedMotion()) {
    flickerTimer = setInterval(() => {
      if (!store.getState().rolling) {
        clearInterval(flickerTimer);
        return;
      }
      flickerOpenDice(rollDice(state.diceCount));
    }, 85);
  }

  rollTimer = setTimeout(() => {
    clearInterval(flickerTimer);
    if (!store.finishRoll()) {
      return;
    }
    const landed = store.getState();
    justLanded = landed.mode === "open";
    if (landed.settings.sound) {
      sound.playLand(landed.diceCount);
    }
    if (landed.settings.vibrate && vibrateSupported) {
      haptics.vibrateLand();
    }
    render();
    if (justLanded) {
      landTimer = setTimeout(() => {
        justLanded = false;
        render();
      }, 280);
    }
  }, duration);
}

function beginPeek(e) {
  if (e && e.type === "pointerdown" && e.pointerType === "mouse" && e.button !== 0) {
    return;
  }
  if (e) {
    e.preventDefault();
  }
  sound.unlock();
  if (!store.startPeek()) {
    return;
  }
  activePeekPointerId = e && typeof e.pointerId === "number" ? e.pointerId : null;
  const state = store.getState();
  if (state.settings.sound) {
    sound.playCupLift();
  }
  if (state.settings.vibrate && vibrateSupported) {
    haptics.vibrateCup();
  }
  render();
}

function releasePeek() {
  activePeekPointerId = null;
  if (!store.endPeek()) {
    return;
  }
  const state = store.getState();
  if (state.settings.sound) {
    sound.playCupClose();
  }
  render();
}

function handlePeekPointerMove(e) {
  if (store.getState().cupState !== "peeking") {
    return;
  }
  if (activePeekPointerId !== null && e.pointerId !== activePeekPointerId) {
    return;
  }
  const rect = els.btnPeek.getBoundingClientRect();
  if (
    e.clientX < rect.left ||
    e.clientX > rect.right ||
    e.clientY < rect.top ||
    e.clientY > rect.bottom
  ) {
    releasePeek();
  }
}

function onDeviceMotion(event) {
  if (!shakeListenerActive || store.getState().rolling) {
    return;
  }
  const linear = event.acceleration;
  const withGravity = event.accelerationIncludingGravity;
  let sample = null;

  if (
    linear &&
    typeof linear.x === "number" &&
    typeof linear.y === "number" &&
    typeof linear.z === "number"
  ) {
    sample = { ax: linear.x, ay: linear.y, az: linear.z, includesGravity: false };
  } else if (withGravity) {
    sample = {
      ax: withGravity.x,
      ay: withGravity.y,
      az: withGravity.z,
      includesGravity: true,
    };
  }

  if (sample && shakeDetector.feed(sample, performance.now())) {
    triggerRoll(false);
  }
}

function attachShakeListener() {
  if (shakeListenerActive) {
    return;
  }
  shakeDetector.reset();
  window.addEventListener("devicemotion", onDeviceMotion);
  shakeListenerActive = true;
}

function detachShakeListener() {
  if (!shakeListenerActive) {
    return;
  }
  window.removeEventListener("devicemotion", onDeviceMotion);
  shakeDetector.reset();
  shakeListenerActive = false;
}

function hasLikelyMotionHardware() {
  if (typeof window.DeviceMotionEvent === "undefined") {
    return false;
  }
  if (typeof window.DeviceMotionEvent.requestPermission === "function") {
    return true;
  }
  const touchPoints = typeof navigator.maxTouchPoints === "number" ? navigator.maxTouchPoints : 0;
  const ua = typeof navigator.userAgent === "string" ? navigator.userAgent : "";
  return touchPoints > 0 || /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

async function handleShakeToggle() {
  sound.unlock();
  const state = store.getState();

  if (shakeListenerActive && state.settings.shake) {
    detachShakeListener();
    store.updateSettings({ shake: false });
    render();
    showToast("已关闭摇一摇");
    return;
  }

  if (typeof window.DeviceMotionEvent === "undefined") {
    store.updateSettings({ shake: false });
    render();
    showToast("当前设备不支持摇一摇，请点击或按空格掷骰");
    return;
  }

  if (!window.isSecureContext) {
    store.updateSettings({ shake: false });
    render();
    showToast("摇一摇需在 HTTPS 安全页面下启用");
    return;
  }

  if (typeof window.DeviceMotionEvent.requestPermission === "function") {
    try {
      const result = await window.DeviceMotionEvent.requestPermission();
      if (result === "granted") {
        attachShakeListener();
        store.updateSettings({ shake: true });
        render();
        showToast("已开启摇一摇，晃动手机即可掷骰");
      } else {
        detachShakeListener();
        store.updateSettings({ shake: false });
        render();
        showToast("未授权动作传感器，请使用点击摇骰");
      }
    } catch {
      detachShakeListener();
      store.updateSettings({ shake: false });
      render();
      showToast("未获得动作传感器权限，摇一摇未开启");
    }
    return;
  }

  if (!hasLikelyMotionHardware()) {
    detachShakeListener();
    store.updateSettings({ shake: false });
    render();
    showToast("当前桌面环境无运动传感器，支持空格键或点击掷骰");
    return;
  }

  attachShakeListener();
  store.updateSettings({ shake: true });
  render();
  showToast("已开启摇一摇，晃动手机即可掷骰");
}

function initShakeFromSettings() {
  const state = store.getState();
  if (!state.settings.shake) {
    return;
  }
  const canAutoAttach =
    window.isSecureContext &&
    typeof window.DeviceMotionEvent !== "undefined" &&
    typeof window.DeviceMotionEvent.requestPermission !== "function" &&
    hasLikelyMotionHardware();

  if (canAutoAttach) {
    attachShakeListener();
  } else {
    store.updateSettings({ shake: false });
  }
}

function bindEvents() {
  els.tabOpen.addEventListener("click", () => {
    sound.unlock();
    if (store.setMode("open")) {
      render();
    }
  });

  els.tabCup.addEventListener("click", () => {
    sound.unlock();
    if (store.setMode("cup")) {
      render();
    }
  });

  els.btnSound.addEventListener("click", () => {
    sound.unlock();
    const next = !store.getState().settings.sound;
    if (next && !sound.isSupported()) {
      store.updateSettings({ sound: false });
      render();
      showToast("当前环境不支持网页音效");
      return;
    }
    store.updateSettings({ sound: next });
    render();
  });

  els.btnVibrate.addEventListener("click", () => {
    sound.unlock();
    if (!vibrateSupported) {
      showToast("当前设备不支持网页震动");
      return;
    }
    const next = !store.getState().settings.vibrate;
    store.updateSettings({ vibrate: next });
    if (next) {
      haptics.vibrateCup();
    }
    render();
  });

  els.btnShake.addEventListener("click", handleShakeToggle);

  els.feltTray.addEventListener("click", () => {
    triggerRoll(true);
  });

  els.feltTray.addEventListener("keydown", (e) => {
    if ((e.code === "Space" || e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      e.stopPropagation();
      triggerRoll(true);
    }
  });

  els.btnRollOpen.addEventListener("click", () => triggerRoll(true));
  els.btnRollCup.addEventListener("click", () => triggerRoll(true));

  // Hold-to-peek: guard every release, cancel, leave, blur, visibility & contextmenu path
  els.btnPeek.addEventListener("pointerdown", beginPeek);
  els.btnPeek.addEventListener("pointerup", releasePeek);
  els.btnPeek.addEventListener("pointercancel", releasePeek);
  els.btnPeek.addEventListener("pointerleave", releasePeek);
  els.btnPeek.addEventListener("contextmenu", (e) => e.preventDefault());
  els.btnPeek.addEventListener("blur", releasePeek);
  els.btnPeek.addEventListener("keydown", (e) => {
    if ((e.code === "Space" || e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      beginPeek(e);
    }
  });
  els.btnPeek.addEventListener("keyup", (e) => {
    if (e.code === "Space" || e.key === " " || e.key === "Enter") {
      e.preventDefault();
      releasePeek();
    }
  });

  window.addEventListener("pointermove", handlePeekPointerMove);
  window.addEventListener("pointerup", releasePeek);
  window.addEventListener("pointercancel", releasePeek);
  window.addEventListener("blur", releasePeek);
  window.addEventListener("pagehide", releasePeek);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      releasePeek();
    }
  });

  els.btnReveal.addEventListener("click", () => {
    sound.unlock();
    const state = store.getState();
    if (state.rolling) {
      return;
    }
    if (state.cupState === "revealed") {
      if (store.closeCup()) {
        if (state.settings.sound) {
          sound.playCupClose();
        }
        if (state.settings.vibrate && vibrateSupported) {
          haptics.vibrateCup();
        }
        render();
      }
    } else if (store.revealCup()) {
      if (state.settings.sound) {
        sound.playCupLift();
      }
      if (state.settings.vibrate && vibrateSupported) {
        haptics.vibrateCup();
      }
      render();
    }
  });

  els.countPills.addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target.closest(".count-pill") : null;
    if (!target) {
      return;
    }
    sound.unlock();
    const nextCount = Number.parseInt(target.dataset.count, 10);
    if (Number.isInteger(nextCount) && nextCount >= MIN_DICE && nextCount <= MAX_DICE) {
      if (store.setDiceCount(nextCount)) {
        render();
      }
    }
  });

  els.btnHistoryToggle.addEventListener("click", () => {
    historyExpanded = !historyExpanded;
    render();
  });

  els.btnClearHistory.addEventListener("click", () => {
    store.clearHistory();
    render();
  });

  window.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }
    if (e.code !== "Space" && e.key !== " ") {
      return;
    }
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      active !== els.feltTray &&
      active !== els.btnRollOpen &&
      active !== els.btnRollCup
    ) {
      return;
    }
    e.preventDefault();
    triggerRoll(true);
  });
}

function registerServiceWorker() {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

initShakeFromSettings();
bindEvents();
render();
registerServiceWorker();
