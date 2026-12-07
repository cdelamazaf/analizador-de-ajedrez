import { Chess } from "chess.js";

// ---------------------------------------------------------------------------
// Clasificaciones (orden = orden en el resumen)
// ---------------------------------------------------------------------------
export const CLASSES = {
  brilliant: { label: "Brillante", phrase: "una jugada brillante", symbol: "!!", color: "#1baaa6" },
  great: { label: "Genial", phrase: "una jugada genial", symbol: "!", color: "#5b8baf" },
  book: {
    label: "Libro",
    phrase: "una jugada de libro",
    symbol: `<svg viewBox="0 0 24 24" width="62%" height="62%" fill="currentColor"><path d="M3 5.5C5.6 4.3 8.6 4.4 11 6v13c-2.4-1.5-5.4-1.6-8-.5zM21 5.5c-2.6-1.2-5.6-1.1-8 .5v13c2.4-1.5 5.4-1.6 8-.5z"/></svg>`,
    color: "#a88865",
  },
  best: { label: "Mejor", phrase: "la mejor jugada", symbol: "★", color: "#81b64c" },
  excellent: { label: "Excelente", phrase: "una jugada excelente", symbol: "✓", color: "#96bc4b" },
  good: { label: "Buena", phrase: "una buena jugada", symbol: "✓", color: "#95b776" },
  inaccuracy: { label: "Imprecisión", phrase: "una imprecisión", symbol: "?!", color: "#f0c15c" },
  mistake: { label: "Error", phrase: "un error", symbol: "?", color: "#e6912c" },
  miss: { label: "Omisión", phrase: "una omisión", symbol: "✕", color: "#ee6b55" },
  blunder: { label: "Error grave", phrase: "un error grave", symbol: "??", color: "#ca3431" },
};

const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// ---------------------------------------------------------------------------
// Evaluaciones (siempre desde las blancas)
// ---------------------------------------------------------------------------

