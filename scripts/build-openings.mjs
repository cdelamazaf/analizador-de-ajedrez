// Genera public/openings.json: el conjunto de posiciones de apertura conocidas,
// a partir de la base publica de Lichess (https://github.com/lichess-org/chess-openings, CC0).
// Uso: node scripts/build-openings.mjs
import { writeFileSync } from "node:fs";
import { Chess } from "chess.js";

const BASE = "https://raw.githubusercontent.com/lichess-org/chess-openings/master";

// Debe coincidir con positionKey() de src/analysis.js
function positionKey(fen) {
  const s = fen.split(" ").slice(0, 3).join(" ");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const keys = new Set();
let lines = 0;
for (const file of ["a", "b", "c", "d", "e"]) {
  const res = await fetch(`${BASE}/${file}.tsv`);
  if (!res.ok) throw new Error(`No se pudo descargar ${file}.tsv (${res.status})`);
  const rows = (await res.text()).trim().split("\n").slice(1);
  for (const row of rows) {
    const pgn = row.split("\t")[2];
    if (!pgn) continue;
    const chess = new Chess();
    const sans = pgn.replace(/\d+\.(\.\.)?/g, " ").trim().split(/\s+/);
    for (const san of sans) {
      try {
        chess.move(san);
      } catch {
        break;
      }
      keys.add(positionKey(chess.fen()));
    }
    lines++;
  }
}

writeFileSync(new URL("../public/openings.json", import.meta.url), JSON.stringify([...keys]));
console.log(`${lines} lineas de apertura, ${keys.size} posiciones`);
