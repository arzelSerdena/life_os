/**
 * The block timer's sounds and notifications. The chime is made with Web Audio, so there
 * are no sound files. Browsers only let audio start after a click, so `unlockAudio` is
 * called from the Play button.
 */

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined" || !("AudioContext" in window)) return null;
  context ??= new AudioContext();
  return context;
}

/** Call from a click, so later chimes are allowed to play. */
export function unlockAudio(): void {
  const ctx = audio();
  if (ctx?.state === "suspended") void ctx.resume().catch(() => {});
}

/** Three soft rising notes, about a second long. */
export function playChime(): void {
  const ctx = audio();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  const start = ctx.currentTime + 0.02;
  [659.25, 880, 1318.5].forEach((frequency, index) => {
    const at = start + index * 0.18;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.95);
  });
}

function notificationsAvailable(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/** Ask once, from a click; a refusal is kept by the browser and not asked again. */
export function askForNotifications(): void {
  if (notificationsAvailable() && Notification.permission === "default") {
    void Notification.requestPermission().catch(() => {});
  }
}

/** A system notification, if allowed. Clicking it brings the app forward. */
export function notify(title: string, body?: string): void {
  if (!notificationsAvailable() || Notification.permission !== "granted") return;
  try {
    const notification = new Notification(title, { body, tag: "life-os-block", silent: true });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // Some browsers only allow notifications from a service worker.
  }
}
