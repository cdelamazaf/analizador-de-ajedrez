// Genera una imagen (PNG) del tablero con la jugada y su clasificacion, para compartir.
import { CLASSES } from "./analysis.js";

const FILES = "abcdefgh";
const LIGHT = "#ebecd0";
const DARK = "#739552";
const BOOK_PATH = "M3 5.5C5.6 4.3 8.6 4.4 11 6v13c-2.4-1.5-5.4-1.6-8-.5zM21 5.5c-2.6-1.2-5.6-1.1-8 .5v13c2.4-1.5 5.4-1.6 8-.5z";

let piecesPromise = null;

/** Convierte cada pieza del sprite SVG en una imagen independiente para dibujarla en canvas. */
function loadPieces() {
  piecesPromise ||= fetch("/pieces.svg")
    .then((r) => r.text())
    .then(async (text) => {
      const doc = new DOMParser().parseFromString(text, "image/svg+xml");
      const out = {};
      await Promise.all(
        ["wk", "wq", "wr", "wb", "wn", "wp", "bk", "bq", "br", "bb", "bn", "bp"].map(async (id) => {
          const g = doc.getElementById(id);
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="240" height="240">${g.outerHTML}</svg>`;
          const img = new Image();
          img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
          await img.decode();
          out[id] = img;
        })
      );
      return out;
    });
  return piecesPromise;
}

function squareXY(sq, flipped) {
  const f = FILES.indexOf(sq[0]);
  const r = Number(sq[1]) - 1;
  return flipped ? { x: 7 - f, y: r } : { x: f, y: 7 - r };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBadge(ctx, cx, cy, radius, cls) {
  const c = CLASSES[cls];
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.35)";
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = c.color;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = radius * 0.16;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  ctx.fillStyle = "#fff";
  if (cls === "book") {
    const s = (radius * 1.2) / 24;
    ctx.save();
    ctx.translate(cx - 12 * s, cy - 12 * s);
    ctx.scale(s, s);
    ctx.fill(new Path2D(BOOK_PATH));
    ctx.restore();
    return;
  }
  ctx.font = `900 ${radius * (c.symbol.length > 1 ? 0.95 : 1.15)}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(c.symbol, cx, cy + radius * 0.05);
}

/**
 * @param {object} o
 * @param {string} o.fen
 * @param {boolean} o.flipped
 * @param {{from:string,to:string}} [o.lastMove]
 * @param {string} [o.cls]
 * @param {string} o.title   linea principal ("Nf3 es una jugada brillante")
 * @param {string} o.subtitle linea secundaria (jugadores)
 * @param {string} [o.evalText]
 * @returns {Promise<Blob>}
 */
export async function renderShareImage(o) {
  const pieces = await loadPieces();
  const W = 1080, PAD = 48, BOARD = W - PAD * 2, HEAD = 190, FOOT = 110;
  const H = HEAD + BOARD + FOOT;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#262421";
  ctx.fillRect(0, 0, W, H);

  // Cabecera
  const c = o.cls ? CLASSES[o.cls] : null;
  if (c) drawBadge(ctx, PAD + 42, 82, 40, o.cls);
  const tx = c ? PAD + 104 : PAD;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = c ? c.color : "#fff";
  ctx.font = `800 50px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(o.title, tx, 98, W - tx - PAD - 170);
  ctx.fillStyle = "#a09f9d";
  ctx.font = `600 30px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(o.subtitle, PAD, 160, W - PAD * 2);
  if (o.evalText) {
    ctx.font = `800 34px "Segoe UI", system-ui, sans-serif`;
    const w = ctx.measureText(o.evalText).width + 34;
    const white = !o.evalText.startsWith("-") && o.evalText !== "0-1";
    roundRect(ctx, W - PAD - w, 52, w, 58, 8);
    ctx.fillStyle = white ? "#fff" : "#111";
    ctx.fill();
    ctx.fillStyle = white ? "#222" : "#fff";
    ctx.textAlign = "center";
    ctx.fillText(o.evalText, W - PAD - w / 2, 94);
  }

  // Tablero
  const sqSize = BOARD / 8;
  const bx = PAD, by = HEAD;
  ctx.save();
  roundRect(ctx, bx, by, BOARD, BOARD, 10);
  ctx.clip();
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? LIGHT : DARK;
      ctx.fillRect(bx + x * sqSize, by + y * sqSize, sqSize, sqSize);
    }
  if (o.lastMove) {
    ctx.fillStyle = "rgba(255,255,51,0.5)";
    for (const s of [o.lastMove.from, o.lastMove.to]) {
      const { x, y } = squareXY(s, o.flipped);
      ctx.fillRect(bx + x * sqSize, by + y * sqSize, sqSize, sqSize);
    }
  }
  ctx.font = `700 22px "Segoe UI", system-ui, sans-serif`;
  for (let i = 0; i < 8; i++) {
    ctx.textAlign = "left";
    ctx.fillStyle = i % 2 === 0 ? DARK : LIGHT;
    ctx.fillText(String(o.flipped ? i + 1 : 8 - i), bx + 6, by + i * sqSize + 26);
    ctx.textAlign = "right";
    ctx.fillStyle = i % 2 === 0 ? LIGHT : DARK;
    ctx.fillText(o.flipped ? FILES[7 - i] : FILES[i], bx + (i + 1) * sqSize - 6, by + BOARD - 8);
  }
  const rows = o.fen.split(" ")[0].split("/");
  rows.forEach((row, ri) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        f += Number(ch);
        continue;
      }
      const id = (ch === ch.toUpperCase() ? "w" : "b") + ch.toLowerCase();
      const { x, y } = squareXY(FILES[f] + (8 - ri), o.flipped);
      ctx.drawImage(pieces[id], bx + x * sqSize, by + y * sqSize, sqSize, sqSize);
      f++;
    }
  });
  ctx.restore();

  if (o.cls && o.lastMove) {
    const { x, y } = squareXY(o.lastMove.to, o.flipped);
    const r = sqSize * 0.24;
    const cx = Math.min(bx + (x + 1) * sqSize - r * 0.3, bx + BOARD - r - 4);
    const cy = Math.max(by + y * sqSize + r * 0.3, by + r + 4);
    drawBadge(ctx, cx, cy, r, o.cls);
  }

  // Pie
  ctx.textAlign = "left";
  ctx.fillStyle = "#81b64c";
  ctx.font = `800 34px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText("Analizador de Ajedrez", PAD, H - 44);
  ctx.textAlign = "right";
  ctx.fillStyle = "#a09f9d";
  ctx.font = `600 28px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(location.host, W - PAD, H - 46);

  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** Comparte la imagen con el menu del sistema (celular) o la descarga (computador). */
export async function shareImage(blob, filename, text) {
  const file = new File([blob], filename, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return "shared";
    } catch (e) {
      if (e.name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return "downloaded";
}
