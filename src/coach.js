// Resumen tipo entrenador: fases de la partida, precision por fase, frase del entrenador
// y estadisticas de varias partidas.
import { CLASSES, formatEval, summarize, estimateRating } from "./analysis.js";

export const PHASES = {
  opening: { label: "Apertura", the: "la apertura" },
  middle: { label: "Medio juego", the: "el medio juego" },
  end: { label: "Final", the: "el final" },
};
const PHASE_KEYS = Object.keys(PHASES);
const ERROR_CLASSES = ["mistake", "miss", "blunder"];
const VALUES = { n: 3, b: 3, r: 5, q: 9 };

/** Material sin peones ni reyes de una posicion (suma de los dos bandos) y si quedan damas. */
function material(fen) {
  let total = 0;
  let queens = 0;
  for (const ch of fen.split(" ")[0]) {
    const v = VALUES[ch.toLowerCase()];
    if (v) total += v;
    if (ch === "q" || ch === "Q") queens++;
  }
  return { total, queens };
}

/**
 * Fase de cada jugada (indice de la jugada en history).
 * - Apertura: mientras se siguen jugadas de libro o en las primeras ~8 jugadas, si no se cambio mucho material.
 * - Final: cuando queda poco material (o no hay damas y ya se cambiaron varias piezas).
 * - Medio juego: lo demas. Las fases solo avanzan, nunca retroceden.
 */
export function gamePhases(game, book = []) {
  let lastBook = -1;
  book.forEach((b, i) => b && (lastBook = i));
  const openingEnd = Math.min(30, Math.max(lastBook + 1, 16));
  const out = [];
  let phase = "opening";
  for (let i = 0; i < game.history.length; i++) {
    const { total, queens } = material(game.fens[i]);
    if (phase !== "end" && (total <= 26 || (queens === 0 && total <= 32))) phase = "end";
    else if (phase === "opening" && (i >= openingEnd || total < 50)) phase = "middle";
    out.push(phase);
  }
  return out;
}

function accuracyOf(accs) {
  if (accs.length < 3) return null;
  const mean = accs.reduce((s, a) => s + a, 0) / accs.length;
  const harmonic = accs.length / accs.reduce((s, a) => s + 1 / Math.max(a, 1), 0);
  return (mean + harmonic) / 2;
}

/** Precision y errores por fase para cada color. */
export function phaseStats(results, phases) {
  const out = {};
  for (const c of ["w", "b"]) {
    out[c] = {};
    for (const p of PHASE_KEYS) {
      const rs = results.filter((r, i) => r && r.move.color === c && phases[i] === p);
      out[c][p] = {
        moves: rs.length,
        accuracy: accuracyOf(rs.map((r) => r.accuracy)),
        errors: rs.filter((r) => ERROR_CLASSES.includes(r.cls)).length,
        blunders: rs.filter((r) => r.cls === "blunder").length,
      };
    }
  }
  return out;
}

/** Clase (icono) que corresponde a una precision, para mostrarla con color. */
export function accuracyClass(acc) {
  if (acc == null) return null;
  if (acc >= 90) return "best";
  if (acc >= 80) return "excellent";
  if (acc >= 70) return "good";
  if (acc >= 60) return "inaccuracy";
  if (acc >= 45) return "mistake";
  return "blunder";
}

const moveNumber = (game, i) => {
  const startNum = Number(game.fens[0].split(" ")[5]) || 1;
  const offset = game.history[0]?.color === "b" ? 1 : 0;
  const num = startNum + Math.floor((i + offset) / 2);
  return game.history[i].color === "w" ? `${num}.` : `${num}…`;
};

/**
 * Frases del entrenador para un color. Devuelve una lista de { text, ply? } (ply para enlazar a la jugada).
 * @param {boolean} you  true si el texto va dirigido al usuario ("Jugaste"), false para tercera persona.
 */
