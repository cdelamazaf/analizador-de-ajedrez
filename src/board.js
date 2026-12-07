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
      <div class="board-hints"></div>
      <div class="board-pieces"></div>
      <svg class="board-arrows" viewBox="0 0 8 8"></svg>
      <div class="board-badges"></div>`;
    this.squares = el.querySelector(".board-squares");
    this.highlights = el.querySelector(".board-highlights");
    this.piecesEl = el.querySelector(".board-pieces");
    this.arrowsEl = el.querySelector(".board-arrows");
    this.badgesEl = el.querySelector(".board-badges");
    this.hintsEl = el.querySelector(".board-hints");
    this.flipped = false;
    this.interactive = null;
    this.selected = null;
    this.drawSquares();
  }

  /**
   * Permite mover piezas arrastrando o con dos clics.
   * @param {{canMove:(sq:string)=>boolean, targets:(sq:string)=>string[], onMove:(from:string,to:string)=>void}|null} opts
   */
  setInteractive(opts) {
    this.interactive = opts;
    if (opts && !this._bound) {
      this._bound = true;
      this.el.addEventListener("pointerdown", (e) => this._down(e));
      this.el.addEventListener("contextmenu", (e) => e.preventDefault());
    }
  }

  squareAt(clientX, clientY) {
    const r = this.el.getBoundingClientRect();
    const x = Math.floor(((clientX - r.left) / r.width) * 8);
    const y = Math.floor(((clientY - r.top) / r.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return this.flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
  }

  _select(sq) {
    this.selected = sq;
    if (!sq) {
      this.hintsEl.innerHTML = "";
      return;
    }
    const occupied = new Set(parseFen(this.last.fen).map((p) => p.sq));
    this.hintsEl.innerHTML =
      this.cell(sq, `<div class="sel"></div>`) +
      this.interactive
        .targets(sq)
        .map((t) => this.cell(t, `<div class="${occupied.has(t) ? "ring" : "dot"}"></div>`))
        .join("");
  }

  _down(e) {
    if (!this.interactive || e.button > 0) return;
    const sq = this.squareAt(e.clientX, e.clientY);
    if (!sq) return;

    // Segundo clic sobre una casilla destino
    if (this.selected && this.selected !== sq && this.interactive.targets(this.selected).includes(sq)) {
      const from = this.selected;
      this._select(null);
      this.interactive.onMove(from, sq);
      return;
    }
    if (!this.interactive.canMove(sq)) {
      this._select(null);
      return;
    }
    e.preventDefault();
    const wasSelected = this.selected === sq;
    this._select(sq);

    const piece = this.piecesEl.querySelector(`[data-sq="${sq}"]`);
    if (!piece) return;
    const rect = this.el.getBoundingClientRect();
    const size = rect.width / 8;
    piece.classList.add("dragging");
    const follow = (ev) => {
      const x = ev.clientX - rect.left - size / 2;
      const y = ev.clientY - rect.top - size / 2;
      piece.style.transform = `translate(${x}px, ${y}px)`;
    };
    follow(e);

    const up = (ev) => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", up);
      piece.classList.remove("dragging");
      piece.style.transform = this.translate(sq);
      const to = this.squareAt(ev.clientX, ev.clientY);
      if (to && to !== sq && this.interactive?.targets(sq).includes(to)) {
        this._select(null);
        this.interactive.onMove(sq, to);
      } else if (to === sq && wasSelected) {
        this._select(null); // clic sobre la pieza ya elegida: deseleccionar
      }
    };
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", up);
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
   * @param {string[]} [o.marks] casillas a destacar (pista)
   * @param {boolean} [o.animate]
   */
  set(o) {
    this.last = o;
    this.selected = null;
    this.hintsEl.innerHTML = "";
    const { fen, lastMove, badge, arrows = [], marks = [], animate } = o;

    // Resaltado de la ultima jugada y casillas marcadas (pista)
    this.highlights.innerHTML =
      (lastMove ? [lastMove.from, lastMove.to].map((s) => this.cell(s, `<div class="hl"></div>`)).join("") : "") +
      marks.map((s) => this.cell(s, `<div class="mark"></div>`)).join("");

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
