import "./style.css";
import { Chess } from "chess.js";
import { Engine } from "./engine.js";
import { Board } from "./board.js";
import {
  CLASSES,
  classifyMove,
  evalBarPct,
  explain,
  formatEval,
  pvToSan,
  summarize,
  loadBook,
  bookFlags,
  estimateRating,
  terminalEval,
  uciToSan,
  whiteWinPct,
} from "./analysis.js";
import { isSoundOn, playIllegal, playMove, setSound } from "./sounds.js";
import { renderShareImage, shareImage } from "./share.js";
import { ic } from "./icons.js";
import { evaluatePosition, findCached, readCache, reviewGame, writeCache } from "./review.js";
import { PHASES, accuracyClass, aggregate, coachLines, gameRecord, gamePhases, phaseStats } from "./coach.js";

const app = document.getElementById("app");
const DEPTHS = { 12: "Rápido", 14: "Normal", 18: "Profundo" };

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function api(path) {
  const r = await fetch(path);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
  return data;
}

function flag(code) {
  if (!code || !/^[A-Z]{2}$/.test(code) || code.startsWith("X")) return "";
  // Las banderas emoji no se ven en Windows, asi que usamos imagenes.
  return `<img class="flag-img" src="https://flagcdn.com/w40/${code.toLowerCase()}.png" alt="${code}" title="${code}" />`;
}

function icon(cls, size = "") {
  const c = CLASSES[cls];
  if (!c) return "";
  return `<span class="cls-icon ${size}" style="--c:${c.color}" title="${c.label}">${c.symbol}</span>`;
}

function formatClock(sec) {
  if (sec == null) return "";
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const ss = r < 10 && s < 20 ? r.toFixed(1).padStart(4, "0") : String(Math.floor(r)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const TIME_CLASS = {
  bullet: { label: "Bala", icon: ic("bullet") },
  blitz: { label: "Blitz", icon: ic("zap") },
  rapid: { label: "Rápidas", icon: ic("timer") },
  daily: { label: "Diarias", icon: ic("sun") },
};

const DRAWS = ["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient", "draw"];

function translateTermination(t) {
  if (!t || t === "Normal") return "";
  return t
    .replace(/^Time forfeit$/, "Por tiempo")
    .replace(/^Abandoned$/, "Partida abandonada")
    .replace(/^Rules infraction$/, "Infracción de reglas")
    .replace(/ won by checkmate/, " ganó por jaque mate")
    .replace(/ won by resignation/, " ganó por abandono")
    .replace(/ won on time/, " ganó por tiempo")
    .replace(/ won - game abandoned/, " ganó (partida abandonada)")
    .replace(/Game drawn by agreement/, "Tablas por acuerdo")
    .replace(/Game drawn by repetition/, "Tablas por repetición")
    .replace(/Game drawn by stalemate/, "Tablas por ahogado")
    .replace(/Game drawn by insufficient material/, "Tablas por material insuficiente")
    .replace(/Game drawn by timeout vs insufficient material/, "Tablas: tiempo contra material insuficiente")
    .replace(/Game drawn by 50-move rule/, "Tablas por la regla de 50 jugadas");
}

/** Usuarios buscados hace poco: [{name, site}] (versiones viejas guardaban solo el nombre). */
function recentUsers() {
  try {
    return JSON.parse(localStorage.getItem("aa:recent") || "[]").map((u) =>
      typeof u === "string" ? { name: u, site: "chesscom" } : u
    );
  } catch {
    return [];
  }
}

function rememberUser(name, site) {
  const same = (u) => u.site === site && u.name.toLowerCase() === name.toLowerCase();
  const list = [{ name, site }, ...recentUsers().filter((u) => !same(u))].slice(0, 6);
  localStorage.setItem("aa:recent", JSON.stringify(list));
}

const CHESSCOM_GAME_RE = /chess\.com\/(?:analysis\/)?(?:game\/)?(live|daily)(?:\/game)?\/(\d+)/i;
const LICHESS_USER_RE = /lichess\.org\/@\/([A-Za-z0-9_-]{2,30})/i;
const LICHESS_GAME_RE = /lichess\.org\/([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:[/?#]|$)/;

const SITES = {
  chesscom: { name: "Chess.com", prefix: "u", api: (u) => `/api/player?user=${encodeURIComponent(u)}` },
  lichess: { name: "Lichess", prefix: "l", api: (u) => `/api/lichess?user=${encodeURIComponent(u)}` },
};

function handleSourceInput(text, site = "chesscom") {
  const t = text.trim();
  if (!t) return;
  const m = t.match(CHESSCOM_GAME_RE);
  if (m) {
    location.hash = `#/g/${m[1].toLowerCase()}/${m[2]}`;
    return;
  }
  const lu = t.match(LICHESS_USER_RE);
  if (lu) {
    location.hash = `#/l/${encodeURIComponent(lu[1])}`;
    return;
  }
  const lg = t.match(LICHESS_GAME_RE);
  if (lg) {
    location.hash = `#/lg/${lg[1]}`;
    return;
  }
  if (/^[A-Za-z0-9_-]{2,30}$/.test(t)) {
    location.hash = `#/${SITES[site].prefix}/${encodeURIComponent(t)}`;
    return;
  }
  sessionStorage.setItem("aa:pgn", t);
  if (location.hash === "#/pgn") route();
  else location.hash = "#/pgn";
}

// ---------------------------------------------------------------------------
// Datos de Chess.com
// ---------------------------------------------------------------------------
const playerCache = new Map();
async function loadPlayer(user, site = "chesscom") {
  const key = `${site}:${user.toLowerCase()}`;
  if (!playerCache.has(key)) {
    const p = api(SITES[site].api(user.toLowerCase()));
    playerCache.set(key, p);
    p.catch(() => playerCache.delete(key));
  }
  return playerCache.get(key);
}

// ---------------------------------------------------------------------------
// Construccion de una partida normalizada
// ---------------------------------------------------------------------------
function openingName(h) {
  if (h.Opening) return h.Opening;
  const m = (h.ECOUrl || "").match(/openings\/(.+)$/);
  if (!m) return h.ECO || "";
  return decodeURIComponent(m[1]).replace(/-/g, " ").replace(/\.{3}/g, "…");
}

function parseClock(comment) {
  const m = comment?.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const clean = (v) => (v && v !== "?" ? String(v) : "");

function buildGame(chess, { key, url, headers }) {
  const history = chess.history({ verbose: true });
  const comments = new Map(chess.getComments().map((c) => [c.fen, c.comment]));
  const fens = [history.length ? history[0].before : chess.fen(), ...history.map((m) => m.after)];
  const clocks = history.map((m) => parseClock(comments.get(m.after)));
  const tc = String(headers.TimeControl || "");
  const initialClock = /^\d+(\+\d+)?$/.test(tc) ? Number(tc.split("+")[0]) : null;
  return {
    key,
    url,
    headers,
    history,
    fens,
    clocks,
    initialClock,
    white: { name: clean(headers.White) || "Blancas", rating: clean(headers.WhiteElo) },
    black: { name: clean(headers.Black) || "Negras", rating: clean(headers.BlackElo) },
    result: headers.Result || "*",
    opening: openingName(headers),
    termination: translateTermination(headers.Termination),
  };
}

function gameFromPgn(pgn, meta = {}) {
  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
  } catch {
    throw new Error("No pude leer ese PGN. Revisa que esté completo.");
  }
  if (!chess.history().length) throw new Error("El PGN no tiene jugadas.");
  const headers = chess.getHeaders();
  return buildGame(chess, { key: meta.key || `pgn:${hash(pgn)}`, url: meta.url || headers.Link || "", headers });
}

function gameFromMoves(data) {
  const h = data.headers || {};
  const chess = new Chess();
  for (const uci of data.moves) {
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      break;
    }
  }
  const headers = {};
  for (const [k, v] of Object.entries(h)) headers[k] = String(v);
  return buildGame(chess, { key: `cc:${data.id}`, url: data.url, headers });
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
let routeToken = 0;
const HOME_TITLE = document.title;
let cleanup = null;

function route() {
  routeToken++;
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
  window.scrollTo(0, 0);
  const parts = location.hash
    .replace(/^#\/?/, "")
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
  const site = parts[0] === "l" ? "lichess" : "chesscom";
  document.title =
    (parts[0] === "u" || parts[0] === "l") && parts[1]
      ? `${parts[2] ? "Revisión de partida" : "Partidas y estadísticas"} de ${parts[1]} · Analizador de Ajedrez`
      : parts[0] === "g" || parts[0] === "lg" || parts[0] === "pgn"
        ? "Revisión de partida · Analizador de Ajedrez"
        : HOME_TITLE;
  if ((parts[0] === "u" || parts[0] === "l") && parts[1] && parts[2]) return showGameFromPlayer(parts[1], parts[2], site, Number(parts[3]) || 0);
  if ((parts[0] === "u" || parts[0] === "l") && parts[1]) return showPlayer(parts[1], site);
  if (parts[0] === "g" && parts[1] && parts[2]) return showGameFromLink(parts[1], parts[2]);
  if (parts[0] === "lg" && parts[1]) return showLichessGame(parts[1]);
  if (parts[0] === "pgn") return showPgn();
  return showHome();
}

window.addEventListener("hashchange", route);

document.getElementById("topSearch").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = e.target.user;
  handleSourceInput(input.value);
  input.value = "";
  input.blur();
});

function toast(text) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add("out"), 2200);
  setTimeout(() => t.remove(), 2600);
}

function showLoading(text) {
  app.innerHTML = `<div class="center-state"><div class="spinner"></div><p>${esc(text)}</p></div>`;
}

function showError(msg) {
  app.innerHTML = `<div class="center-state error">
    <div class="err-icon">!</div>
    <p>${esc(msg)}</p>
    <a class="btn btn-primary" href="#/">Volver al inicio</a></div>`;
}

// ---------------------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------------------
function showHome() {
  const recent = recentUsers();
  app.innerHTML = `
  <section class="hero">
    <div class="hero-board-wrap"><div id="heroBoard"></div></div>
    <div class="hero-text">
      <h1>Analiza tus partidas<br/>como un <span class="accent">gran maestro</span></h1>
      <p class="lead">Escribe tu usuario de Chess.com o Lichess, elige una partida y descubre tus jugadas brillantes,
      tus errores y la mejor jugada en cada posición. Todo gratis y en tu navegador.</p>
      <div class="tabs" role="tablist">
        <button class="tab active" data-tab="user">Usuario</button>
        <button class="tab" data-tab="pgn">Enlace o PGN</button>
      </div>
      <form id="userForm" class="user-form" autocomplete="off">
        <div class="site-switch" role="radiogroup" aria-label="Sitio">
          <label><input type="radio" name="site" value="chesscom" checked /><span>Chess.com</span></label>
          <label><input type="radio" name="site" value="lichess" /><span>Lichess</span></label>
        </div>
        <div class="search-big">
          <input name="user" placeholder="Tu usuario de Chess.com" required autofocus />
          <button class="btn btn-primary btn-lg">Buscar partidas</button>
        </div>
      </form>
      <form id="pgnForm" class="pgn-form" hidden>
        <textarea name="pgn" rows="5" placeholder="Pega el enlace de una partida de Chess.com o Lichess, o un PGN completo"></textarea>
        <button class="btn btn-primary btn-lg">Analizar partida</button>
      </form>
      ${
        recent.length
          ? `<div class="recent"><span>Recientes:</span>${recent
              .map(
                (u) =>
                  `<a class="chip" href="#/${SITES[u.site]?.prefix || "u"}/${encodeURIComponent(u.name)}">${esc(u.name)}${
                    u.site === "lichess" ? ` <small class="muted">Lichess</small>` : ""
                  }</a>`
              )
              .join("")}</div>`
          : ""
      }
    </div>
  </section>
  <section class="features">
    ${feature("Barra de evaluación", "Ve en cada jugada quién va ganando y por cuánto, igual que en una transmisión.", `<div class="mini-bar"><div></div></div>`)}
    ${feature("Jugadas clasificadas", "Brillante, genial, libro, mejor, imprecisión, error, error grave… en cada movimiento.", `${icon("brilliant")}${icon("great")}${icon("blunder")}`)}
    ${feature("Mejor jugada", "Un botón te muestra la mejor jugada en cualquier posición, tuya o de tu rival.", `<span class="bulb">${ic("bulb")}</span>`)}
    ${feature("Precisión", "Tu precisión y la de tu rival, con el gráfico de evaluación de toda la partida.", `<span class="big-acc">87.4</span>`)}
  </section>
  <section class="faq" aria-labelledby="faqTitle">
    <h2 id="faqTitle">Preguntas frecuentes</h2>
    ${[
      ["¿Es gratis? ¿Tiene límite de partidas?", "Es gratis y sin límite. La revisión de Chess.com permite una partida al día en el plan gratuito; aquí puedes revisar todas las que quieras, porque el motor Stockfish corre en tu propio navegador."],
      ["¿Necesito crear una cuenta?", "No. Escribe tu usuario de Chess.com o de Lichess y verás tus partidas públicas de los últimos meses. También puedes pegar el enlace de una partida o un PGN."],
      ["¿Cómo se clasifican las jugadas?", "Cada jugada se compara con la mejor según Stockfish y se mide cuánto cambian tus probabilidades de ganar: brillante, genial, mejor, excelente, buena, libro, imprecisión, error, omisión y error grave, como en Chess.com."],
      ["¿Qué estadísticas muestra?", "Tus resultados con blancas y negras, cómo ganas y cómo pierdes (jaque mate, abandono, tiempo), tus rachas, cuánto duran tus partidas, tus aperturas, tu precisión por fase y tus jugadas brillantes."],
      ["¿Funciona en el celular?", "Sí. Además puedes instalarla como app: en Android toca «Instalar app» o el menú del navegador, y en iPhone usa Compartir → «Agregar a inicio»."],
    ]
      .map(([q, a]) => `<details class="faq-item"><summary>${q}</summary><p>${a}</p></details>`)
      .join("")}
  </section>`;

  const hb = new Board(document.getElementById("heroBoard"));
  hb.set({
    fen: "r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4",
    lastMove: { from: "h5", to: "f7" },
    badge: "brilliant",
    arrows: [],
  });

  const tabs = app.querySelectorAll(".tab");
  tabs.forEach((t) =>
    t.addEventListener("click", () => {
      tabs.forEach((x) => x.classList.toggle("active", x === t));
      app.querySelector("#userForm").hidden = t.dataset.tab !== "user";
      app.querySelector("#pgnForm").hidden = t.dataset.tab !== "pgn";
    })
  );
  const userForm = app.querySelector("#userForm");
  userForm.addEventListener("change", (e) => {
    if (e.target.name === "site") userForm.user.placeholder = `Tu usuario de ${SITES[e.target.value].name}`;
  });
  userForm.addEventListener("submit", (e) => {
    e.preventDefault();
    handleSourceInput(userForm.user.value, userForm.site.value);
  });
  app.querySelector("#pgnForm").addEventListener("submit", (e) => {
    e.preventDefault();
    handleSourceInput(e.target.pgn.value);
  });
}

function feature(title, text, visual) {
  return `<article class="feature"><div class="feature-visual">${visual}</div><h3>${title}</h3><p>${text}</p></article>`;
}

// ---------------------------------------------------------------------------
// Perfil + lista de partidas
// ---------------------------------------------------------------------------
async function showPlayer(user, site = "chesscom") {
  const token = routeToken;
  const siteName = SITES[site].name;
  showLoading(`Buscando a ${user} en ${siteName}…`);
  let data;
  try {
    data = await loadPlayer(user, site);
  } catch (e) {
    if (token === routeToken) showError(e.message);
    return;
  }
  if (token !== routeToken) return;
  rememberUser(data.profile.username, site);

  const { profile, ratings, games } = data;
  const me = profile.username.toLowerCase();
  const ratingChip = (key, label) =>
    ratings[key]
      ? `<div class="rating-chip"><span class="tc-icon">${TIME_CLASS[key].icon}</span><div><small>${label}</small><b>${ratings[key].rating}</b></div></div>`
      : "";

  app.innerHTML = `
  <section class="player-page">
    <div class="card profile">
      ${
        profile.avatar
          ? `<img class="avatar-lg" src="${esc(profile.avatar)}" alt="" />`
          : `<div class="avatar-lg placeholder">${esc(profile.username[0].toUpperCase())}</div>`
      }
      <div class="profile-info">
        <h2>${profile.title ? `<span class="title-badge">${esc(profile.title)}</span>` : ""}${esc(profile.username)} <span class="flag">${flag(profile.country)}</span></h2>
        ${profile.name ? `<p class="muted">${esc(profile.name)}</p>` : ""}
        <a class="muted small" href="${esc(profile.url)}" target="_blank" rel="noopener">Ver perfil en ${siteName} ${ic("external", "ic-sm")}</a>
      </div>
      <div class="ratings">
        ${ratingChip("rapid", "Rápidas")}${ratingChip("blitz", "Blitz")}${ratingChip("bullet", "Bala")}${ratingChip("daily", "Diarias")}
      </div>
    </div>
    <div class="card games">
      <div class="games-head">
        <div class="view-tabs">
          <button class="vtab active" data-v="list">Partidas</button>
          <button class="vtab" data-v="stats">${ic("chart")} Estadísticas</button>
        </div>
        <div class="filters">
          <button class="filter active" data-f="all">Todas</button>
          ${["rapid", "blitz", "bullet", "daily"]
            .map((k) => {
              const n = games.filter((g) => g.timeClass === k).length;
              return `<button class="filter" data-f="${k}">${TIME_CLASS[k].icon} ${TIME_CLASS[k].label} <span class="filter-n">${n}</span></button>`;
            })
            .join("")}
        </div>
      </div>
      <div class="game-list" id="gameList"></div>
      <div class="stats" id="statsView" hidden></div>
    </div>
  </section>`;

  const listEl = app.querySelector("#gameList");
  const renderList = (filter) => {
    const list = games.filter((g) => filter === "all" || g.timeClass === filter);
    if (!list.length) {
      listEl.innerHTML = `<p class="empty">${
        filter === "all"
          ? "No hay partidas recientes."
          : `No hay partidas de ${TIME_CLASS[filter].label.toLowerCase()} en los últimos 6 meses.`
      }</p>`;
      return;
    }
    listEl.innerHTML = list
      .map((g) => {
        const mine = g.white.username.toLowerCase() === me ? g.white : g.black;
        const res = mine.result === "win" ? "win" : DRAWS.includes(mine.result) ? "draw" : "loss";
        const resLabel = { win: "+", draw: "=", loss: "−" }[res];
        const date = new Date(g.endTime * 1000).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });
        const tc = TIME_CLASS[g.timeClass] || { icon: "", label: g.timeClass };
        const p = (s, color) =>
          `<div class="gl-player"><span class="sq-color ${color}"></span><span class="${s.username.toLowerCase() === me ? "me" : ""}">${esc(s.username)}</span> <span class="muted">(${s.rating ?? "?"})</span></div>`;
        return `<a class="game-row" href="#/${SITES[site].prefix}/${encodeURIComponent(profile.username)}/${g.id}">
          <span class="gl-tc" title="${tc.label}">${tc.icon}</span>
          <div class="gl-players">${p(g.white, "w")}${p(g.black, "b")}</div>
          <span class="gl-result ${res}">${resLabel}</span>
          <span class="gl-date muted">${date}</span>
          <span class="btn btn-small btn-primary">Analizar</span>
        </a>`;
      })
      .join("");
  };
  let filter = "all";
  let viewMode = "list";
  const statsEl = app.querySelector("#statsView");
  const stats = createStats({ site, me, games, el: statsEl, token, profile });
  const render = () => {
    listEl.hidden = viewMode !== "list";
    statsEl.hidden = viewMode !== "stats";
    if (viewMode === "list") renderList(filter);
    else stats.render(filter);
  };
  render();
  app.querySelectorAll(".filter").forEach((b) =>
    b.addEventListener("click", () => {
      app.querySelectorAll(".filter").forEach((x) => x.classList.toggle("active", x === b));
      filter = b.dataset.f;
      render();
    })
  );
  app.querySelectorAll(".vtab").forEach((b) =>
    b.addEventListener("click", () => {
      app.querySelectorAll(".vtab").forEach((x) => x.classList.toggle("active", x === b));
      viewMode = b.dataset.v;
      render();
    })
  );
  cleanup = () => stats.destroy();
}

