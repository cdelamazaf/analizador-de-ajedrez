// Analisis de una partida completa con el motor, compartido entre la revision y las estadisticas.
import { Chess } from "chess.js";
import { bookFlags, classifyMove, loadBook, terminalEval } from "./analysis.js";

export const CACHE_VERSION = "v1";
const DEPTH_PREFERENCE = [18, 14, 12];

export const cacheKey = (gameKey, depth) => `aa:${CACHE_VERSION}:${gameKey}:${depth}`;

export function readCache(gameKey, depth) {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(gameKey, depth)) || "null");
  } catch {
    return null;
  }
}

export function writeCache(gameKey, depth, evals) {
  try {
    localStorage.setItem(cacheKey(gameKey, depth), JSON.stringify(evals));
  } catch {
    /* sin espacio: no pasa nada */
  }
}

/** Busca un analisis completo guardado de la partida, con la mayor profundidad disponible. */
export function findCached(gameKey, n) {
  for (const depth of DEPTH_PREFERENCE) {
    const evals = readCache(gameKey, depth);
    if (evals && evals.length === n + 1 && evals.every(Boolean)) return { depth, evals };
  }
  return null;
}

/** Evalua una posicion con el motor (o directamente si la partida ya termino ahi). */
export async function evaluatePosition(engine, fen, depth) {
  const term = terminalEval(new Chess(fen));
  if (term) return term;
  let lines;
  try {
    lines = await engine.analyze(fen, { depth, multipv: 2 });
  } catch {
    lines = [];
  }
  const top = lines[0] || {};
  return {
    cp: top.cp ?? 0,
    mate: top.mate ?? null,
    best: top.move,
    pv: (top.pv || []).slice(0, 8),
    lines: lines.map((l) => ({ move: l.move, cp: l.cp, mate: l.mate })),
  };
}

/** Clasifica todas las jugadas a partir de las evaluaciones. */
export function classifyAll(history, evals, book) {
  const results = [];
  for (let i = 0; i < history.length; i++) {
    results[i] = classifyMove(history[i], evals[i], evals[i + 1], results[i - 1] || null, book[i]);
  }
  return results;
}

/**
 * Analiza una partida entera (usando la cache si existe).
 * Devuelve { evals, results, book } o null si se cancelo.
 */
export async function reviewGame(game, engine, depth, { cancelled = () => false, onProgress = null } = {}) {
  const n = game.history.length;
  const book = bookFlags(game.history, await loadBook());
  const found = findCached(game.key, n);
  let evals = found?.evals;
  if (!evals) {
    const cached = readCache(game.key, depth) || [];
    evals = [];
    for (let i = 0; i <= n; i++) {
      if (cancelled()) return null;
      evals[i] = cached[i] || (await evaluatePosition(engine, game.fens[i], depth));
      onProgress?.(i, n);
    }
    if (cancelled()) return null;
    writeCache(game.key, depth, evals);
  }
  return { evals, results: classifyAll(game.history, evals, book), book };
}
