import { Chess } from "chess.js";

// ---------------------------------------------------------------------------
// Clasificaciones (orden = orden en el resumen)
// ---------------------------------------------------------------------------
export const CLASSES = {
  brilliant: { label: "Brillante", phrase: "una jugada brillante", symbol: "!!", color: "#1baaa6" },
  great: { label: "Gran jugada", phrase: "una gran jugada", symbol: "!", color: "#5b8baf" },
  best: { label: "Mejor", phrase: "la mejor jugada", symbol: "★", color: "#81b64c" },
  excellent: { label: "Excelente", phrase: "una jugada excelente", symbol: "✓", color: "#96bc4b" },
  good: { label: "Buena", phrase: "una buena jugada", symbol: "✓", color: "#95b776" },
  inaccuracy: { label: "Imprecisión", phrase: "una imprecisión", symbol: "?!", color: "#f0c15c" },
  mistake: { label: "Error", phrase: "un error", symbol: "?", color: "#e6912c" },
  miss: { label: "Oportunidad perdida", phrase: "una oportunidad perdida", symbol: "✕", color: "#ee6b55" },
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
  const acc = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.max(0, Math.min(100, acc));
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
export function classifyMove(move, before, after, prev) {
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

  // Gran jugada: la unica buena; la segunda opcion del motor es mucho peor.
  const second = before.lines?.[1];
  if (cls === "best" && legalCount > 1 && second && !after.winner) {
    const wpSecond = winPctFor(second, color);
    const isRecapture = prev?.move?.captured && prev.move.to === move.to && move.captured;
    if (wpBefore - wpSecond >= 15 && !isRecapture && wpAfter >= 35) cls = "great";
  }

  // Brillante: sacrificio de material que es la mejor jugada (o casi) y deja buena posicion.
  if ((cls === "best" || cls === "great" || cls === "excellent") && legalCount > 1 && wpAfter >= 50) {
    if (isSacrifice(move)) cls = "brilliant";
  }

  // Oportunidad perdida: el rival se equivoco y no lo aprovechamos.
  if ((cls === "mistake" || cls === "blunder") && prev && ["mistake", "blunder", "miss"].includes(prev.cls)) {
    if (wpAfter >= 45) cls = "miss";
  }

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
  if (cls === "miss") parts.push("Tu rival se había equivocado y no lo aprovechaste.");
  if (!["best", "great", "brilliant"].includes(cls) && bestSan) parts.push(`La mejor era ${bestSan}.`);

  return { title: `${move.san} es ${c.phrase}`, detail: parts.join(" ") };
}

// ---------------------------------------------------------------------------
// Resumen por jugador
// ---------------------------------------------------------------------------
export function summarize(results) {
  const empty = () => ({ accuracy: null, counts: Object.fromEntries(Object.keys(CLASSES).map((k) => [k, 0])) });
  const out = { w: empty(), b: empty() };
  for (const color of ["w", "b"]) {
    const mine = results.filter((r) => r && r.move.color === color);
    if (mine.length) {
      out[color].accuracy = mine.reduce((s, r) => s + r.accuracy, 0) / mine.length;
      for (const r of mine) out[color].counts[r.cls]++;
    }
  }
  return out;
}