// ---------------------------------------------------------------------------
// Estadisticas de varias partidas
// ---------------------------------------------------------------------------
const STATS_DEPTH = 12;
const BATCH_SIZE = 10;

function familyName(name) {
  const m = name.match(/^(.*?\b(?:Opening|Defense|Defence|Game|Gambit|Attack|System|Variation))\b/);
  return (m ? m[1] : name.split(" ").slice(0, 3).join(" ")).trim();
}

function pgnOpening(pgn) {
  const h = {};
  for (const m of pgn.matchAll(/^\[(\w+) "([^"]*)"\]/gm)) h[m[1]] = m[2];
  const name = openingName(h);
  return name && !/^(undefined|\?)$/i.test(name) ? familyName(name) : "";
}

// Motivo con el que termina una partida (codigos de resultado de Chess.com).
const REASONS = {
  checkmated: "Jaque mate",
  resigned: "Abandono",
  timeout: "Tiempo",
  abandoned: "Desconexión",
  agreed: "Acuerdo",
  repetition: "Repetición",
  stalemate: "Ahogado",
  insufficient: "Material insuficiente",
  "50move": "Regla de 50 jugadas",
  timevsinsufficient: "Tiempo sin material para ganar",
  draw: "Tablas",
};
const reasonLabel = (r) => REASONS[r] || "Otro motivo";

/** Numero de jugadas completas de una partida, leyendo el PGN sin reproducirlo. */
function pgnMoveCount(pgn) {
  const body = String(pgn || "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\([^)]*\)/g, "");
  let max = 0;
  for (const m of body.matchAll(/(\d+)\.(?!\.)/g)) max = Math.max(max, Number(m[1]));
  return max;
}

const LENGTHS = [
  { key: "short", label: "Cortas", hint: "hasta 25 jugadas", test: (n) => n <= 25 },
  { key: "mid", label: "Medias", hint: "26 a 40 jugadas", test: (n) => n > 25 && n <= 40 },
  { key: "long", label: "Largas", hint: "más de 40 jugadas", test: (n) => n > 40 },
];

function createStats({ site, me, games, el, token, profile }) {
  const prefix = site === "lichess" ? "li" : "cc";
  const records = new Map(); // id -> record | null (sin analizar)
  let eng = null;
  let batch = null; // { ids, idx, pct, cancelled }
  let lastFilter = "all";

  const myColor = (g) => (g.white.username.toLowerCase() === me ? "w" : "b");
  const mySide = (g) => (myColor(g) === "w" ? g.white : g.black);
  const resultOf = (g) => {
    const r = mySide(g).result;
    return r === "win" ? "win" : DRAWS.includes(r) ? "draw" : "loss";
  };

  function hasCache(g) {
    const key = `${prefix}:${g.id}`;
    return [18, 14, 12].some((d) => localStorage.getItem(`aa:v1:${key}:${d}`));
  }

  async function recordFor(g) {
    if (records.has(g.id)) return records.get(g.id);
    let rec = null;
    if (hasCache(g)) {
      try {
        const game = gameFromPgn(g.pgn, { key: `${prefix}:${g.id}`, url: g.url });
        if (findCached(game.key, game.history.length)) {
          const rv = await reviewGame(game, null, STATS_DEPTH);
          rec = { ...gameRecord(game, rv.results, rv.evals, gamePhases(game, rv.book), myColor(g)), id: g.id, endTime: g.endTime };
        }
      } catch {
        rec = null;
      }
    }
    records.set(g.id, rec);
    return rec;
  }

  function chart(points, { min, max, fmt, cls }) {
    if (points.length < 2) return `<p class="muted small">Hacen falta al menos 2 partidas para el gráfico.</p>`;
    const W = 600, H = 140, P = 8;
    const lo = min ?? Math.min(...points.map((p) => p.y));
    const hi = max ?? Math.max(...points.map((p) => p.y));
    const span = hi - lo || 1;
    const x = (i) => P + (i / (points.length - 1)) * (W - 2 * P);
    const y = (v) => H - P - ((v - lo) / span) * (H - 2 * P);
    const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
    const dots = points
      .map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="4" class="${cls}"><title>${esc(p.label)}: ${fmt(p.y)}</title></circle>`)
      .join("");
    return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <path d="${path}" class="${cls}-line" fill="none" vector-effect="non-scaling-stroke"/>${dots}</svg>
        <span class="chart-hi">${fmt(hi)}</span><span class="chart-lo">${fmt(lo)}</span></div>`;
  }

  async function render(filter = lastFilter) {
    lastFilter = filter;
    const list = games.filter((g) => filter === "all" || g.timeClass === filter);
    if (!list.length) {
      el.innerHTML = `<p class="empty">No hay partidas para calcular estadísticas.</p>`;
      return;
    }
    const recs = [];
    for (const g of list) {
      const r = await recordFor(g);
      if (token !== routeToken) return;
      if (r) recs.push(r);
    }
    if (lastFilter !== filter) return;

    // Resultados
    const count = { win: 0, draw: 0, loss: 0 };
    const byColor = { w: { win: 0, draw: 0, loss: 0 }, b: { win: 0, draw: 0, loss: 0 } };
    for (const g of list) {
      count[resultOf(g)]++;
      byColor[myColor(g)][resultOf(g)]++;
    }
    const pct = (x, t) => (t ? Math.round((x / t) * 100) : 0);
    const wdl = (c) => {
      const t = c.win + c.draw + c.loss;
      return `<div class="wdl-bar"><span class="win" style="flex:${c.win}"></span><span class="draw" style="flex:${c.draw}"></span><span class="loss" style="flex:${c.loss}"></span></div>
        <div class="wdl-nums"><span class="win">${c.win} ganadas</span><span class="draw">${c.draw} tablas</span><span class="loss">${c.loss} perdidas</span><span class="muted">${pct(c.win + c.draw / 2, t)}% de puntos</span></div>`;
    };

    // Rating en el tiempo (ritmo con mas partidas si se ven todas)
    let tcForChart = filter;
    if (filter === "all") {
      const byTc = {};
      list.forEach((g) => (byTc[g.timeClass] = (byTc[g.timeClass] || 0) + 1));
      tcForChart = Object.entries(byTc).sort((a, b) => b[1] - a[1])[0][0];
    }
    const ratingPts = list
      .filter((g) => g.timeClass === tcForChart && mySide(g).rating)
      .sort((a, b) => a.endTime - b.endTime)
      .map((g) => ({ y: Number(mySide(g).rating), label: new Date(g.endTime * 1000).toLocaleDateString("es") }));

    const fmtDate = (t) => new Date(t * 1000).toLocaleDateString("es", { day: "numeric", month: "short" });
    const opp = (g) => (myColor(g) === "w" ? g.black : g.white);
    const gameHref = (g, ply) =>
      `#/${SITES[site].prefix}/${encodeURIComponent(profile.username)}/${g.id}${ply ? "/" + ply : ""}`;

    // Como ganas y como pierdes
    const reasons = { win: new Map(), loss: new Map(), draw: new Map() };
    for (const g of list) {
      const res = resultOf(g);
      const code = res === "win" ? opp(g).result : mySide(g).result;
      const label = reasonLabel(code);
      reasons[res].set(label, (reasons[res].get(label) || 0) + 1);
    }
    const reasonBars = (kind) => {
      const total = count[kind];
      if (!total) return `<p class="muted small">${kind === "win" ? "Sin victorias" : "Sin derrotas"} en esta lista.</p>`;
      return [...reasons[kind].entries()]
        .sort((a, b) => b[1] - a[1])
        .map(
          ([label, n]) => `<div class="rbar"><span class="rbar-label">${label}</span>
            <div class="pbar-track"><div class="${kind}" style="width:${pct(n, total)}%"></div></div>
            <b>${pct(n, total)}%</b><span class="muted small rbar-n">${n}</span></div>`,
        )
        .join("");
    };
    let reasonNote = "";
    if (count.loss >= 3) {
      const [topLabel, topN] = [...reasons.loss.entries()].sort((a, b) => b[1] - a[1])[0];
      const timeN = reasons.loss.get(REASONS.timeout) || 0;
      const timeP = pct(timeN, count.loss);
      if (topLabel === REASONS.timeout)
        reasonNote = `El ${timeP}% de tus derrotas son por tiempo: es tu forma más común de perder.`;
      else {
        reasonNote = `Tu forma más común de perder es por ${topLabel.toLowerCase()} (${pct(topN, count.loss)}% de las derrotas).`;
        if (timeP >= 20) reasonNote += ` Además, el ${timeP}% son por tiempo.`;
      }
      if (timeP >= 25)
        reasonNote += ` Intenta jugar más rápido la apertura y no gastar mucho reloj en posiciones simples${
          filter === "bullet" || filter === "blitz" ? "" : ", o prueba ritmos con incremento"
        }.`;
      const winTime = pct(reasons.win.get(REASONS.timeout) || 0, count.win);
      if (count.win >= 3 && winTime >= 20) reasonNote += ` A tu favor: ganas por tiempo el ${winTime}% de tus victorias.`;
    }
    const drawText = [...reasons.draw.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l.toLowerCase()} (${n})`).join(", ");

    // Rachas
    const chrono = [...list].sort((a, b) => a.endTime - b.endTime);
    const best = { win: { n: 0 }, loss: { n: 0 } };
    let run = { res: null, n: 0, from: null };
    for (const g of chrono) {
      const res = resultOf(g);
      if (res === run.res) run.n++;
      else run = { res, n: 1, from: g };
      if (res !== "draw" && run.n > best[res].n) best[res] = { n: run.n, from: run.from, to: g };
    }
    const cur = run;
    const RUN_WORD = { win: ["victoria", "victorias"], loss: ["derrota", "derrotas"], draw: ["tablas", "tablas"] };
    const runWord = (res, n) => `${n} ${RUN_WORD[res][n === 1 ? 0 : 1]}`;
    const runDates = (b) => (b.n ? (b.n === 1 ? fmtDate(b.to.endTime) : `${fmtDate(b.from.endTime)} – ${fmtDate(b.to.endTime)}`) : "");
    const strip = chrono
      .slice(-30)
      .map((g) => {
        const res = resultOf(g);
        return `<a class="rs ${res}" href="${gameHref(g)}" title="${esc(`${{ win: "Victoria", draw: "Tablas", loss: "Derrota" }[res]} vs ${opp(g).username} · ${fmtDate(g.endTime)}`)}"></a>`;
      })
      .join("");

    // Duracion
    const lens = LENGTHS.map((b) => ({ ...b, win: 0, draw: 0, loss: 0, n: 0 }));
    const avg = { all: [0, 0], win: [0, 0], loss: [0, 0] };
    for (const g of list) {
      const m = pgnMoveCount(g.pgn);
      if (!m) continue;
      const res = resultOf(g);
      const b = lens.find((x) => x.test(m));
      b[res]++;
      b.n++;
      avg.all[0] += m;
      avg.all[1]++;
      if (res !== "draw") {
        avg[res][0] += m;
        avg[res][1]++;
      }
    }
    const avgOf = (k) => (avg[k][1] ? Math.round(avg[k][0] / avg[k][1]) : "—");
    const lenRows = lens
      .map((b) => {
        const score = pct(b.win + b.draw / 2, b.n);
        return `<div class="len-row"><div><b>${b.label}</b><div class="muted small">${b.hint}</div></div>
          <span class="muted small len-n">${b.n} ${b.n === 1 ? "partida" : "partidas"}</span>
          ${b.n ? `<div class="wdl-bar"><span class="win" style="flex:${b.win}"></span><span class="draw" style="flex:${b.draw}"></span><span class="loss" style="flex:${b.loss}"></span></div>` : `<div class="wdl-bar empty"></div>`}
          <b class="op-score ${b.n ? (score >= 55 ? "good" : score <= 45 ? "bad" : "") : ""}">${b.n ? score + "%" : "—"}</b></div>`;
      })
      .join("");
    const lenBest = lens.filter((b) => b.n >= 3).sort((a, b) => pct(b.win + b.draw / 2, b.n) - pct(a.win + a.draw / 2, a.n));
    const lenNote =
      lenBest.length >= 2
        ? `Rindes mejor en las partidas ${lenBest[0].label.toLowerCase()} y peor en las ${lenBest[lenBest.length - 1].label.toLowerCase()}.`
        : "";

    // Aperturas
    const ops = new Map();
    for (const g of list) {
      const name = pgnOpening(g.pgn || "");
      if (!name) continue;
      const k = myColor(g) + "|" + name;
      const o = ops.get(k) || { name, color: myColor(g), win: 0, draw: 0, loss: 0, n: 0 };
      o[resultOf(g)]++;
      o.n++;
      ops.set(k, o);
    }
    const opRows = [...ops.values()]
      .sort((a, b) => b.n - a.n)
      .slice(0, 10)
      .map((o) => {
        const score = pct(o.win + o.draw / 2, o.n);
        return `<div class="op-row"><span class="sq-color ${o.color}" title="Con ${o.color === "w" ? "blancas" : "negras"}"></span>
          <span class="op-name">${esc(o.name)}</span><span class="op-n muted">${o.n}</span>
          <span class="op-wdl"><span class="win">${o.win}</span>/<span class="draw">${o.draw}</span>/<span class="loss">${o.loss}</span></span>
          <span class="op-score ${score >= 55 ? "good" : score <= 45 ? "bad" : ""}">${score}%</span></div>`;
      })
      .join("");

    // Analisis con el motor
    const agg = aggregate(recs);
    const pending = list.filter((g) => !records.get(g.id) && g.pgn);
    const accPts = recs
      .filter((r) => r.accuracy != null)
      .sort((a, b) => a.endTime - b.endTime)
      .map((r) => ({ y: r.accuracy, label: new Date(r.endTime * 1000).toLocaleDateString("es") }));
    const brill = recs
      .flatMap((r) => r.brilliants.map((b) => ({ ...b, g: list.find((g) => g.id === r.id) })))
      .filter((b) => b.g)
      .sort((a, b) => b.g.endTime - a.g.endTime);
    const brillGames = new Set(brill.map((b) => b.g.id)).size;
    const brillHtml = recs.length
      ? `<div class="acc-summary">
          <div><div class="acc-elo big brill-n">${icon("brilliant")} ${brill.length}</div><span class="muted small">Brillantes en ${recs.length} ${recs.length === 1 ? "partida analizada" : "partidas analizadas"}</span></div>
          <div><div class="acc-elo big">${brillGames}</div><span class="muted small">Partidas con al menos una</span></div>
          <div><div class="acc-elo big">${brill.length ? "1 cada " + Math.max(1, Math.round(recs.length / brill.length)) : "—"}</div><span class="muted small">Frecuencia (partidas)</span></div>
        </div>
        ${
          brill.length
            ? `<div class="brill-list">${brill
                .slice(0, 12)
                .map(
                  (b) => `<a class="brill-item" href="${gameHref(b.g, b.ply)}">${icon("brilliant")}
                    <b>${Math.ceil(b.ply / 2)}${b.ply % 2 ? "." : "..."} ${esc(b.san)}</b>
                    <span class="muted">vs ${esc(opp(b.g).username)} · ${fmtDate(b.g.endTime)}</span>${ic("chevronRight", "ic-sm")}</a>`,
                )
                .join("")}</div>`
            : `<p class="muted small">Todavía no aparece ninguna brillante. Son raras: un sacrificio de pieza que el motor confirma como la mejor jugada.</p>`
        }`
      : `<p class="muted small">Las jugadas brillantes las encuentra el motor. Analiza partidas en la sección de precisión para contarlas.</p>`;
    const phaseBars = Object.keys(PHASES)
      .filter((p) => agg.phaseAcc[p] != null)
      .map((p) => {
        const a = agg.phaseAcc[p];
        const c = CLASSES[accuracyClass(a)].color;
        return `<div class="pbar"><span class="pbar-label">${PHASES[p].label}</span><div class="pbar-track"><div style="width:${a}%;background:${c}"></div></div><b>${a.toFixed(0)}%</b></div>`;
      })
      .join("");
    const batchHtml = batch
      ? `<div class="batch"><div class="progress"><div class="progress-bar"><div style="width:${batch.pct}%"></div></div>
          <span>Analizando partida ${Math.min(batch.idx + 1, batch.ids.length)} de ${batch.ids.length}…</span></div>
          <button class="btn btn-ghost btn-small" id="batchStop">Detener</button></div>`
      : pending.length
        ? `<button class="btn btn-primary" id="batchGo">${ic("search")} Analizar ${Math.min(BATCH_SIZE, pending.length)} partidas más</button>
           <span class="muted small">Quedan ${pending.length} sin analizar. Se analizan en tu navegador (unos segundos por partida).</span>`
        : `<span class="muted small">Todas las partidas de esta lista están analizadas.</span>`;

    el.innerHTML = `
      <div class="stats-grid">
        <section class="st-card">
          <h4>Resultados · ${list.length} partidas</h4>
          ${wdl(count)}
          <div class="st-sub"><span class="sq-color w"></span> Con blancas</div>${wdl(byColor.w)}
          <div class="st-sub"><span class="sq-color b"></span> Con negras</div>${wdl(byColor.b)}
        </section>
        <section class="st-card">
          <h4>Rating en ${TIME_CLASS[tcForChart]?.label.toLowerCase() || tcForChart}</h4>
          ${chart(ratingPts, { fmt: (v) => Math.round(v), cls: "c-rating" })}
        </section>
        <section class="st-card wide">
          <h4>Cómo ganas y cómo pierdes</h4>
          ${reasonNote ? `<p class="st-note">${esc(reasonNote)}</p>` : ""}
          <div class="reason-cols">
            <div><div class="st-sub"><span class="rdot win"></span> Victorias · ${count.win}</div>${reasonBars("win")}</div>
            <div><div class="st-sub"><span class="rdot loss"></span> Derrotas · ${count.loss}</div>${reasonBars("loss")}</div>
          </div>
          ${drawText ? `<p class="muted small">Tablas: ${esc(drawText)}.</p>` : ""}
        </section>
        <section class="st-card">
          <h4>Rachas</h4>
          <div class="streaks">
            <div><span class="muted small">Racha actual</span><b class="${cur.res}">${runWord(cur.res, cur.n)}</b></div>
            <div><span class="muted small">Mejor racha</span><b class="win">${best.win.n ? runWord("win", best.win.n) : "—"}</b><span class="muted small">${runDates(best.win)}</span></div>
            <div><span class="muted small">Peor racha</span><b class="loss">${best.loss.n ? runWord("loss", best.loss.n) : "—"}</b><span class="muted small">${runDates(best.loss)}</span></div>
          </div>
          <div class="st-sub">Últimas ${Math.min(30, chrono.length)} partidas · la más reciente a la derecha</div>
          <div class="res-strip">${strip}</div>
        </section>
        <section class="st-card">
          <h4>Duración de tus partidas</h4>
          <div class="len-avg">
            <div><b>${avgOf("all")}</b><span class="muted small">jugadas de media</span></div>
            <div><b class="win">${avgOf("win")}</b><span class="muted small">cuando ganas</span></div>
            <div><b class="loss">${avgOf("loss")}</b><span class="muted small">cuando pierdes</span></div>
          </div>
          <div class="len-rows">${lenRows}</div>
          ${lenNote ? `<p class="muted small">${lenNote}</p>` : ""}
        </section>
        <section class="st-card wide">
          <h4>Aperturas más jugadas</h4>
          ${opRows ? `<div class="op-table"><div class="op-row op-head muted small"><span></span><span>Apertura</span><span>Partidas</span><span>G/T/P</span><span>Puntos</span></div>${opRows}</div>` : `<p class="muted small">Sin datos de aperturas.</p>`}
        </section>
        <section class="st-card wide">
          <h4>Precisión y errores típicos <span class="muted small">· ${recs.length} de ${list.length} partidas analizadas</span></h4>
          <div class="batch-row">${batchHtml}</div>
          ${
            recs.length
              ? `<div class="acc-summary">
                  <div><div class="acc-box w">${agg.accuracy?.toFixed(1) ?? "—"}</div><span class="muted small">Precisión media</span></div>
                  <div><div class="acc-elo big">${agg.rating ? "≈ " + agg.rating : "—"}</div><span class="muted small">Rating estimado</span></div>
                  <div><div class="acc-elo big">${(agg.counts.blunder / recs.length).toFixed(1)}</div><span class="muted small">Errores graves por partida</span></div>
                </div>
                ${chart(accPts, { min: 0, max: 100, fmt: (v) => v.toFixed(0) + "%", cls: "c-acc" })}
                ${phaseBars ? `<div class="pbars"><div class="muted small">Precisión por fase</div>${phaseBars}</div>` : ""}
                <ul class="tips">${agg.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`
              : `<p class="muted small">Analiza algunas partidas para ver tu precisión a lo largo del tiempo, en qué fase fallas más y tus errores típicos.</p>`
          }
        </section>
        <section class="st-card wide">
          <h4>Jugadas brillantes</h4>
          ${brillHtml}
        </section>
      </div>`;
    el.querySelector("#batchGo")?.addEventListener("click", () => startBatch(pending.slice(0, BATCH_SIZE)));
    el.querySelector("#batchStop")?.addEventListener("click", () => {
      if (batch) batch.cancelled = true;
      eng?.stop();
    });
  }

  async function startBatch(list) {
    if (batch) return;
    eng ||= new Engine();
    batch = { ids: list.map((g) => g.id), idx: 0, pct: 0, cancelled: false };
    const b = batch;
    render();
    for (const g of list) {
      if (b.cancelled || token !== routeToken) break;
      try {
        const game = gameFromPgn(g.pgn, { key: `${prefix}:${g.id}`, url: g.url });
        let lastPaint = 0;
        const rv = await reviewGame(game, eng, STATS_DEPTH, {
          cancelled: () => b.cancelled || token !== routeToken,
          onProgress: (i, n) => {
            b.pct = Math.round(((b.idx + i / n) / b.ids.length) * 100);
            const bar = el.querySelector(".batch .progress-bar div");
            if (bar && Date.now() - lastPaint > 200) {
              bar.style.width = b.pct + "%";
              lastPaint = Date.now();
            }
          },
        });
        if (!rv) break;
        records.delete(g.id);
      } catch {
        records.set(g.id, null);
      }
      b.idx++;
      if (token === routeToken && !el.hidden) render();
    }
    batch = null;
    if (token === routeToken) render();
  }

  return {
    render,
    destroy() {
      if (batch) batch.cancelled = true;
      eng?.destroy();
    },
  };
}

// ---------------------------------------------------------------------------
// Entradas a la vista de analisis
// ---------------------------------------------------------------------------
async function showGameFromPlayer(user, id, site = "chesscom", startPly = 0) {
  const token = routeToken;
  showLoading("Cargando partida…");
  try {
    const data = await loadPlayer(user, site);
    if (token !== routeToken) return;
    const g = data.games.find((x) => x.id === id);
    let game;
    if (site === "lichess") {
      const lg = g || (await api(`/api/lichess?game=${encodeURIComponent(id)}`));
      game = gameFromPgn(lg.pgn, { key: `li:${lg.id}`, url: lg.url });
    } else if (g) game = gameFromPgn(g.pgn, { key: `cc:${g.id}`, url: g.url });
    else game = gameFromMoves(await api(`/api/game?type=live&id=${encodeURIComponent(id)}`));
    if (token !== routeToken) return;
    const isBlack = game.black.name.toLowerCase() === data.profile.username.toLowerCase();
    const avatars = data.profile.avatar ? { [isBlack ? "b" : "w"]: data.profile.avatar } : {};
    showAnalysis(game, {
      flipped: isBlack,
      myColor: isBlack ? "b" : "w",
      avatars,
      backHref: `#/${SITES[site].prefix}/${encodeURIComponent(data.profile.username)}`,
      startPly,
    });
  } catch (e) {
    if (token === routeToken) showError(e.message);
  }
}

