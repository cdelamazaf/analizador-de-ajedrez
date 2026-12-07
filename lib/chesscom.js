// Acceso a la API publica de Chess.com (https://www.chess.com/news/view/published-data-api).
// Se usa desde las funciones serverless de /api para evitar problemas de CORS
// y poder enviar un User-Agent identificable, como pide Chess.com.

const API = "https://api.chess.com/pub";
const HEADERS = {
  "User-Agent": "AnalizadorDeAjedrez/1.0 (+https://github.com/cdelamazaf/analizador-de-ajedrez)",
  Accept: "application/json",
};

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function getJSON(url) {
  const r = await fetch(url, { headers: HEADERS });
  if (r.status === 404) throw new HttpError(404, "No encontrado");
  if (r.status === 429) throw new HttpError(429, "Chess.com esta limitando las peticiones, intenta en unos segundos");
  if (!r.ok) throw new HttpError(502, `Chess.com respondio ${r.status}`);
  return r.json();
}

const USER_RE = /^[a-z0-9_-]{2,30}$/;

function side(p) {
  return {
    username: p.username,
    rating: p.rating ?? null,
    result: p.result,
  };
}

function simplifyGame(g) {
  const id = String(g.url || "").split("/").pop();
  return {
    id,
    url: g.url,
    pgn: g.pgn,
    timeClass: g.time_class,
    timeControl: g.time_control,
    endTime: g.end_time,
    rated: g.rated,
    white: side(g.white),
    black: side(g.black),
  };
}

function rating(stats, key) {
  const s = stats?.[key];
  if (!s?.last) return null;
  return { rating: s.last.rating, best: s.best?.rating ?? null, record: s.record ?? null };
}

const MAX_MONTHS = 6;

export async function getPlayer(rawUser, perClass = 30) {
  const user = String(rawUser || "").trim().toLowerCase();
  if (!USER_RE.test(user)) throw new HttpError(400, "Nombre de usuario no valido");

  let profile;
  try {
    profile = await getJSON(`${API}/player/${user}`);
  } catch (e) {
    if (e.status === 404) throw new HttpError(404, `No existe el usuario "${user}" en Chess.com`);
    throw e;
  }

  const [stats, archives] = await Promise.all([
    getJSON(`${API}/player/${user}/stats`).catch(() => ({})),
    getJSON(`${API}/player/${user}/games/archives`).catch(() => ({ archives: [] })),
  ]);

  // Juntamos hasta `perClass` partidas de cada ritmo (bala, blitz, rapidas, diarias),
  // retrocediendo mes a mes, para que todos los filtros tengan partidas aunque
  // el jugador casi no juegue alguno de ellos.
  const classes = ["bullet", "blitz", "rapid", "daily"];
  const wanted = classes.filter((c) => stats?.[`chess_${c}`]);
  const byClass = Object.fromEntries(classes.map((c) => [c, []]));
  const months = (archives.archives || []).slice(-MAX_MONTHS).reverse();
  for (const monthUrl of months) {
    if (wanted.length && wanted.every((c) => byClass[c].length >= perClass)) break;
    const data = await getJSON(monthUrl).catch(() => ({ games: [] }));
    const list = (data.games || [])
      .filter((g) => g.rules === "chess" && g.pgn)
      .sort((a, b) => b.end_time - a.end_time);
    for (const g of list) {
      const bucket = byClass[g.time_class];
      if (bucket && bucket.length < perClass) bucket.push(simplifyGame(g));
    }
  }
  const games = classes.flatMap((c) => byClass[c]).sort((a, b) => b.endTime - a.endTime);

  return {
    profile: {
      username: profile.username,
      name: profile.name || null,
      avatar: profile.avatar || null,
      url: profile.url,
      title: profile.title || null,
      country: profile.country ? profile.country.split("/").pop() : null,
      joined: profile.joined || null,
    },
    ratings: {
      rapid: rating(stats, "chess_rapid"),
      blitz: rating(stats, "chess_blitz"),
      bullet: rating(stats, "chess_bullet"),
      daily: rating(stats, "chess_daily"),
    },
    games,
  };
}

// ---------------------------------------------------------------------------
// Partida suelta por enlace (https://www.chess.com/game/live/123456789).
// La API publica no permite buscar por id, asi que se usa el endpoint
// "callback" del sitio, que devuelve los movimientos codificados en TCN.
// ---------------------------------------------------------------------------

const TCN_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=";
const TCN_PROMOS = "qnrbkp";

export function decodeTCN(tcn) {
  const moves = [];
  for (let i = 0; i + 1 < tcn.length; i += 2) {
    const from = TCN_CHARS.indexOf(tcn[i]);
    let to = TCN_CHARS.indexOf(tcn[i + 1]);
    if (from < 0 || to < 0) throw new Error("TCN invalido");
    let promo = "";
    if (to > 63) {
      promo = TCN_PROMOS[Math.floor((to - 64) / 3)];
      to = from + (from < 16 ? -8 : 8) + ((to - 64) % 3) - 1;
    }
    const sq = (n) => "abcdefgh"[n % 8] + (Math.floor(n / 8) + 1);
    moves.push(sq(from) + sq(to) + promo);
  }
  return moves;
}

export async function getGameById(type, rawId) {
  const id = String(rawId || "").replace(/\D/g, "");
  if (!id) throw new HttpError(400, "Id de partida no valido");
  const kinds = type === "daily" ? ["daily", "live"] : ["live", "daily"];
  for (const kind of kinds) {
    try {
      const data = await getJSON(`https://www.chess.com/callback/${kind}/game/${id}`);
      const game = data.game || data;
      if (!game?.moveList) continue;
      return {
        id,
        url: `https://www.chess.com/game/${kind}/${id}`,
        headers: game.pgnHeaders || {},
        moves: decodeTCN(game.moveList),
      };
    } catch {
      // probar el siguiente tipo
    }
  }
  throw new HttpError(
    404,
    "No se pudo descargar esa partida desde el enlace. Busca por nombre de usuario o pega el PGN."
  );
}
