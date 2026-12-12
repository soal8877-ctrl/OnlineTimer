import "./style.css";

type Mode = "timer" | "stopwatch";

interface State {
  mode: Mode;
  totalMs: number;
  remainingMs: number;
  elapsedMs: number;
  running: boolean;
  finished: boolean;
  /** Таймер уже запускали; после паузы показываем «Продолжить» */
  sessionActive: boolean;
}

const CIRCLE_R = 45;
const CIRCLE_LEN = 2 * Math.PI * CIRCLE_R;
const TICK_MS = 50;
const DEFAULT_PAGE_TITLE = "Онлайн таймер";
const TIMER_NAME_STORAGE_KEY = "online-timer-name";

const PRESETS: { label: string; minutes: number; seconds?: number }[] = [
  { label: "1 мин", minutes: 1 },
  { label: "3 мин", minutes: 3 },
  { label: "5 мин", minutes: 5 },
  { label: "10 мин", minutes: 10 },
  { label: "15 мин", minutes: 15 },
  { label: "25 мин", minutes: 25 },
  { label: "30 мин", minutes: 30 },
  { label: "45 мин", minutes: 45 },
];

let state: State = {
  mode: "timer",
  totalMs: 5 * 60 * 1000,
  remainingMs: 5 * 60 * 1000,
  elapsedMs: 0,
  running: false,
  finished: false,
  sessionActive: false,
};

let intervalId: ReturnType<typeof setInterval> | null = null;
let lastTick = 0;
let audioCtx: AudioContext | null = null;

const app = document.querySelector<HTMLDivElement>("#app")!;

let elTimerRingWrap: HTMLDivElement;
let elRingProgress: SVGCircleElement;
let elTimeDigits: HTMLDivElement;
let elTimerLabel: HTMLSpanElement;
let elInputHours: HTMLInputElement;
let elInputMinutes: HTMLInputElement;
let elInputSeconds: HTMLInputElement;
let elTimerNameField: HTMLDivElement;
let elTimerName: HTMLInputElement;
let elTimeInputs: HTMLDivElement;
let elPresetsSection: HTMLElement;
let elPresetButtons: HTMLButtonElement[];
let elBtnStart: HTMLButtonElement;
let elBtnPause: HTMLButtonElement;
let elBtnReset: HTMLButtonElement;
let elTabTimer: HTMLButtonElement;
let elTabStopwatch: HTMLButtonElement;

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

function msToParts(ms: number): { h: number; m: number; s: number; cs: number } {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const cs = Math.floor((ms % 1000) / 10);
  return { h, m, s, cs };
}