/** Probabilidad de ganar (0-100) para las blancas. Formula de Lichess. */
export function whiteWinPct(ev) {
  if (!ev) return 50;
  if (ev.winner) return ev.winner === "w" ? 100 : ev.winner === "b" ? 0 : 50;
  if (ev.mate != null) return ev.mate > 0 ? 100 : 0;
  const cp = Math.max(-1500, Math.min(1500, ev.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

function winPctFor(ev, color) {
  const w = whiteWinPct(ev);
  return color === "w" ? w : 100 - w;
}

export function formatEval(ev, { short = false } = {}) {
  if (!ev) return "";
  if (ev.winner === "w") return "1-0";
  if (ev.winner === "b") return "0-1";
  if (ev.winner === "d") return "½-½";
  if (ev.mate != null) return (short ? "" : ev.mate > 0 ? "+" : "-") + "M" + Math.abs(ev.mate);
  const v = (ev.cp ?? 0) / 100;
  if (short) return Math.abs(v).toFixed(1);
  return (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toFixed(2);
}

/** Barra de evaluacion: porcentaje de la barra que es blanco. */
export function evalBarPct(ev) {
  if (!ev) return 50;
  if (ev.winner) return ev.winner === "w" ? 100 : ev.winner === "b" ? 0 : 50;
  if (ev.mate != null) return ev.mate > 0 ? 100 : 0;
  // Escala parecida a la de los sitios populares: +-4 peones ~ 90/10.
  const pct = whiteWinPct(ev);
  return Math.max(4, Math.min(96, pct));
}

/** Precision de una jugada a partir de la perdida de probabilidad de ganar (Lichess). */
export function moveAccuracy(loss) {
  // +1 = "bono de incertidumbre" que usa Lichess
  const acc = 103.1668100711649 * Math.exp(-0.04354415386753951 * loss) - 3.166924740191411 + 1;
  return Math.max(0, Math.min(100, acc));
}

// ---------------------------------------------------------------------------
// Libro de aperturas (base publica de Lichess, CC0)
// ---------------------------------------------------------------------------
/** Hash FNV-1a de una posicion (piezas + turno + enroques). Debe coincidir con scripts/build-openings.mjs */
export function positionKey(fen) {
  const s = fen.split(" ").slice(0, 3).join(" ");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

let bookPromise = null;
export function loadBook() {
  bookPromise ||= fetch("/openings.json")
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => new Set(list))
    .catch(() => new Set());
  return bookPromise;
}

/** Marca como libro las jugadas mientras la partida siga una linea de apertura conocida. */
export function bookFlags(history, book) {
  const flags = [];
  let inBook = true;
  for (const m of history) {
    inBook = inBook && book.has(positionKey(m.after));
    flags.push(inBook);
  }
  return flags;
}

// ---------------------------------------------------------------------------
// Posiciones terminales
// ---------------------------------------------------------------------------
export function terminalEval(chess) {
  if (chess.isCheckmate()) return { winner: chess.turn() === "w" ? "b" : "w" };
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return { winner: "d" };
  return null;
}

export function uciToSan(fen, uci) {
  if (!uci) return null;
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return m.san;
  } catch {
    return null;
  }
}

export function pvToSan(fen, pv, max = 6) {
  const c = new Chess(fen);
  const out = [];
  for (const uci of (pv || []).slice(0, max)) {
    try {
      const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Deteccion de sacrificios (para "Brillante")
// ---------------------------------------------------------------------------
function isSacrifice(move) {
  if (move.promotion) return false;
  const capturedValue = move.captured ? VALUES[move.captured] : 0;
  const after = new Chess(move.after);
  const opp = move.color === "w" ? "b" : "w";

  // Capturas legales del rival en la posicion resultante.
  const captures = after.moves({ verbose: true }).filter((m) => m.captured);
  for (const cap of captures) {
    const victim = VALUES[cap.captured];
    if (victim < 3) continue; // solo piezas, no peones
    if (victim <= capturedValue) continue; // es un cambio, no un sacrificio
    const attacker = VALUES[cap.piece];
    const defended = after.attackers(cap.to, move.color).length > 0;
    // La pieza cae gratis o a cambio de algo de menor valor.
    if (!defended || attacker < victim) {
      // Ignorar si el rival nos amenazaba algo de antes y simplemente no lo salvamos
      // con una pieza distinta a la movida y ya estaba colgando.
      if (cap.to !== move.to) {
        const before = new Chess(move.before);
        const wasHanging =
          before.attackers(cap.to, opp).length > 0 &&
          (before.attackers(cap.to, move.color).length === 0 ||
            Math.min(...before.attackers(cap.to, opp).map((s) => VALUES[before.get(s).type])) < victim);
        if (wasHanging) continue;
      }
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Clasificacion de una jugada
// ---------------------------------------------------------------------------
/**
 * @param move   movimiento verbose de chess.js (con before/after)
 * @param before evaluacion de la posicion anterior {cp, mate, winner, best, lines}
 * @param after  evaluacion de la posicion posterior
 * @param prev   resultado de la clasificacion de la jugada anterior (del rival) o null
 */
// Diferencia de probabilidad de ganar entre la mejor y la segunda jugada para llamarla "Genial".
const GREAT_GAP = 10;

export function classifyMove(move, before, after, prev, isBook = false) {
  const color = move.color;
  const uci = move.from + move.to + (move.promotion || "");
  const wpBefore = winPctFor(before, color);
  const wpAfter = winPctFor(after, color);
  const isBest = before.best === uci || (after.winner && after.winner === color);
  const loss = isBest ? 0 : Math.max(0, wpBefore - wpAfter);
  const legalCount = new Chess(move.before).moves().length;

  let cls;
  if (isBest) cls = "best";
  else if (loss <= 2) cls = "excellent";
  else if (loss <= 5) cls = "good";
  else if (loss <= 10) cls = "inaccuracy";
  else if (loss <= 20) cls = "mistake";
  else cls = "blunder";

  // Genial: la unica buena; la segunda opcion del motor es bastante peor.
  const second = before.lines?.[1];
  if (cls === "best" && legalCount > 1 && second && !after.winner) {
    const wpSecond = winPctFor(second, color);
    const isRecapture = prev?.move?.captured && prev.move.to === move.to && move.captured;
    if (wpBefore - wpSecond >= GREAT_GAP && !isRecapture && wpAfter >= 35) cls = "great";
  }

  // Brillante: sacrificio de material que es la mejor jugada (o casi) y deja buena posicion.
  if ((cls === "best" || cls === "great" || cls === "excellent") && legalCount > 1 && wpAfter >= 50) {
    if (isSacrifice(move)) cls = "brilliant";
  }

  // Omision: habia una oportunidad clara (el rival acababa de fallar, o el motor
  // veia una jugada muy fuerte) y se dejo pasar, pero sin llegar a perder la partida.
  // Un error grave (> 20 %) siempre se queda como error grave.
  if (cls === "mistake") {
    const hadChance = (prev && prev.loss >= 10) || wpBefore >= 70;
    if (hadChance && wpAfter >= 35) cls = "miss";
  }

  // Libro: la partida sigue una linea de apertura conocida (y no es un error).
  if (isBook && ["best", "excellent", "good", "great"].includes(cls)) cls = "book";

  return {
    cls,
    loss,
    accuracy: moveAccuracy(loss),
    uci,
    bestUci: before.best,
    bestSan: uciToSan(move.before, before.best),
    wpBefore,
    wpAfter,
    move,
  };
}

/** Texto explicativo de una jugada clasificada. */
export function explain(result, before, after) {
  const { cls, move, bestSan } = result;
  const c = CLASSES[cls];
  const parts = [];
  const me = move.color;
  const sign = me === "w" ? 1 : -1;

  if (after.winner && after.winner === me) parts.push("¡Jaque mate!");
  else if (after.mate != null && after.mate * sign > 0) parts.push(`Tienes mate en ${Math.abs(after.mate)}.`);
  else if (after.mate != null && after.mate * sign < 0) parts.push(`Permite mate en ${Math.abs(after.mate)}.`);
  else if (before.mate != null && before.mate * sign > 0) parts.push(`Se escapó un mate en ${Math.abs(before.mate)}.`);

  if (cls === "brilliant") parts.push("Sacrificas material y la posición sigue siendo muy buena.");
  if (cls === "great") parts.push("Era la única jugada buena en esta posición.");
  if (cls === "miss") parts.push("Tenías una buena oportunidad y la dejaste pasar.");
  if (cls === "book") parts.push("Es teoría de apertura conocida.");
  if (!["best", "great", "brilliant", "book"].includes(cls) && bestSan) parts.push(`La mejor era ${bestSan}.`);

  return { title: `${move.san} es ${c.phrase}`, detail: parts.join(" ") };
}

// ---------------------------------------------------------------------------
// Resumen por jugador
// ---------------------------------------------------------------------------
/**
 * Precision de partida con el metodo de Lichess: mitad media ponderada por la
 * volatilidad de la partida, mitad media armonica (que castiga mucho los errores graves).
 * @param results jugadas clasificadas
 * @param evals   evaluaciones de cada posicion (0..n)
 */
export function summarize(results, evals = []) {
  const empty = () => ({ accuracy: null, counts: Object.fromEntries(Object.keys(CLASSES).map((k) => [k, 0])) });
  const out = { w: empty(), b: empty() };

  // Pesos: desviacion estandar de la probabilidad de ganar en ventanas deslizantes.
  const wins = evals.map((e) => whiteWinPct(e));
  const size = Math.max(2, Math.min(8, Math.floor(wins.length / 10)));
  const windows = [];
  for (let i = 0; i < Math.min(size, wins.length) - 2; i++) windows.push(wins.slice(0, size));
  for (let i = 0; i + size <= wins.length; i++) windows.push(wins.slice(i, i + size));
  const weights = windows.map((xs) => Math.max(0.5, Math.min(12, stdDev(xs))));

  for (const color of ["w", "b"]) {
    const accs = [];
    const ws = [];
    results.forEach((r, i) => {
      if (!r || r.move.color !== color) return;
      out[color].counts[r.cls]++;
      accs.push(r.accuracy);
      ws.push(weights[i] ?? 1);
    });
    if (!accs.length) continue;
    const totalW = ws.reduce((s, w) => s + w, 0);
    const weighted = accs.reduce((s, a, i) => s + a * ws[i], 0) / totalW;
    const harmonic = accs.length / accs.reduce((s, a) => s + 1 / Math.max(a, 1), 0);
    out[color].accuracy = (weighted + harmonic) / 2;
  }
  return out;
}

// Puntos (precision -> rating) para estimar el nivel de juego de una partida.
// Calibrado a ojo con partidas reales analizadas aqui (no es la formula de Chess.com).
const RATING_CURVE = [
  [0, 100], [40, 300], [50, 550], [60, 750], [70, 950], [78, 1200],
  [84, 1500], [88, 1800], [91, 2200], [94, 2700], [97, 3100], [100, 3300],
];

/** Rating aproximado al que se jugo la partida, segun la precision. */
export function estimateRating(accuracy) {
  if (accuracy == null) return null;
  const a = Math.max(0, Math.min(100, accuracy));
  for (let i = 1; i < RATING_CURVE.length; i++) {
    const [x1, y1] = RATING_CURVE[i];
    if (a <= x1) {
      const [x0, y0] = RATING_CURVE[i - 1];
      const r = y0 + ((a - x0) / (x1 - x0)) * (y1 - y0);
      return Math.round(r / 50) * 50;
    }
  }
  return 3300;
}

function stdDev(xs) {
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
}
