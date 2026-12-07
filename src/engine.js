// Envoltorio minimo para Stockfish (WASM) corriendo en un Web Worker.
// Todas las evaluaciones que devuelve estan desde el punto de vista de las BLANCAS.

const ENGINE_URL = "/engine/stockfish-19-lite-single.js";

export class Engine {
  constructor() {
    this.worker = new Worker(ENGINE_URL);
    this.listeners = new Set();
    this.worker.onmessage = (e) => {
      const line = typeof e.data === "string" ? e.data : String(e.data);
      for (const fn of this.listeners) fn(line);
    };
    this.queue = Promise.resolve();
    this.ready = this.init();
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  waitFor(predicate) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (predicate(line)) {
          this.listeners.delete(fn);
          resolve(line);
        }
      };
      this.listeners.add(fn);
    });
  }

  async init() {
    const ok = this.waitFor((l) => l === "uciok");
    this.send("uci");
    await ok;
    this.send("setoption name Hash value 32");
    const ready = this.waitFor((l) => l === "readyok");
    this.send("isready");
    await ready;
  }

  /**
   * Analiza una posicion. Devuelve hasta `multipv` lineas ordenadas:
   * [{ move: "e2e4", pv: [...], cp: 34 | null, mate: 3 | null }]
   */
  analyze(fen, { depth = 14, multipv = 2, onUpdate = null } = {}) {
    const job = this.queue.then(() => this._analyze(fen, depth, multipv, onUpdate));
    this.queue = job.catch(() => {});
    return job;
  }

  async _analyze(fen, depth, multipv, onUpdate) {
    await this.ready;
    const whiteToMove = fen.split(" ")[1] === "w";
    const lines = new Map();

    const onInfo = (line) => {
      if (!line.startsWith("info ") || !line.includes(" pv ")) return;
      const tokens = line.split(" ");
      const get = (k) => {
        const i = tokens.indexOf(k);
        return i >= 0 ? tokens[i + 1] : undefined;
      };
      const mpv = Number(get("multipv") || 1);
      const scoreIdx = tokens.indexOf("score");
      if (scoreIdx < 0) return;
      const kind = tokens[scoreIdx + 1];
      let val = Number(tokens[scoreIdx + 2]);
      if (!whiteToMove) val = -val;
      const pv = tokens.slice(tokens.indexOf("pv") + 1);
      lines.set(mpv, {
        move: pv[0],
        pv,
        cp: kind === "cp" ? val : null,
        mate: kind === "mate" ? val : null,
        depth: Number(get("depth")),
      });
      // Aviso de progreso cuando se completa una profundidad (la ultima linea de MultiPV)
      if (onUpdate && mpv >= Math.min(multipv, lines.size)) onUpdate(sorted());
    };
    const sorted = () => [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);

    this.listeners.add(onInfo);
    const done = this.waitFor((l) => l.startsWith("bestmove"));
    this.send(`setoption name MultiPV value ${multipv}`);
    this.send(`position fen ${fen}`);
    this.send(`go depth ${depth}`);
    await done;
    this.listeners.delete(onInfo);

    return sorted();
  }

  stop() {
    this.send("stop");
  }

  destroy() {
    this.worker.terminate();
  }
}