export function coachLines(game, results, evals, phases, color, you) {
  const name = color === "w" ? game.white.name : game.black.name;
  const v = you
    ? { played: "Jugaste", cost: "te costó", found: "Encontraste", made: "cometiste", subj: "" }
    : { played: `${name} jugó`, cost: "le costó", found: `${name} encontró`, made: "cometió", subj: name + " " };
  const ps = phaseStats(results, phases)[color];
  const lines = [];

  const withAcc = PHASE_KEYS.filter((p) => ps[p].accuracy != null);
  if (withAcc.length >= 2) {
    const best = withAcc.reduce((a, b) => (ps[b].accuracy > ps[a].accuracy ? b : a));
    const worst = withAcc.reduce((a, b) => (ps[b].accuracy < ps[a].accuracy ? b : a));
    const ba = ps[best].accuracy, wa = ps[worst].accuracy;
    if (ba - wa >= 8) {
      const good = ba >= 85 ? "muy bien" : ba >= 70 ? "bien" : "mejor";
      const why = ps[worst].blunders
        ? `: ahí ${v.made} ${ps[worst].blunders === 1 ? "un error grave" : `${ps[worst].blunders} errores graves`}`
        : ps[worst].errors
          ? `: ahí ${v.made} ${ps[worst].errors === 1 ? "un error" : `${ps[worst].errors} errores`}`
          : "";
      lines.push({
        text: `${v.played} ${good} ${PHASES[best].the} (${ba.toFixed(0)}%), pero ${PHASES[worst].the} ${v.cost} más (${wa.toFixed(0)}%)${why}.`,
      });
    } else {
      const avg = withAcc.reduce((s, p) => s + ps[p].accuracy, 0) / withAcc.length;
      const level = avg >= 88 ? "a un nivel muy alto" : avg >= 75 ? "de forma sólida" : avg >= 60 ? "de forma irregular" : "con muchas dificultades";
      lines.push({ text: `${v.played} parejo en toda la partida, ${level} (cerca de ${avg.toFixed(0)}% en cada fase).` });
    }
  } else if (withAcc.length === 1) {
    lines.push({ text: `Casi toda la partida se jugó en ${PHASES[withAcc[0]].the} (${ps[withAcc[0]].accuracy.toFixed(0)}% de precisión).` });
  }

  // Momento clave: el error que mas probabilidad de ganar le costo
  let key = -1;
  results.forEach((r, i) => {
    if (r && r.move.color === color && ERROR_CLASSES.includes(r.cls) && (key < 0 || r.loss > results[key].loss)) key = i;
  });
  if (key >= 0) {
    const r = results[key];
    const from = formatEval(evals[key]);
    const to = formatEval(evals[key + 1]);
    lines.push({
      text: `El momento clave fue ${moveNumber(game, key)} ${r.move.san} (${CLASSES[r.cls].label.toLowerCase()}): la evaluación pasó de ${from} a ${to}.${
        r.bestSan ? ` Lo mejor era ${r.bestSan}.` : ""
      }`,
      ply: key + 1,
    });
  } else if (results.some((r) => r && r.move.color === color)) {
    lines.push({ text: `${you ? "No cometiste" : `${name} no cometió`} ningún error ni error grave. ¡Gran partida!` });
  }

  const shiny = results.filter((r) => r && r.move.color === color && (r.cls === "brilliant" || r.cls === "great"));
  if (shiny.length) {
    const b = shiny.filter((r) => r.cls === "brilliant").length;
    const what = b ? (b === 1 ? "una jugada brillante" : `${b} jugadas brillantes`) : shiny.length === 1 ? "una jugada genial" : `${shiny.length} jugadas geniales`;
    const first = results.indexOf(shiny[0]);
    lines.push({ text: `${v.found} ${what}, como ${moveNumber(game, first)} ${shiny[0].move.san}.`, ply: first + 1 });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Estadisticas de varias partidas
// ---------------------------------------------------------------------------

/** Resumen de una partida analizada desde el punto de vista de un color. */
export function gameRecord(game, results, evals, phases, color) {
  const sum = summarize(results, evals)[color];
  const ps = phaseStats(results, phases)[color];
  const low = { moves: 0, errors: 0 };
  const normal = { moves: 0, errors: 0 };
  const brilliants = []; // plies (1 = primera jugada) de tus jugadas brillantes
  const lowLimit = game.initialClock ? Math.max(20, game.initialClock * 0.1) : null;
  results.forEach((r, i) => {
    if (!r || r.move.color !== color) return;
    if (r.cls === "brilliant") brilliants.push({ ply: i + 1, san: r.move.san });
    const clock = game.clocks[i];
    const bucket = lowLimit && clock != null && clock < lowLimit ? low : normal;
    bucket.moves++;
    if (ERROR_CLASSES.includes(r.cls)) bucket.errors++;
  });
  return { color, accuracy: sum.accuracy, counts: sum.counts, phases: ps, low, normal, brilliants };
}

/** Junta los registros de varias partidas y saca conclusiones ("errores tipicos"). */
export function aggregate(records) {
  const n = records.length;
  const counts = Object.fromEntries(Object.keys(CLASSES).map((k) => [k, 0]));
  const phases = Object.fromEntries(PHASE_KEYS.map((p) => [p, { moves: 0, errors: 0, blunders: 0, accSum: 0, accN: 0 }]));
  const low = { moves: 0, errors: 0 };
  const normal = { moves: 0, errors: 0 };
  let accSum = 0, accN = 0;
  const byColor = { w: { s: 0, n: 0 }, b: { s: 0, n: 0 } };
  for (const r of records) {
    for (const k in counts) counts[k] += r.counts[k] || 0;
    for (const p of PHASE_KEYS) {
      const x = r.phases[p];
      phases[p].moves += x.moves;
      phases[p].errors += x.errors;
      phases[p].blunders += x.blunders;
      if (x.accuracy != null) {
        phases[p].accSum += x.accuracy;
        phases[p].accN++;
      }
    }
    low.moves += r.low.moves;
    low.errors += r.low.errors;
    normal.moves += r.normal.moves;
    normal.errors += r.normal.errors;
    if (r.accuracy != null) {
      accSum += r.accuracy;
      accN++;
      byColor[r.color].s += r.accuracy;
      byColor[r.color].n++;
    }
  }
  const accuracy = accN ? accSum / accN : null;
  const phaseAcc = Object.fromEntries(PHASE_KEYS.map((p) => [p, phases[p].accN ? phases[p].accSum / phases[p].accN : null]));

  // Conclusiones
  const tips = [];
  const errTotal = counts.mistake + counts.miss + counts.blunder;
  if (n) {
    tips.push(`Cometes en promedio ${(counts.blunder / n).toFixed(1)} errores graves y ${((counts.mistake + counts.miss) / n).toFixed(1)} errores por partida.`);
  }
  const perMove = PHASE_KEYS.filter((p) => phases[p].moves >= 10).map((p) => [p, phases[p].errors / phases[p].moves]);
  if (perMove.length >= 2 && errTotal) {
    const worst = perMove.reduce((a, b) => (b[1] > a[1] ? b : a));
    const best = perMove.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (worst[1] > best[1] * 1.3) {
      tips.push(`Tu fase más débil es ${PHASES[worst[0]].the}: fallas en ${(worst[1] * 100).toFixed(0)}% de las jugadas, contra ${(best[1] * 100).toFixed(0)}% en ${PHASES[best[0]].the}.`);
    }
  }
  if (low.moves >= 15 && normal.moves >= 15) {
    const lr = low.errors / low.moves, nr = normal.errors / normal.moves;
    if (lr > nr * 1.5 && lr - nr > 0.03) {
      tips.push(`Con poco tiempo en el reloj cometes ${(lr / Math.max(nr, 0.001)).toFixed(1)} veces más errores. Intenta administrar mejor el tiempo.`);
    } else if (lr <= nr * 1.1) {
      tips.push("Manejas bien los apuros de tiempo: con poco reloj no fallas más que de costumbre.");
    }
  }
  if (byColor.w.n >= 3 && byColor.b.n >= 3) {
    const w = byColor.w.s / byColor.w.n, b = byColor.b.s / byColor.b.n;
    if (Math.abs(w - b) >= 4) {
      tips.push(`Juegas con más precisión con ${w > b ? "blancas" : "negras"} (${Math.max(w, b).toFixed(0)}% contra ${Math.min(w, b).toFixed(0)}%).`);
    }
  }
  const shiny = [];
  if (counts.brilliant) shiny.push(`${counts.brilliant} jugada${counts.brilliant === 1 ? " brillante" : "s brillantes"}`);
  if (counts.great) shiny.push(`${counts.great} jugada${counts.great === 1 ? " genial" : "s geniales"}`);
  if (shiny.length) tips.push(`En estas partidas encontraste ${shiny.join(" y ")}.`);
  return { n, accuracy, rating: estimateRating(accuracy), counts, phases, phaseAcc, tips };
}
