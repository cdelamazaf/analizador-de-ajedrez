// Sonidos sintetizados con Web Audio (sin archivos de audio).

let ctx = null;
let enabled = localStorage.getItem("aa:sound") !== "off";

export const isSoundOn = () => enabled;
export function setSound(on) {
  enabled = on;
  localStorage.setItem("aa:sound", on ? "on" : "off");
}

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

// Golpe de madera: ruido corto filtrado con caida rapida.
function knock(at, { freq = 1800, gain = 0.5, decay = 0.07 } = {}) {
  const a = ctx;
  const len = Math.floor(a.sampleRate * decay);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = a.createBufferSource();
  src.buffer = buf;
  const bp = a.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = freq;
  bp.Q.value = 1.2;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(a.destination);
  src.start(at);
}

function tone(at, freq, dur = 0.12, gain = 0.12, type = "sine") {
  const a = ctx;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/**
 * Reproduce el sonido de una jugada (movimiento verbose de chess.js).
 * @param {object} move
 * @param {{end?: boolean}} [opts]
 */
export function playMove(move, { end = false } = {}) {
  if (!enabled || !move || !audio()) return;
  const t = ctx.currentTime + 0.005;
  const san = move.san || "";
  if (move.flags?.includes("k") || move.flags?.includes("q")) {
    knock(t, { freq: 1600 });
    knock(t + 0.09, { freq: 1500, gain: 0.45 });
  } else if (move.captured) {
    knock(t, { freq: 900, gain: 0.8, decay: 0.1 });
    knock(t + 0.03, { freq: 2200, gain: 0.3 });
  } else {
    knock(t);
  }
  if (move.promotion) tone(t + 0.05, 880, 0.18, 0.08, "triangle");
  if (san.includes("#") || end) {
    [523, 659, 784].forEach((f, i) => tone(t + 0.12 + i * 0.09, f, 0.35, 0.1, "triangle"));
  } else if (san.includes("+")) {
    tone(t + 0.04, 988, 0.16, 0.09, "square");
  }
}

/** Pequeño aviso cuando una jugada propia es ilegal. */
export function playIllegal() {
  if (!enabled || !audio()) return;
  tone(ctx.currentTime, 220, 0.15, 0.08, "sawtooth");
}
