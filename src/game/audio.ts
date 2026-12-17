export type Tone = "move" | "hit" | "fizzle" | "reveal" | "win" | "lose";

let ctx: AudioContext | null = null;

export function unlockAudio(): void {
  if (typeof window === "undefined") return;
  const Ctx = window.AudioContext;
  if (!Ctx) return;
  if (!ctx) ctx = new Ctx();
  if (ctx.state === "suspended") void ctx.resume();
}

export function playTone(kind: Tone): void {
  if (!ctx || ctx.state !== "running") return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = kind === "hit" || kind === "fizzle" ? "triangle" : "sine";
  const freq: Record<Tone, number> = {
    move: 196,
    hit: 128,
    fizzle: 86,
    reveal: 392,
    win: 330,
    lose: 98,
  };
  osc.frequency.setValueAtTime(freq[kind], now);
  if (kind === "win") osc.frequency.exponentialRampToValueAtTime(620, now + 0.18);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.045, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === "win" ? 0.38 : 0.14));
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.42);
  if (kind === "hit" && typeof navigator !== "undefined" && navigator.vibrate) {
    navigator.vibrate(10);
  }
}