function formatDisplay(ms: number, showHours: boolean, stopwatch: boolean): string {
  const { h, m, s, cs } = msToParts(ms);
  if (stopwatch) {
    if (h > 0 || showHours) {
      return `${pad(h)}:${pad(m)}:${pad(s)}`;
    }
    return `${pad(m)}:${pad(s)}.${pad(cs)}`;
  }
  if (h > 0) {
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)}`;
}

function parseInputs(h: number, m: number, s: number): number {
  return (h * 3600 + m * 60 + s) * 1000;
}

function clampTimePart(value: number, max: number): number {
  return Math.min(max, Math.max(0, Math.floor(value) || 0));
}

function beep(): void {
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = freq;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.2, start);
      gain.gain.exponentialRampToValueAtTime(0.01, start + duration);
      osc.start(start);
      osc.stop(start + duration);
    };
    const t = ctx.currentTime;
    playTone(880, t, 0.15);
    playTone(880, t + 0.2, 0.15);
    playTone(1100, t + 0.4, 0.25);
  } catch {
    /* audio unavailable */
  }
}

function notifyFinished(): void {
  beep();
  if (document.hidden && "Notification" in window && Notification.permission === "granted") {
    new Notification("Онлайн таймер", { body: "Время вышло!" });
  }
}

function requestNotificationPermission(): void {
  if ("Notification" in window && Notification.permission === "default") {
    void Notification.requestPermission();
  }
}

function stopInterval(): void {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

function tick(): void {
  const now = performance.now();
  const delta = now - lastTick;
  lastTick = now;

  if (state.mode === "timer") {
    state.remainingMs -= delta;
    if (state.remainingMs <= 0) {
      state.remainingMs = 0;
      state.running = false;
      state.finished = true;
      stopInterval();
      notifyFinished();
      updateDisplay();
      updateControls();
      return;
    }
  } else {
    state.elapsedMs += delta;
  }
  updateDisplay();
}

function canResume(): boolean {
  if (state.running || state.finished || !state.sessionActive) return false;
  if (state.mode === "timer") {
    return state.remainingMs > 0;
  }
  return state.elapsedMs > 0;
}

function start(): void {
  requestNotificationPermission();
  const resuming = canResume();

  if (state.mode === "timer") {
    if (state.finished) {
      state.remainingMs = state.totalMs;
      state.finished = false;
    } else if (!resuming) {
      syncTotalFromInputs();
      if (state.remainingMs <= 0) {
        state.remainingMs = state.totalMs;
      }
    }
    if (state.totalMs <= 0 && state.remainingMs <= 0) return;
  }

  state.running = true;
  state.finished = false;
  state.sessionActive = true;
  lastTick = performance.now();
  stopInterval();
  intervalId = setInterval(tick, TICK_MS);
  updateDisplay();
  updateControls();
}

function pause(): void {
  state.running = false;
  stopInterval();
  updateControls();
}

function reset(): void {
  stopInterval();
  state.running = false;
  state.finished = false;
  state.sessionActive = false;
  if (state.mode === "timer") {
    syncTotalFromInputs();
    state.remainingMs = state.totalMs;
  } else {
    state.elapsedMs = 0;
  }
  updateDisplay();
  updateControls();
}

function setMode(mode: Mode): void {
  stopInterval();
  state.mode = mode;
  state.running = false;
  state.finished = false;
  state.sessionActive = false;
  if (mode === "timer") {
    syncTotalFromInputs();
    state.remainingMs = state.totalMs;
  } else {
    state.elapsedMs = 0;
  }
  updateDisplay();
  updateControls();
}

function applyPreset(minutes: number, seconds = 0): void {
  if (state.running) return;
  const ms = (minutes * 60 + seconds) * 1000;
  state.totalMs = ms;
  state.remainingMs = ms;
  state.finished = false;
  state.sessionActive = false;
  updateDisplay();
  updateControls();
}

function syncTotalFromInputs(): void {
  const h = clampTimePart(Number(elInputHours.value), 99);
  const m = clampTimePart(Number(elInputMinutes.value), 59);
  const s = clampTimePart(Number(elInputSeconds.value), 59);
  elInputHours.value = String(h);
  elInputMinutes.value = String(m);
  elInputSeconds.value = String(s);
  state.totalMs = parseInputs(h, m, s);
  if (!state.running && !state.sessionActive) {
    state.remainingMs = state.totalMs;
  }
}

function progressOffset(): number {
  if (state.mode === "stopwatch") return 0;
  if (state.totalMs <= 0) return CIRCLE_LEN;
  const ratio = state.remainingMs / state.totalMs;
  return CIRCLE_LEN * (1 - ratio);
}

function updatePageTitle(displayText: string): void {
  if (state.mode !== "timer") {
    document.title = DEFAULT_PAGE_TITLE;
    return;
  }
  const name = elTimerName.value.trim();
  document.title = name
    ? `${displayText} — ${name} — ${DEFAULT_PAGE_TITLE}`
    : `${displayText} — ${DEFAULT_PAGE_TITLE}`;
}

function updateDisplay(): void {
  const displayMs = state.mode === "timer" ? state.remainingMs : state.elapsedMs;
  const parts = msToParts(displayMs);
  const showHours = parts.h > 0 || (state.mode === "timer" && state.totalMs >= 3600000);

  const displayText = formatDisplay(displayMs, showHours, state.mode === "stopwatch");
  elTimeDigits.textContent = displayText;
  elTimeDigits.classList.toggle("finished", state.finished);

  updatePageTitle(displayText);

  elTimerLabel.textContent = state.finished ? "Готово" : state.running ? "Идёт" : "Пауза";

  elRingProgress.classList.toggle("finished", state.finished);
  elRingProgress.setAttribute(
    "stroke-dashoffset",
    state.mode === "timer" ? String(progressOffset()) : "0"
  );

  if (state.mode === "timer" && !state.running) {
    elInputHours.value = String(parts.h);
    elInputMinutes.value = String(
      Math.floor(((state.remainingMs / 1000) % 3600) / 60)
    );
    elInputSeconds.value = String(Math.floor((state.remainingMs / 1000) % 60));
  }
}

function updateControls(): void {
  const timerOnly = state.mode === "timer";
  const inputsDisabled = state.running || !timerOnly;

  elTabTimer.classList.toggle("active", timerOnly);
  elTabTimer.setAttribute("aria-selected", String(timerOnly));
  elTabStopwatch.classList.toggle("active", !timerOnly);
  elTabStopwatch.setAttribute("aria-selected", String(!timerOnly));

  elTimerNameField.classList.toggle("hidden", !timerOnly);
  elTimeInputs.classList.toggle("hidden", !timerOnly);
  elPresetsSection.classList.toggle("hidden", !timerOnly);
  elTimerRingWrap.classList.toggle("mode-stopwatch", !timerOnly);

  elInputHours.disabled = inputsDisabled;
  elInputMinutes.disabled = inputsDisabled;
  elInputSeconds.disabled = inputsDisabled;

  elBtnStart.classList.toggle("hidden", state.running);
  elBtnPause.classList.toggle("hidden", !state.running);
  elBtnStart.textContent = state.finished
    ? "Снова"
    : canResume()
      ? "Продолжить"
      : "Старт";

  for (const btn of elPresetButtons) {
    btn.disabled = state.running;
  }
}

function mount(): void {
  app.innerHTML = `
    <header class="header">
      <div class="logo">Online<span>Timer</span></div>
      <div class="mode-tabs" role="tablist">
        <button type="button" role="tab" data-mode="timer" id="tab-timer">Таймер</button>
        <button type="button" role="tab" data-mode="stopwatch" id="tab-stopwatch">Секундомер</button>
      </div>
    </header>

    <main class="main-card">
      <div class="timer-ring-wrap" id="timer-ring-wrap">
        <svg class="timer-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle class="ring-track" cx="50" cy="50" r="${CIRCLE_R}" />
          <circle
            class="ring-progress"
            id="ring-progress"
            cx="50"
            cy="50"
            r="${CIRCLE_R}"
            stroke-dasharray="${CIRCLE_LEN}"
            stroke-dashoffset="0"
          />
        </svg>
        <div class="timer-display">
          <div class="time-digits" id="time-digits" aria-live="polite"></div>
          <span class="timer-label" id="timer-label"></span>
        </div>
      </div>

      <div class="timer-name-field" id="timer-name-field">
        <label for="timer-name" class="visually-hidden">Название таймера</label>
        <input
          type="text"
          id="timer-name"
          class="timer-name-input"
          placeholder="Название:"
          maxlength="80"
          autocomplete="off"
        />
      </div>

      <div class="time-inputs" id="time-inputs">
        <div class="time-input-group">
          <label for="input-hours">Часы</label>
          <input type="number" id="input-hours" min="0" max="99" value="0" />
        </div>
        <div class="time-input-group">
          <label for="input-minutes">Мин</label>
          <input type="number" id="input-minutes" min="0" max="59" value="5" />
        </div>
        <div class="time-input-group">
          <label for="input-seconds">Сек</label>
          <input type="number" id="input-seconds" min="0" max="59" value="0" />
        </div>
      </div>

      <div class="controls">
        <button type="button" class="btn btn-primary" id="btn-start">Старт</button>
        <button type="button" class="btn btn-primary hidden" id="btn-pause">Пауза</button>
        <button type="button" class="btn btn-secondary" id="btn-reset">Сброс</button>
      </div>

      <section class="presets" id="presets">
        <p class="presets-title">Быстрый выбор</p>
        <div class="presets-grid" id="presets-grid">
          ${PRESETS.map(
            (p) =>
              `<button type="button" class="preset-btn" data-min="${p.minutes}" data-sec="${p.seconds ?? 0}">${p.label}</button>`
          ).join("")}
        </div>
      </section>
    </main>

    <footer class="footer">Работает в браузере · звук при окончании</footer>
  `;

  elTimerRingWrap = document.getElementById("timer-ring-wrap") as HTMLDivElement;
  elRingProgress = document.querySelector<SVGCircleElement>("#ring-progress")!;
  elTimeDigits = document.getElementById("time-digits") as HTMLDivElement;
  elTimerLabel = document.getElementById("timer-label") as HTMLSpanElement;
  elInputHours = document.getElementById("input-hours") as HTMLInputElement;
  elInputMinutes = document.getElementById("input-minutes") as HTMLInputElement;
  elInputSeconds = document.getElementById("input-seconds") as HTMLInputElement;
  elTimerNameField = document.getElementById("timer-name-field") as HTMLDivElement;
  elTimerName = document.getElementById("timer-name") as HTMLInputElement;
  elTimeInputs = document.getElementById("time-inputs") as HTMLDivElement;
  elPresetsSection = document.getElementById("presets") as HTMLElement;
  elBtnStart = document.getElementById("btn-start") as HTMLButtonElement;
  elBtnPause = document.getElementById("btn-pause") as HTMLButtonElement;
  elBtnReset = document.getElementById("btn-reset") as HTMLButtonElement;
  elTabTimer = document.getElementById("tab-timer") as HTMLButtonElement;
  elTabStopwatch = document.getElementById("tab-stopwatch") as HTMLButtonElement;
  elPresetButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("#presets-grid .preset-btn")
  );

  const savedName = localStorage.getItem(TIMER_NAME_STORAGE_KEY);
  if (savedName !== null) {
    elTimerName.value = savedName;
  }
  elTimerName.addEventListener("input", () => {
    localStorage.setItem(TIMER_NAME_STORAGE_KEY, elTimerName.value);
    const displayMs = state.mode === "timer" ? state.remainingMs : state.elapsedMs;
    const parts = msToParts(displayMs);
    const showHours = parts.h > 0 || (state.mode === "timer" && state.totalMs >= 3600000);
    updatePageTitle(formatDisplay(displayMs, showHours, state.mode === "stopwatch"));
  });

  elTabTimer.addEventListener("click", () => setMode("timer"));
  elTabStopwatch.addEventListener("click", () => setMode("stopwatch"));
  elBtnStart.addEventListener("click", start);
  elBtnPause.addEventListener("click", pause);
  elBtnReset.addEventListener("click", reset);

  for (const btn of elPresetButtons) {
    btn.addEventListener("click", () => {
      applyPreset(Number(btn.dataset.min), Number(btn.dataset.sec));
    });
  }

  const onInputChange = () => {
    if (!state.running && state.mode === "timer") {
      syncTotalFromInputs();
      updateDisplay();
    }
  };
  elInputHours.addEventListener("change", onInputChange);
  elInputMinutes.addEventListener("change", onInputChange);
  elInputSeconds.addEventListener("change", onInputChange);
}

mount();
syncTotalFromInputs();
updateDisplay();
updateControls();