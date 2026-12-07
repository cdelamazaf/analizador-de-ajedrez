import { getPlayer } from "../lib/chesscom.js";
import { sendJSON } from "../lib/http.js";

// GET /api/player?user=nombre  -> perfil, ratings y ultimas partidas
export default async function handler(req, res) {
  const params = new URL(req.url, "http://localhost").searchParams;
  try {
    const data = await getPlayer(params.get("user"));
    sendJSON(res, 200, data, "public, s-maxage=60, stale-while-revalidate=300");
  } catch (e) {
    sendJSON(res, e.status || 500, { error: e.message || "Error inesperado" });
  }
}