async function showLichessGame(id) {
  const token = routeToken;
  showLoading("Descargando partida de Lichess…");
  try {
    const g = await api(`/api/lichess?game=${encodeURIComponent(id)}`);
    if (token !== routeToken) return;
    showAnalysis(gameFromPgn(g.pgn, { key: `li:${g.id}`, url: g.url }), {});
  } catch (e) {
    if (token === routeToken) showError(e.message);
  }
}

async function showGameFromLink(type, id) {
  const token = routeToken;
  showLoading("Descargando partida de Chess.com…");
  try {
    const data = await api(`/api/game?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`);
    if (token !== routeToken) return;
    showAnalysis(gameFromMoves(data), {});
  } catch (e) {
    if (token === routeToken) showError(e.message);
  }
}

function showPgn() {
  const pgn = sessionStorage.getItem("aa:pgn");
  if (!pgn) return showHome();
  try {
    showAnalysis(gameFromPgn(pgn), {});
  } catch (e) {
    showError(e.message);
  }
}

// ---------------------------------------------------------------------------
// Vista de analisis
// ---------------------------------------------------------------------------
let engine = null;
const getEngine = () => (engine ||= new Engine());

function showAnalysis(game, { flipped = false, myColor = null, avatars = {}, backHref = "#/", startPly = 0 }) {
  const token = routeToken;
  const n = game.history.length;
  const st = {
    ply: Math.max(0, Math.min(startPly, n)),
    flipped,
    showBest: false,
    previewBest: false,
    retry: null,
    live: localStorage.getItem("aa:live") === "1",
    vari: null,
    lines: [],
    depth: Number(localStorage.getItem("aa:depth")) || 14,
    evals: new Array(n + 1),
    results: new Array(n),
    done: 0,
  };
  if (!DEPTHS[st.depth]) st.depth = 14;

  const h = { ...game.headers };
  if (h.Date?.includes("?")) delete h.Date;
  const tc = h.TimeControl ? formatTimeControl(h.TimeControl) : "";
  app.innerHTML = `
  <section class="analysis">
    <div class="board-area">
      <div class="evalbar" id="evalbar"><div class="evalbar-fill"></div><span class="evalbar-label"></span></div>
      <div class="board-col">
        <div class="player-bar" id="barTop"></div>
        <div id="board"></div>
        <div class="player-bar" id="barBottom"></div>
      </div>
    </div>
    <aside class="panel">
      <div class="panel-head">
        <a class="back" href="${backHref}" title="Volver" aria-label="Volver">${ic("chevronLeft")}</a>
        <span class="panel-title">Revisión de partida</span>
        <select id="depth" title="Profundidad del análisis">
          ${Object.entries(DEPTHS)
            .map(([d, l]) => `<option value="${d}" ${Number(d) === st.depth ? "selected" : ""}>${l} (prof. ${d})</option>`)
            .join("")}
        </select>
      </div>
      <div class="panel-top">
        <div class="progress" id="progress"><div class="progress-bar"><div></div></div><span></span></div>
        <div class="feedback" id="feedback"></div>
        <div class="live" id="live" hidden></div>
      </div>
      <div class="panel-body" id="panelBody">
        <div class="graph" id="graph"></div>
        <div class="game-info">
          ${game.opening ? `<div><span class="muted">Apertura</span> ${esc(game.opening)}</div>` : ""}
          <div><span class="muted">Resultado</span> <b>${esc(game.result)}</b> ${game.termination ? `· ${esc(game.termination)}` : ""}</div>
          ${tc || h.Date ? `<div class="muted small">${esc([tc, h.Date?.replace(/\./g, "/")].filter(Boolean).join(" · "))}${game.url ? ` · <a href="${esc(game.url)}" target="_blank" rel="noopener">Ver en ${game.url.includes("lichess.org") ? "Lichess" : "Chess.com"} ${ic("external", "ic-sm")}</a>` : ""}</div>` : ""}
        </div>
        <div class="summary" id="summary"></div>
        <div class="moves" id="moves"></div>
      </div>
      <div class="controls">
        <button class="ctl" data-a="first" title="Inicio (Inicio)" aria-label="Inicio">${ic("skipBack")}</button>
        <button class="ctl" data-a="prev" title="Anterior (←)" aria-label="Anterior">${ic("chevronLeft")}</button>
        <button class="ctl" data-a="next" title="Siguiente (→)" aria-label="Siguiente">${ic("chevronRight")}</button>
        <button class="ctl" data-a="last" title="Final (Fin)" aria-label="Final">${ic("skipForward")}</button>
        <button class="ctl" data-a="flip" title="Girar tablero (F)" aria-label="Girar tablero">${ic("flip")}</button>
        <button class="ctl" data-a="live" id="liveBtn" title="Motor en vivo: análisis continuo de la posición (L)" aria-label="Motor en vivo">${ic("infinity")}</button>
        <button class="ctl" data-a="sound" id="soundBtn" title="Sonido (S)" aria-label="Sonido">${ic(isSoundOn() ? "volume" : "mute")}</button>
        <button class="btn btn-best" id="bestBtn" title="Mostrar la mejor jugada (B)">${ic("bulb")} Mejor jugada</button>
      </div>
    </aside>
  </section>`;

  const board = new Board(app.querySelector("#board"));
  board.setFlipped(st.flipped);
  const $ = (s) => app.querySelector(s);

  // ---------- render ----------
  function playerBar(color) {
    const p = color === "w" ? game.white : game.black;
    const clock = clockAt(color);
    const av = avatars[color]
      ? `<img class="avatar" src="${esc(avatars[color])}" alt="" />`
      : `<div class="avatar placeholder ${color}">${esc(p.name[0]?.toUpperCase() || "?")}</div>`;
    const sum = st.summary?.[color];
    return `${av}<div class="pb-name"><b>${esc(p.name)}</b> ${p.rating ? `<span class="muted">(${esc(p.rating)})</span>` : ""}</div>
      ${sum?.accuracy != null && st.done === n ? `<span class="pb-acc" title="Precisión">${sum.accuracy.toFixed(1)}%</span>` : ""}
      ${clock != null ? `<div class="clock ${color} ${sideToMove() === color && st.ply < n ? "active" : ""}">${formatClock(clock)}</div>` : ""}`;
  }

  function clockAt(color) {
    if (!game.clocks.some((c) => c != null)) return null;
    for (let i = st.ply - 1; i >= 0; i--) {
      if (game.history[i].color === color && game.clocks[i] != null) return game.clocks[i];
    }
    return game.initialClock;
  }

  // Posicion que se muestra: la de la partida o la de una variante que el usuario esta explorando.
  function view() {
    const R = st.retry;
    if (R) {
      const i = R.list[R.idx];
      return { fen: R.shown?.fen || game.fens[i], ev: st.evals[i], move: null, result: null, before: null, vari: false };
    }
    const v = st.vari;
    if (v && v.cur > 0) {
      const j = v.cur - 1;
      return {
        fen: v.moves[j].after,
        ev: v.evals[j],
        move: v.moves[j],
        result: v.results[j],
        before: j ? v.evals[j - 1] : st.evals[v.base] || v.baseEval,
        vari: true,
      };
    }
    const k = st.ply;
    return {
      fen: game.fens[k],
      ev: st.evals[k],
      move: k ? game.history[k - 1] : null,
      result: st.results[k - 1],
      before: st.evals[k - 1],
      vari: false,
    };
  }

  const sideToMove = () => view().fen.split(" ")[1];

  function renderBoard(animate = false) {
    if (st.retry) return renderRetryBoard(animate);
    const k = st.ply;
    if (st.previewBest && !st.vari && k > 0 && st.results[k - 1]) {
      const r = st.results[k - 1];
      const best = r.bestUci;
      board.set({
        fen: game.fens[k - 1],
        lastMove: k > 1 ? game.history[k - 2] : null,
        arrows: best ? [{ from: best.slice(0, 2), to: best.slice(2, 4), color: "#81b64c" }] : [],
      });
      return;
    }
    const vw = view();
    const mv = vw.move;
    const arrows = [];
    const ev = vw.ev;
    if (st.showBest && ev?.best) arrows.push({ from: ev.best.slice(0, 2), to: ev.best.slice(2, 4), color: "#81b64c" });
    let lastMove = null;
    if (mv) {
      lastMove = { from: mv.from, to: mv.to };
      if (mv.flags.includes("k") || mv.flags.includes("q")) {
        const r = mv.color === "w" ? "1" : "8";
        lastMove.castle = mv.flags.includes("k") ? { from: "h" + r, to: "f" + r } : { from: "a" + r, to: "d" + r };
      }
    }
    board.set({ fen: vw.fen, lastMove, badge: vw.result?.cls, arrows, animate });
  }

  function renderEvalBar() {
    const ev = view().ev;
    const bar = $("#evalbar");
    bar.classList.toggle("flipped", st.flipped);
    const pct = ev ? evalBarPct(ev) : 50;
    bar.querySelector(".evalbar-fill").style.height = pct + "%";
    const label = bar.querySelector(".evalbar-label");
    label.textContent = ev ? formatEval(ev, { short: true }) : "";
    const whiteAhead = pct >= 50;
    label.className = "evalbar-label " + (whiteAhead ? "on-white" : "on-black");
    // La etiqueta va en el extremo del bando que va ganando.
    const atBottom = whiteAhead !== st.flipped;
    label.style.top = atBottom ? "auto" : "6px";
    label.style.bottom = atBottom ? "6px" : "auto";
  }

  function renderBars() {
    const top = st.flipped ? "w" : "b";
    const bottom = st.flipped ? "b" : "w";
    $("#barTop").innerHTML = playerBar(top);
    $("#barBottom").innerHTML = playerBar(bottom);
  }

  function renderProgress() {
    const el = $("#progress");
    if (st.done >= n) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const pct = n ? Math.round((st.done / n) * 100) : 100;
    el.querySelector(".progress-bar div").style.width = pct + "%";
    el.querySelector("span").textContent = `Analizando con Stockfish… ${st.done}/${n} jugadas`;
  }

  function renderFeedback() {
    const el = $("#feedback");
    if (st.retry) return renderRetryPanel(el);
    const vw = view();
    const ev = vw.ev;
    let html = "";
    if (vw.vari) {
      const v = st.vari;
      html += `<div class="vari-bar"><div><span class="muted small">Explorando otra jugada</span>
          <div class="vari-line">${esc(formatLine(game.fens[v.base], v.moves.slice(0, v.cur).map((m) => m.san)))}</div></div>
          <button class="btn btn-ghost btn-small" id="variBack">${ic("undo")} Volver a la partida</button></div>`;
    }
    if (!vw.move) {
      html += `<div class="fb-main"><div class="fb-coach"><svg viewBox="0 0 40 40" aria-hidden="true"><use href="/pieces.svg#wp"/></svg></div><div><div class="fb-title">Posición inicial</div>
        <div class="fb-detail">${game.opening ? esc(game.opening) + ". " : ""}Usa las flechas para recorrer la partida, o arrastra una pieza para probar otra jugada.</div></div></div>`;
    } else {
      const r = vw.result;
      if (!r) {
        html += `<div class="fb-main"><div class="fb-coach"><div class="spinner small"></div></div><div><div class="fb-title">${esc(vw.move.san)}</div><div class="fb-detail">Analizando esta jugada…</div></div></div>`;
      } else {
        const ex = explain(r, vw.before, ev);
        const c = CLASSES[r.cls];
        const showAlt = !vw.vari && !["best", "great", "brilliant", "book"].includes(r.cls) && r.bestSan;
        html += `<div class="fb-main" style="--c:${c.color}">
          ${icon(r.cls, "lg")}
          <div class="fb-text"><div class="fb-title" style="color:${c.color}">${esc(ex.title)}</div>
          ${ex.detail ? `<div class="fb-detail">${esc(ex.detail)}</div>` : ""}</div>
          <span class="eval-chip ${whiteWinPct(ev) >= 50 ? "w" : "b"}">${formatEval(ev)}</span>
        </div>
        <div class="fb-actions">
          ${showAlt ? `<button class="btn btn-ghost btn-small" id="previewBtn">${st.previewBest ? `${ic("undo")} Volver a la jugada` : `${ic("eye")} Ver la mejor: ${esc(r.bestSan)}`}</button>` : ""}
          <button class="btn btn-ghost btn-small" id="shareBtn" title="Compartir una imagen de esta jugada">${ic("share")} Compartir</button>
        </div>`;
      }
    }
    if (st.showBest) {
      if (ev?.best) {
        const who = sideToMove() === "w" ? "blancas" : "negras";
        const line = pvToSan(vw.fen, ev.pv, 6);
        html += `<div class="best-box"><span class="bulb">${ic("bulb")}</span><div>
          <div>Mejor jugada para las <b>${who}</b>: <b class="best-san">${esc(uciToSan(vw.fen, ev.best))}</b> <span class="muted">(${formatEval(ev)})</span></div>
          ${line.length > 1 ? `<div class="muted small">Línea: ${esc(formatLine(vw.fen, line))}</div>` : ""}</div></div>`;
      } else if (ev?.winner) {
        html += `<div class="best-box"><span class="bulb">${ic("bulb")}</span><div>La partida terminó en esta posición.</div></div>`;
      } else {
        html += `<div class="best-box"><span class="bulb">${ic("bulb")}</span><div>Calculando la mejor jugada…</div></div>`;
      }
    }
    el.innerHTML = html;
    el.querySelector("#previewBtn")?.addEventListener("click", () => {
      st.previewBest = !st.previewBest;
      renderBoard();
      renderFeedback();
    });
    el.querySelector("#shareBtn")?.addEventListener("click", shareCurrent);
    el.querySelector("#variBack")?.addEventListener("click", () => go(st.ply));
  }

  async function shareCurrent() {
    const vw = view();
    if (!vw.result || !vw.move) return;
    const btn = $("#shareBtn");
    btn.disabled = true;
    btn.textContent = "Generando imagen…";
    try {
      const ex = explain(vw.result, vw.before, vw.ev);
      const who = (p) => `${p.name}${p.rating ? ` (${p.rating})` : ""}`;
      const blob = await renderShareImage({
        fen: vw.fen,
        flipped: st.flipped,
        lastMove: { from: vw.move.from, to: vw.move.to },
        cls: vw.result.cls,
        title: ex.title,
        subtitle: `${who(game.white)} vs ${who(game.black)}`,
        evalText: formatEval(vw.ev),
      });
      const how = await shareImage(blob, `jugada-${vw.move.san.replace(/[^A-Za-z0-9]/g, "")}.png`, ex.title);
      if (how === "downloaded") toast("Imagen descargada");
    } catch {
      toast("No se pudo generar la imagen");
    }
    renderFeedback();
  }

  function renderGraph() {
    const el = $("#graph");
    if (!n) {
      el.innerHTML = "";
      return;
    }
    const W = 600, H = 100;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      if (!st.evals[i]) break;
      pts.push([(i / n) * W, H - evalBarPct(st.evals[i])]);
    }
    const area = pts.length ? `M0,${H} ` + pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(" ") + ` L${pts.at(-1)[0].toFixed(1)},${H} Z` : "";
    const dots = st.results
      .map((r, i) => {
        if (!r || !["brilliant", "great", "inaccuracy", "mistake", "miss", "blunder"].includes(r.cls)) return "";
        const x = ((i + 1) / n) * 100;
        const y = 100 - evalBarPct(st.evals[i + 1]);
        return `<span class="g-dot" style="left:${x}%;top:${y}%;--c:${CLASSES[r.cls].color}" data-ply="${i + 1}" title="${esc(r.move.san)}: ${CLASSES[r.cls].label}"></span>`;
      })
      .join("");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <rect width="${W}" height="${H}" fill="#403d39"/>
        <path d="${area}" fill="#f5f5f5"/>
        <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8b8987" stroke-width="1" vector-effect="non-scaling-stroke" opacity=".5"/>
      </svg>
      <span class="g-cursor" style="left:${(st.ply / n) * 100}%"></span>${dots}`;
  }

  function renderSummary() {
    const el = $("#summary");
    if (st.done < n || !n) {
      el.innerHTML = "";
      return;
    }
    const s = st.summary;
    const rows = Object.keys(CLASSES)
      .map(
        (k) => `<div class="sum-row" style="--c:${CLASSES[k].color}">
          <span class="sum-label">${CLASSES[k].label}</span>
          <span class="sum-n w">${s.w.counts[k]}</span>${icon(k)}<span class="sum-n b">${s.b.counts[k]}</span></div>`
      )
      .join("");
    const elo = (a) => {
      const r = estimateRating(a);
      return r == null ? "—" : `≈ ${r}`;
    };
    const toRetry = retryList();
    const phases = st.phases || [];
    const coachFor = (c, you) =>
      coachLines(game, st.results, st.evals, phases, c, you)
        .map((l) => `<p>${esc(l.text)}${l.ply ? ` <button class="link-btn" data-ply="${l.ply}">Ver jugada</button>` : ""}</p>`)
        .join("");
    const coachHtml = myColor
      ? coachFor(myColor, true)
      : `<p class="coach-who">${esc(game.white.name)}</p>${coachFor("w", false)}<p class="coach-who">${esc(game.black.name)}</p>${coachFor("b", false)}`;
    const ps = phaseStats(st.results, phases);
    const phaseCell = (x) => {
      if (x.accuracy == null) return `<span class="ph-acc muted">—</span>`;
      const cls = accuracyClass(x.accuracy);
      return `<span class="ph-acc" title="${x.moves} jugadas · ${x.errors} errores">${icon(cls, "sm")}${x.accuracy.toFixed(0)}</span>`;
    };
    const phaseRows = Object.keys(PHASES)
      .filter((p) => ps.w[p].moves || ps.b[p].moves)
      .map((p) => `<div class="ph-row">${phaseCell(ps.w[p])}<span class="ph-label">${PHASES[p].label}</span>${phaseCell(ps.b[p])}</div>`)
      .join("");
    el.innerHTML = `
      <div class="coach"><div class="coach-ava">${ic("coach")}</div><div class="coach-text">${coachHtml}</div></div>
      ${
        toRetry.length
          ? `<button class="btn btn-primary retry-start" id="retryStart">${ic("retry")} Reintentar ${myColor ? "tus errores" : "los errores"} (${toRetry.length})</button>`
          : `<div class="retry-none">${myColor ? "¡No cometiste errores para reintentar!" : "No hay errores para reintentar."}</div>`
      }
      <div class="acc-row">
        <span class="muted small acc-name">${esc(game.white.name)}</span><span></span><span class="muted small acc-name">${esc(game.black.name)}</span>
        <div class="acc-box w">${s.w.accuracy?.toFixed(1) ?? "—"}</div>
        <div class="acc-label">Precisión</div>
        <div class="acc-box b">${s.b.accuracy?.toFixed(1) ?? "—"}</div>
        <div class="acc-elo">${elo(s.w.accuracy)}</div>
        <div class="acc-label small" title="Nivel aproximado al que se jugó esta partida, según la precisión">Rating estimado</div>
        <div class="acc-elo">${elo(s.b.accuracy)}</div>
      </div>
      ${phaseRows ? `<div class="ph-table"><div class="ph-title muted small">Precisión por fase</div>${phaseRows}</div>` : ""}
      <div class="sum-table">${rows}</div>`;
    el.querySelector("#retryStart")?.addEventListener("click", startRetry);
    el.querySelectorAll("[data-ply]").forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.ply))));
  }

  function renderMoves() {
    const el = $("#moves");
    let html = "";
    const start = game.history[0]?.color === "b" ? 1 : 0;
    const startNum = Number(game.fens[0].split(" ")[5]) || 1;
    const cell = (i) => {
      if (i < 0 || i >= n) return `<span class="mv empty"></span>`;
      const r = st.results[i];
      return `<button class="mv ${st.ply === i + 1 ? "active" : ""}" data-ply="${i + 1}">${r ? icon(r.cls, "sm") : ""}<span>${esc(game.history[i].san)}</span></button>`;
    };
    // Variantes guardadas que salen de la posicion `ply`
    const linesAt = (ply) =>
      st.lines
        .map((v, k) => [v, k])
        .filter(([v]) => v.base === ply)
        .map(([v, k]) => {
          const parts = v.fen0Parts || (v.fen0Parts = game.fens[v.base].split(" "));
          let num = Number(parts[5]) || 1;
          let white = parts[1] === "w";
          let out = "";
          v.moves.forEach((m, j) => {
            const label = white ? `${num}. ` : j === 0 ? `${num}… ` : "";
            const r = v.results[j];
            const on = st.vari === v && v.cur === j + 1;
            out += `<button class="lv ${on ? "active" : ""}" data-line="${k}" data-cur="${j + 1}">${label}${r ? icon(r.cls, "xs") : ""}${esc(m.san)}</button>`;
            if (!white) num++;
            white = !white;
          });
          return `<div class="mv-line ${st.vari === v ? "current" : ""}"><span class="lv-branch">↳</span><div class="lv-moves">${out}</div>
            <button class="lv-del" data-del="${k}" title="Borrar esta variante" aria-label="Borrar esta variante">${ic("x")}</button></div>`;
        })
        .join("");
    // Cada variante va bajo la fila de la jugada que reemplaza (base = indice de esa jugada)
    const shown = new Set();
    const linesFor = (ply) => (shown.has(ply) ? "" : (shown.add(ply), linesAt(ply)));
    for (let row = 0; row * 2 - start < n; row++) {
      const wi = row * 2 - start;
      html += `<div class="mv-row${row % 2 ? "" : " alt"}"><span class="mv-num">${startNum + row}.</span>${cell(wi)}${cell(wi + 1)}</div>`;
      html += linesFor(wi) + linesFor(wi + 1);
    }
    html += linesFor(n);
    el.innerHTML = html;
    const active = el.querySelector(".mv.active");
    if (active) {
      const body = $("#panelBody");
      const a = active.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      if (a.top < b.top + 40 || a.bottom > b.bottom - 10) body.scrollTop += a.top - b.top - b.height / 2;
    }
  }

  function renderAll(animate = false) {
    renderBoard(animate);
    renderEvalBar();
    renderBars();
    renderProgress();
    renderFeedback();
    renderGraph();
    renderSummary();
    renderMoves();
    $("#bestBtn").classList.toggle("on", st.showBest);
    updateLive();
  }

  // ---------- motor en vivo ----------
  let liveEngine = null;
  const live = { want: null, running: null, lines: null, depth: 0 };

  function updateLive() {
    const btn = $("#liveBtn");
    btn.classList.toggle("on", st.live);
    const el = $("#live");
    if (!st.live || st.retry) {
      el.hidden = true;
      if (live.running) liveEngine?.stop();
      live.want = null;
      return;
    }
    el.hidden = false;
    const fen = view().fen;
    if (fen === live.want) return;
    live.want = fen;
    live.lines = null;
    renderLive();
    if (live.running) liveEngine.stop();
    else liveLoop();
  }

  async function liveLoop() {
    liveEngine ||= new Engine();
    while (st.live && live.want && live.running !== live.want) {
      const fen = live.want;
      live.running = fen;
      if (terminalEval(new Chess(fen))) {
        live.lines = [];
        renderLive();
        break;
      }
      await liveEngine.analyze(fen, {
        depth: 30,
        multipv: 3,
        onUpdate: (ls) => {
          // Si la posicion cambio (el "stop" pudo llegar antes de empezar), se corta aqui
          if (live.want !== fen) return liveEngine.stop();
          live.lines = ls;
          renderLive();
        },
      });
      if (live.want === fen) break; // termino de pensar (profundidad maxima)
    }
    live.running = null;
  }

  function renderLive() {
    const el = $("#live");
    const fen = live.want;
    if (!fen) return;
    if (live.lines && !live.lines.length) {
      el.innerHTML = `<div class="live-head"><b>${ic("infinity")} Motor en vivo</b><span class="muted small">Fin de la partida</span></div>`;
      return;
    }
    if (!live.lines) {
      el.innerHTML = `<div class="live-head"><b>${ic("infinity")} Motor en vivo</b><span class="muted small">Pensando…</span></div>`;
      return;
    }
    const depth = Math.max(...live.lines.map((l) => l.depth || 0));
    el.innerHTML = `<div class="live-head"><b>${ic("infinity")} Motor en vivo</b><span class="muted small">Profundidad ${depth}</span></div>
      ${live.lines
        .map((l, k) => {
          const ev = { cp: l.cp, mate: l.mate };
          const san = pvToSan(fen, l.pv, 8);
          return `<button class="live-line" data-k="${k}" title="Jugar ${esc(san[0] || "")}">
            <span class="eval-chip ${whiteWinPct(ev) >= 50 ? "w" : "b"}">${formatEval(ev)}</span>
            <span class="live-pv">${esc(formatLine(fen, san))}</span></button>`;
        })
        .join("")}`;
  }

  function toggleLive() {
    st.live = !st.live;
    localStorage.setItem("aa:live", st.live ? "1" : "0");
    updateLive();
  }

  // ---------- navegacion ----------
  function go(ply) {
    const target = Math.max(0, Math.min(n, ply));
    const wasVari = !!st.vari || !!st.retry;
    const step = target - st.ply;
    st.vari = null;
    st.retry = null;
    if (!wasVari) {
      if (step === 1) playMove(game.history[target - 1]);
      else if (step === -1) playMove({ san: "", flags: "n" });
    }
    st.ply = target;
    st.previewBest = false;
    renderAll(step === 1 && !wasVari);
  }

  function back() {
    const v = st.vari;
    if (st.retry || !v) return go(st.ply - 1);
    v.cur--;
    if (v.cur <= 0) st.vari = null;
    playMove({ san: "", flags: "n" });
    renderAll();
  }

  function forward() {
    const v = st.vari;
    if (st.retry || !v) return go(st.ply + 1);
    if (v.cur >= v.moves.length) return;
    v.cur++;
    playMove(v.moves[v.cur - 1]);
    renderAll(true);
  }

  /** Abre una linea guardada en la jugada `cur` (1..moves.length). */
  function openLine(v, cur) {
    st.retry = null;
    st.previewBest = false;
    st.ply = v.base;
    st.vari = v;
    v.cur = Math.max(1, Math.min(cur, v.moves.length));
    renderAll();
    ensureLineEvaluated(v);
  }

  function deleteLine(v) {
    st.lines = st.lines.filter((x) => x !== v);
    if (st.vari === v) st.vari = null;
    saveLines();
    renderAll();
  }

  // ---------- lineas guardadas (arbol de variantes) ----------
  const linesKey = `aa:lines:${game.key}`;
  function saveLines() {
    try {
      const data = st.lines.map((v) => ({
        base: v.base,
        ucis: v.moves.map((m) => m.from + m.to + (m.promotion || "")),
        evals: v.evals,
        baseEval: st.evals[v.base] || v.baseEval || null,
      }));
      if (data.length) localStorage.setItem(linesKey, JSON.stringify(data));
      else localStorage.removeItem(linesKey);
    } catch {
      /* sin espacio */
    }
  }

  function loadLines() {
    let data = [];
    try {
      data = JSON.parse(localStorage.getItem(linesKey) || "[]");
    } catch {
      /* ignorar */
    }
    return data
      .map((d) => {
        if (!(d.base >= 0 && d.base <= n)) return null;
        const c = new Chess(game.fens[d.base]);
        const moves = [];
        for (const u of d.ucis || []) {
          try {
            moves.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }));
          } catch {
            break;
          }
        }
        if (!moves.length) return null;
        const v = { base: d.base, moves, evals: (d.evals || []).slice(0, moves.length), results: [], baseEval: d.baseEval, cur: 0 };
        classifyLine(v);
        return v;
      })
      .filter(Boolean);
  }

  function classifyLine(v) {
    for (let j = 0; j < v.moves.length; j++) {
      const before = j ? v.evals[j - 1] : st.evals[v.base] || v.baseEval;
      if (!before || !v.evals[j]) break;
      const prev = j ? v.results[j - 1] : st.results[v.base - 1] || null;
      v.results[j] = classifyMove(v.moves[j], before, v.evals[j], prev, false);
    }
  }

  function ensureLineEvaluated(v) {
    v.moves.forEach((m, j) => {
      if (!v.evals[j]) evaluateVariation(v, j);
    });
  }

  const sameMove = (a, b) => a && b && a.from === b.from && a.to === b.to && (a.promotion || "") === (b.promotion || "");

  // ---------- explorar: mover piezas en el tablero ----------
  let exploreEngine = null;
  const getExplore = () => (exploreEngine ||= new Engine());

  async function evalFen(fen) {
    const term = terminalEval(new Chess(fen));
    if (term) return term;
    const lines = await getExplore().analyze(fen, { depth: 14, multipv: 2 });
    const top = lines[0] || {};
    return {
      cp: top.cp ?? 0,
      mate: top.mate ?? null,
      best: top.move,
      pv: (top.pv || []).slice(0, 8),
      lines: lines.map((l) => ({ move: l.move, cp: l.cp, mate: l.mate })),
    };
  }

  function playUserMove(from, to) {
    const c = new Chess(view().fen);
    let m;
    try {
      m = c.move({ from, to, promotion: "q" });
    } catch {
      playIllegal();
      return;
    }
    st.previewBest = false;
    let v = st.vari;
    const prefix = v ? v.moves.slice(0, v.cur) : [];
    const base = v ? v.base : st.ply;
    if (!v && sameMove(game.history[st.ply], m)) return go(st.ply + 1); // la misma jugada de la partida
    if (v && sameMove(v.moves[v.cur], m)) {
      v.cur++; // la linea ya sigue con esta jugada
    } else if (v && v.cur === v.moves.length) {
      v.moves.push(m); // alargar la linea actual
      v.cur++;
    } else {
      // Nueva rama: si ya existe una linea con este mismo comienzo, se reutiliza
      const all = [...prefix, m];
      const existing = st.lines.find((x) => x.base === base && x.moves.length >= all.length && all.every((mv, k) => sameMove(x.moves[k], mv)));
      if (existing) {
        v = existing;
        v.cur = all.length;
      } else {
        const k = prefix.length;
        v = {
          base,
          moves: all,
          evals: v ? v.evals.slice(0, k) : [],
          results: v ? v.results.slice(0, k) : [],
          baseEval: v?.baseEval || null,
          cur: all.length,
        };
        st.lines.push(v);
      }
      st.vari = v;
    }
    playMove(m);
    saveLines();
    renderAll(true);
    ensureLineEvaluated(v);
  }

  async function evaluateVariation(v, j) {
    const m = v.moves[j];
    try {
      if (j === 0 && !st.evals[v.base] && !v.baseEval) v.baseEval = await evalFen(game.fens[v.base]);
      if (v.evals[j]) return;
      const ev = await evalFen(m.after);
      if (v.moves[j] !== m || !st.lines.includes(v)) return;
      v.evals[j] = ev;
      classifyLine(v);
      saveLines();
      if (st.vari === v || !st.retry) renderAll();
    } catch {
      /* la variante se descarto */
    }
  }

  // ---------- reintentar errores ----------
  const RETRY_CLASSES = ["mistake", "miss", "blunder"];

  /** Indices de las jugadas a reintentar: errores, omisiones y errores graves (del usuario si se sabe quien es). */
  function retryList() {
    const out = [];
    st.results.forEach((r, i) => {
      if (!r || !RETRY_CLASSES.includes(r.cls) || !st.evals[i]?.best) return;
      if (myColor && r.move.color !== myColor) return;
      out.push(i);
    });
    return out;
  }

  function startRetry() {
    const list = retryList();
    if (!list.length) return;
    st.vari = null;
    st.previewBest = false;
    st.retry = { list, idx: 0, status: "waiting", attempts: 0, firstTry: 0, hint: false, shown: null, tried: null };
    prepareRetry();
  }

  function prepareRetry() {
    const R = st.retry;
    const i = R.list[R.idx];
    R.status = "waiting";
    R.attempts = 0;
    R.hint = false;
    R.shown = null;
    R.tried = null;
    st.ply = i; // para el grafico y la lista de jugadas
    const flipped = game.history[i].color === "b";
    if (flipped !== st.flipped) {
      st.flipped = flipped;
      board.setFlipped(flipped);
    }
    renderAll();
    $(".panel-top")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function renderRetryBoard(animate) {
    const R = st.retry;
    const i = R.list[R.idx];
    const prevMove = i > 0 ? game.history[i - 1] : null;
    const best = st.evals[i].best;
    const marks = R.hint && R.status !== "correct" ? [best.slice(0, 2)] : [];
    const arrows = R.status === "revealed" ? [{ from: best.slice(0, 2), to: best.slice(2, 4), color: "#81b64c" }] : [];
    if (R.shown) {
      board.set({ fen: R.shown.fen, lastMove: R.shown.lastMove, badge: R.shown.badge, arrows, marks, animate });
    } else {
      board.set({ fen: game.fens[i], lastMove: prevMove ? { from: prevMove.from, to: prevMove.to } : null, arrows, marks });
    }
  }

  function renderRetryPanel(el) {
    const R = st.retry;
    const total = R.list.length;
    const head = `<div class="retry-head"><span>${ic("retry")} Reintentar errores</span>
      <span class="muted small">${Math.min(R.idx + 1, total)} de ${total}</span>
      <button class="retry-close" id="retryClose" title="Salir" aria-label="Salir">${ic("x")}</button></div>`;

    if (R.status === "finished") {
      el.innerHTML = `${head}<div class="fb-main retry-done"><div class="fb-coach">${ic("trophy")}</div><div class="fb-text">
        <div class="fb-title">¡Terminaste!</div>
        <div class="fb-detail">Encontraste la mejor jugada a la primera en <b>${R.firstTry} de ${total}</b> posiciones.</div></div></div>
        <div class="fb-actions"><button class="btn btn-primary btn-small" id="retryAgain">Repetir</button>
        <button class="btn btn-ghost btn-small" id="retryExit">Volver a la revisión</button></div>`;
      el.querySelector("#retryAgain").addEventListener("click", startRetry);
      el.querySelector("#retryExit").addEventListener("click", exitRetry);
      el.querySelector("#retryClose").addEventListener("click", exitRetry);
      return;
    }

    const i = R.list[R.idx];
    const r = st.results[i];
    const side = game.history[i].color === "w" ? "las blancas" : "las negras";
    const bestSan = r.bestSan || uciToSan(game.fens[i], st.evals[i].best);
    let body;
    if (R.status === "waiting") {
      body = `<div class="fb-main" style="--c:${CLASSES[r.cls].color}">${icon(r.cls, "lg")}<div class="fb-text">
        <div class="fb-title">En la partida se jugó ${esc(r.move.san)}</div>
        <div class="fb-detail">Fue ${esc(CLASSES[r.cls].phrase)}. Encuentra una jugada mejor para ${side}.</div></div></div>`;
    } else if (R.status === "checking") {
      body = `<div class="fb-main"><div class="fb-coach"><div class="spinner small"></div></div><div class="fb-text">
        <div class="fb-title">${esc(R.tried.san)}</div><div class="fb-detail">Revisando tu jugada…</div></div></div>`;
    } else if (R.status === "wrong") {
      const c = CLASSES[R.tried.cls] || CLASSES.mistake;
      body = `<div class="fb-main" style="--c:${c.color}">${icon(R.tried.cls || "mistake", "lg")}<div class="fb-text">
        <div class="fb-title" style="color:${c.color}">${esc(R.tried.san)} no es la mejor</div>
        <div class="fb-detail">Sería ${esc(c.phrase)}. Inténtalo otra vez.</div></div></div>`;
    } else if (R.status === "correct") {
      const c = CLASSES[R.tried.cls];
      body = `<div class="fb-main" style="--c:${c.color}">${icon(R.tried.cls, "lg")}<div class="fb-text">
        <div class="fb-title" style="color:${c.color}">¡Bien! ${esc(R.tried.san)} es ${esc(c.phrase)}</div>
        <div class="fb-detail">${R.attempts === 0 ? "¡A la primera!" : `Lo lograste en ${R.attempts + 1} intentos.`}${
          R.tried.uci !== st.evals[i].best ? ` La del motor era ${esc(bestSan)}.` : ""
        }</div></div></div>`;
    } else {
      body = `<div class="fb-main" style="--c:${CLASSES.best.color}">${icon("best", "lg")}<div class="fb-text">
        <div class="fb-title">La mejor era ${esc(bestSan)}</div>
        <div class="fb-detail">Mira la flecha verde en el tablero.</div></div></div>`;
    }

    const solving = R.status === "waiting" || R.status === "wrong";
    const last = R.idx === total - 1;
    const actions = solving
      ? `<button class="btn btn-ghost btn-small" id="retryHint" ${R.hint ? "disabled" : ""}>${ic("bulb")} Pista</button>
         <button class="btn btn-ghost btn-small" id="retryShow">Ver solución</button>
         <button class="btn btn-ghost btn-small" id="retrySkip">Saltar ${ic("chevronRight")}</button>`
      : R.status === "checking"
        ? ""
        : `<button class="btn btn-primary btn-small" id="retryNext">${last ? "Terminar" : `Siguiente ${ic("chevronRight")}`}</button>`;
    el.innerHTML = `${head}${body}<div class="fb-actions">${actions}</div>`;

    el.querySelector("#retryClose").addEventListener("click", exitRetry);
    el.querySelector("#retryHint")?.addEventListener("click", () => {
      R.hint = true;
      renderAll();
    });
    el.querySelector("#retryShow")?.addEventListener("click", () => {
      R.status = "revealed";
      R.shown = null;
      renderAll();
    });
    el.querySelector("#retrySkip")?.addEventListener("click", nextRetry);
    el.querySelector("#retryNext")?.addEventListener("click", nextRetry);
  }

  function nextRetry() {
    const R = st.retry;
    if (R.idx >= R.list.length - 1) {
      R.status = "finished";
      R.shown = null;
      renderAll();
      return;
    }
    R.idx++;
    prepareRetry();
  }

  function exitRetry() {
    const i = st.retry ? st.retry.list[st.retry.idx] : st.ply;
    st.retry = null;
    st.ply = i;
    renderAll();
  }

  async function handleRetryMove(from, to) {
    const R = st.retry;
    const i = R.list[R.idx];
    const c = new Chess(game.fens[i]);
    let m;
    try {
      m = c.move({ from, to, promotion: "q" });
    } catch {
      playIllegal();
      return;
    }
    const uci = m.from + m.to + (m.promotion || "");
    const before = st.evals[i];
    R.tried = { san: m.san, uci, cls: null };
    R.shown = { fen: m.after, lastMove: { from, to }, badge: null };
    playMove(m);

    let cls;
    if (uci === before.best) cls = "best";
    else {
      R.status = "checking";
      renderAll(true);
      let ev;
      try {
        ev = await evalFen(m.after);
      } catch {
        return;
      }
      if (st.retry !== R || R.list[R.idx] !== i || R.tried?.uci !== uci) return;
      cls = classifyMove(m, before, ev, null, false).cls;
    }
    R.tried.cls = cls;
    R.shown.badge = cls;
    const good = ["brilliant", "great", "best", "excellent"].includes(cls);
    if (good) {
      if (R.attempts === 0) R.firstTry++;
      R.status = "correct";
      renderAll(cls === "best");
      return;
    }
    R.attempts++;
    R.status = "wrong";
    playIllegal();
    renderAll(true);
    // Volver a la posicion para que intente de nuevo
    setTimeout(() => {
      if (st.retry === R && R.status === "wrong" && R.tried?.uci === uci) {
        R.shown = null;
        renderBoard();
      }
    }, 1100);
  }

  board.el.classList.add("interactive");
  board.setInteractive({
    canMove(sq) {
      if (st.previewBest) return false;
      if (st.retry && !["waiting", "wrong"].includes(st.retry.status)) return false;
      const c = new Chess(view().fen);
      const p = c.get(sq);
      return !!p && p.color === c.turn() && !c.isGameOver();
    },
    targets(sq) {
      return [...new Set(new Chess(view().fen).moves({ square: sq, verbose: true }).map((m) => m.to))];
    },
    onMove: (from, to) => (st.retry ? handleRetryMove(from, to) : playUserMove(from, to)),
  });

  function toggleSound() {
    setSound(!isSoundOn());
    $("#soundBtn").innerHTML = ic(isSoundOn() ? "volume" : "mute");
    if (isSoundOn()) playMove({ san: "", flags: "n" });
  }

  app.querySelector(".controls").addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (a === "first") go(0);
    if (a === "prev") back();
    if (a === "next") forward();
    if (a === "last") go(n);
    if (a === "sound") toggleSound();
    if (a === "live") toggleLive();
    if (a === "flip") {
      st.flipped = !st.flipped;
      board.setFlipped(st.flipped);
      renderAll();
    }
  });
  $("#live").addEventListener("click", (e) => {
    const b = e.target.closest("[data-k]");
    const l = b && live.lines?.[Number(b.dataset.k)];
    if (l?.move && !st.retry) playUserMove(l.move.slice(0, 2), l.move.slice(2, 4));
  });
  $("#bestBtn").addEventListener("click", () => {
    st.showBest = !st.showBest;
    st.previewBest = false;
    renderAll();
  });
  $("#moves").addEventListener("click", (e) => {
    const del = e.target.closest("[data-del]");
    if (del) return deleteLine(st.lines[Number(del.dataset.del)]);
    const lv = e.target.closest("[data-line]");
    if (lv) return openLine(st.lines[Number(lv.dataset.line)], Number(lv.dataset.cur));
    const b = e.target.closest("[data-ply]");
    if (b) go(Number(b.dataset.ply));
  });
  $("#graph").addEventListener("click", (e) => {
    const dot = e.target.closest("[data-ply]");
    if (dot) return go(Number(dot.dataset.ply));
    const r = e.currentTarget.getBoundingClientRect();
    go(Math.round(((e.clientX - r.left) / r.width) * n));
  });
  $("#depth").addEventListener("change", (e) => {
    st.depth = Number(e.target.value);
    localStorage.setItem("aa:depth", st.depth);
    run();
  });

  const onKey = (e) => {
    if (e.target.matches("input, textarea, select")) return;
    if (e.key === "ArrowLeft") back();
    else if (e.key === "s" || e.key === "S") toggleSound();
    else if (e.key === "l" || e.key === "L") toggleLive();
    else if (e.key === "ArrowRight") forward();
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(n);
    else if (e.key === "f" || e.key === "F") {
      st.flipped = !st.flipped;
      board.setFlipped(st.flipped);
      renderAll();
    } else if (e.key === "b" || e.key === "B") $("#bestBtn").click();
    else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  // ---------- analisis ----------
  let runId = 0;
  cleanup = () => {
    runId++;
    document.removeEventListener("keydown", onKey);
    engine?.stop();
    exploreEngine?.destroy();
    liveEngine?.destroy();
  };

  async function run() {
    const my = ++runId;
    engine?.stop();
    st.evals = new Array(n + 1);
    st.results = new Array(n);
    st.done = 0;
    st.summary = null;
    renderAll();

    const cached = readCache(game.key, st.depth);
    const eng = getEngine();
    const book = bookFlags(game.history, await loadBook());
    if (my !== runId || token !== routeToken) return;
    st.phases = gamePhases(game, book);

    for (let i = 0; i <= n; i++) {
      if (my !== runId || token !== routeToken) return;
      if (cached?.[i]) st.evals[i] = cached[i];
      else {
        const ev = await evaluatePosition(eng, game.fens[i], st.depth);
        if (my !== runId || token !== routeToken) return;
        st.evals[i] = ev;
      }
      if (i >= 1) {
        st.results[i - 1] = classifyMove(game.history[i - 1], st.evals[i - 1], st.evals[i], st.results[i - 2] || null, book[i - 1]);
        st.done = i;
      }
      // Re-render ligero durante el analisis
      if (i === n || i % 2 === 0 || i === st.ply || i === st.ply + 1) {
        if (st.done === n) st.summary = summarize(st.results, st.evals);
        renderAll();
      }
    }
    st.summary = summarize(st.results, st.evals);
    renderAll();
    writeCache(game.key, st.depth, st.evals);
  }

  st.lines = loadLines();
  renderAll();
  run();
}

function formatTimeControl(tc) {
  if (tc.includes("/")) {
    const days = Number(tc.split("/")[1]) / 86400;
    return `${days} día${days === 1 ? "" : "s"} por jugada`;
  }
  const [base, inc] = tc.split("+").map(Number);
  const m = base >= 60 ? `${base / 60} min` : `${base} s`;
  return inc ? `${m} + ${inc} s` : m;
}

function formatLine(fen, sans) {
  const parts = fen.split(" ");
  let num = Number(parts[5]) || 1;
  let white = parts[1] === "w";
  let out = white ? "" : `${num}… `;
  sans.forEach((s) => {
    if (white) out += `${num}. `;
    out += s + " ";
    if (!white) num++;
    white = !white;
  });
  return out.trim();
}

// ---------------------------------------------------------------------------
// App instalable (PWA)
// ---------------------------------------------------------------------------
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
{
  let installEvent = null;
  const btn = document.getElementById("installBtn");
  btn.innerHTML = `${ic("download")} Instalar app`;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e;
    btn.hidden = false;
  });
  btn.addEventListener("click", async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    installEvent = null;
    btn.hidden = true;
  });
  window.addEventListener("appinstalled", () => (btn.hidden = true));
}

route();
