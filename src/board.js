import { CLASSES } from "./analysis.js";

const FILES = "abcdefgh";

function squareXY(sq, flipped) {
  const f = FILES.indexOf(sq[0]);
  const r = Number(sq[1]) - 1;
  return flipped ? { x: 7 - f, y: r } : { x: f, y: 7 - r };
}

function parseFen(fen) {
  const pieces = [];
  const rows = fen.split(" ")[0].split("/");
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else {
        const color = ch === ch.toUpperCase() ? "w" : "b";
        pieces.push({ sq: FILES[f] + (8 - i), id: color + ch.toLowerCase() });
        f++;
      }
    }
  });
  return pieces;
}

/** Tablero de solo lectura con flechas, resaltado de ultima jugada e iconos de clasificacion. */
export class Board {
  constructor(el) {
    this.el = el;
    this.el.classList.add("board");
    this.el.innerHTML = `
      <div class="board-squares"></div>
      <div class="board-highlights"></div>
      <div class="board-pieces"></div>
      <svg class="board-arrows" viewBox="0 0 8 8"></svg>
      <div class="board-badges"></div>`;
    this.squares = el.querySelector(".board-squares");
    this.highlights = el.querySelector(".board-highlights");
    this.piecesEl = el.querySelector(".board-pieces");
    this.arrowsEl = el.querySelector(".board-arrows");
    this.badgesEl = el.querySelector(".board-badges");
    this.flipped = false;
    this.drawSquares();
  }

  setFlipped(flipped) {
    if (this.flipped === flipped) return;
    this.flipped = flipped;
    this.drawSquares();
    if (this.last) this.set({ ...this.last, animate: false });
  }

  drawSquares() {
    let html = "";
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const light = (x + y) % 2 === 0;
        const file = this.flipped ? FILES[7 - x] : FILES[x];
        const rank = this.flipped ? y + 1 : 8 - y;
        let coords = "";
        if (x === 0) coords += `<span class="coord rank">${rank}</span>`;
        if (y === 7) coords += `<span class="coord file">${file}</span>`;
        html += `<div class="sq ${light ? "light" : "dark"}">${coords}</div>`;
      }
    }
    this.squares.innerHTML = html;
  }

  /**
   * @param {object} o
   * @param {string} o.fen
   * @param {{from:string,to:string}} [o.lastMove]
   * @param {string} [o.badge] clave de CLASSES para el icono sobre la casilla destino
   * @param {{from:string,to:string,color:string}[]} [o.arrows]
   * @param {boolean} [o.animate]
   */
  set(o) {
    this.last = o;
    const { fen, lastMove, badge, arrows = [], animate } = o;

    // Resaltado de la ultima jugada
    this.highlights.innerHTML = lastMove
      ? [lastMove.from, lastMove.to].map((s) => this.cell(s, `<div class="hl"></div>`)).join("")
      : "";

    // Piezas
    const pieces = parseFen(fen);
    this.piecesEl.innerHTML = pieces
      .map(
        (p) =>
          `<div class="piece" data-sq="${p.sq}" style="${this.pos(p.sq)}"><svg viewBox="0 0 40 40"><use href="/pieces.svg#${p.id}"/></svg></div>`
      )
      .join("");

    if (animate && lastMove) {
      const el = this.piecesEl.querySelector(`[data-sq="${lastMove.to}"]`);
      if (el) {
        el.style.transition = "none";
        el.style.transform = this.translate(lastMove.from);
        el.getBoundingClientRect();
        el.style.transition = "";
        el.style.transform = this.translate(lastMove.to);
        // Enroque: la torre tambien se mueve
        if (lastMove.castle) {
          const rook = this.piecesEl.querySelector(`[data-sq="${lastMove.castle.to}"]`);
          if (rook) {
            rook.style.transition = "none";
            rook.style.transform = this.translate(lastMove.castle.from);
            rook.getBoundingClientRect();
            rook.style.transition = "";
            rook.style.transform = this.translate(lastMove.castle.to);
          }
        }
      }
    }

    // Icono de clasificacion
    if (badge && lastMove && CLASSES[badge]) {
      const c = CLASSES[badge];
      const { x, y } = squareXY(lastMove.to, this.flipped);
      this.badgesEl.innerHTML = `<div class="badge-wrap" style="left:${x * 12.5}%;top:${y * 12.5}%">
        <span class="cls-icon pop" style="--c:${c.color}">${c.symbol}</span></div>`;
    } else this.badgesEl.innerHTML = "";

    // Flechas
    this.arrowsEl.innerHTML = arrows.map((a) => this.arrow(a)).join("");
  }

  translate(sq) {
    const { x, y } = squareXY(sq, this.flipped);
    return `translate(${x * 100}%, ${y * 100}%)`;
  }

  pos(sq) {
    return `transform:${this.translate(sq)}`;
  }

  cell(sq, inner) {
    const { x, y } = squareXY(sq, this.flipped);
    return `<div class="cell" style="left:${x * 12.5}%;top:${y * 12.5}%">${inner}</div>`;
  }

  arrow({ from, to, color }) {
    const a = squareXY(from, this.flipped);
    const b = squareXY(to, this.flipped);
    const x1 = a.x + 0.5, y1 = a.y + 0.5, x2 = b.x + 0.5, y2 = b.y + 0.5;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len;
    const head = 0.42, w = 0.16, hw = 0.38;
    const sx = x1 + ux * 0.25, sy = y1 + uy * 0.25; // empieza un poco despues del centro
    const bx = x2 - ux * head, by = y2 - uy * head;
    const nx = -uy, ny = ux;
    const pts = [
      [sx + nx * w / 2, sy + ny * w / 2],
      [bx + nx * w / 2, by + ny * w / 2],
      [bx + nx * hw / 2, by + ny * hw / 2],
      [x2 - ux * 0.06, y2 - uy * 0.06],
      [bx - nx * hw / 2, by - ny * hw / 2],
      [bx - nx * w / 2, by - ny * w / 2],
      [sx - nx * w / 2, sy - ny * w / 2],
    ];
    return `<polygon points="${pts.map((p) => p.map((n) => n.toFixed(3)).join(",")).join(" ")}" fill="${color}" opacity="0.85"/>`;
  }
}
