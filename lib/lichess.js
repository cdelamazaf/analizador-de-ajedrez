// Acceso a la API publica de Lichess (https://lichess.org/api).
// Devuelve los datos con la misma forma que lib/chesscom.js para que la interfaz no distinga.
import { HttpError } from "./chesscom.js";

const API = "https://lichess.org";
const UA = "AnalizadorDeAjedrez/1.0 (+https://github.com/cdelamazaf/analizador-de-ajedrez)";
const USER_RE = /^[A-Za-z0-9_-]{2,30}$/;
const ID_RE = /^[A-Za-z0-9]{8}$/;

async function get(url, accept) {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: accept } });
  if (r.status === 404) throw new HttpError(404, "No encontrado");
  if (r.status === 429) throw new HttpError(429, "Lichess esta limitando las peticiones, intenta en un minuto");
  if (!r.ok) throw new HttpError(502, `Lichess respondio ${r.status}`);
  return r;
}

// Lichess da "winner" y "status"; lo traducimos a los codigos de resultado de Chess.com
// (win, checkmated, resigned, timeout, abandoned, agreed, stalemate...) para poder
// mostrar el motivo de cada victoria o derrota.
const LOSS_REASON = { mate: "checkmated", resign: "resigned", outoftime: "timeout", timeout: "abandoned" };

function side(g, color) {
  const p = g.players?.[color] || {};
  let result;
  if (g.winner) result = g.winner === color ? "win" : LOSS_REASON[g.status] || "lose";
  else result = g.status === "stalemate" ? "stalemate" : g.status === "outoftime" ? "timevsinsufficient" : "draw";
  return {
    username: p.user?.name || (p.aiLevel ? `Stockfish nivel ${p.aiLevel}` : "Anónimo"),
    rating: p.rating ?? null,
    result,
  };
}

const SPEED_TO_CLASS = {
  ultraBullet: "bullet",
  bullet: "bullet",
  blitz: "blitz",
  rapid: "rapid",
  classical: "rapid",
  correspondence: "daily",
};

function simplifyGame(g) {
  return {
    id: g.id,
    url: `https://lichess.org/${g.id}`,
    pgn: g.pgn,
    timeClass: SPEED_TO_CLASS[g.speed] || "rapid",
    timeControl: g.clock ? `${g.clock.initial}+${g.clock.increment}` : "",
    endTime: Math.floor((g.lastMoveAt || g.createdAt) / 1000),
    rated: g.rated,
    white: side(g, "white"),
    black: side(g, "black"),
  };
}

async function gamesOf(user, perfType, max) {
  const params = new URLSearchParams({
    max: String(max),
    perfType,
    pgnInJson: "true",
    clocks: "true",
    opening: "true",
  });
  const r = await get(`${API}/api/games/user/${user}?${params}`, "application/x-ndjson");
  const text = await r.text();
  return text
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((g) => g.variant === "standard" && g.pgn && !["aborted", "noStart", "created"].includes(g.status));
}

function rating(perfs, key) {
  const p = perfs?.[key];
  if (!p || !p.games) return null;
  return { rating: p.rating, best: null, record: null };
}

export async function getLichessPlayer(rawUser, perClass = 30) {
  const user = String(rawUser || "").trim();
  if (!USER_RE.test(user)) throw new HttpError(400, "Nombre de usuario no valido");

  let u;
  try {
    u = await (await get(`${API}/api/user/${user}`, "application/json")).json();
  } catch (e) {
    if (e.status === 404) throw new HttpError(404, `No existe el usuario "${user}" en Lichess`);
    throw e;
  }
  if (u.disabled) throw new HttpError(404, `La cuenta "${user}" de Lichess esta cerrada`);

  // Lichess pide no hacer exportaciones en paralelo: una por ritmo, en orden.
  const byId = new Map();
  for (const perfs of [["bullet", "ultraBullet"], ["blitz"], ["rapid", "classical"], ["correspondence"]]) {
    if (!perfs.some((p) => u.perfs?.[p]?.games)) continue;
    try {
      const list = (await gamesOf(u.id, perfs.join(","), perClass))
        .filter((g) => perfs.includes(g.speed))
        .slice(0, perClass);
      for (const g of list) byId.set(g.id, simplifyGame(g));
    } catch (e) {
      if (e.status === 429) break;
    }
  }
  const games = [...byId.values()].sort((a, b) => b.endTime - a.endTime);

  const flag = u.profile?.flag;
  return {
    site: "lichess",
    profile: {
      username: u.username,
      name: u.profile?.realName || null,
      avatar: null,
      url: u.url || `https://lichess.org/@/${u.username}`,
      title: u.title || null,
      country: flag && /^[A-Z]{2}$/.test(flag) ? flag : null,
      joined: u.createdAt ? Math.floor(u.createdAt / 1000) : null,
    },
    ratings: {
      rapid: rating(u.perfs, "rapid"),
      blitz: rating(u.perfs, "blitz"),
      bullet: rating(u.perfs, "bullet"),
      daily: rating(u.perfs, "correspondence"),
    },
    games,
  };
}

export async function getLichessGame(rawId) {
  const id = String(rawId || "").slice(0, 8);
  if (!ID_RE.test(id)) throw new HttpError(400, "Id de partida de Lichess no valido");
  let g;
  try {
    g = await (
      await get(`${API}/game/export/${id}?pgnInJson=true&clocks=true&opening=true`, "application/json")
    ).json();
  } catch (e) {
    if (e.status === 404) throw new HttpError(404, "No encontre esa partida en Lichess");
    throw e;
  }
  if (g.variant !== "standard") throw new HttpError(400, "Solo se pueden analizar partidas de ajedrez normal");
  return simplifyGame(g);
}
