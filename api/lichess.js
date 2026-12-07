import { getLichessGame, getLichessPlayer } from "../lib/lichess.js";
import { sendJSON } from "../lib/http.js";

// GET /api/lichess?user=nombre  -> perfil, ratings y ultimas partidas
// GET /api/lichess?game=abcd1234 -> una partida
export default async function handler(req, res) {
  const params = new URL(req.url, "http://localhost").searchParams;
  try {
    if (params.get("game")) {
      sendJSON(res, 200, await getLichessGame(params.get("game")), "public, s-maxage=86400");
    } else {
      sendJSON(res, 200, await getLichessPlayer(params.get("user")), "public, s-maxage=60, stale-while-revalidate=300");
    }
  } catch (e) {
    sendJSON(res, e.status || 500, { error: e.message || "Error inesperado" });
  }
}
