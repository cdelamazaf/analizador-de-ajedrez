import { getGameById } from "../lib/chesscom.js";
import { sendJSON } from "../lib/http.js";

// GET /api/game?id=123456789&type=live|daily  -> movimientos de una partida por enlace
export default async function handler(req, res) {
  const params = new URL(req.url, "http://localhost").searchParams;
  try {
    const data = await getGameById(params.get("type"), params.get("id"));
    sendJSON(res, 200, data, "public, s-maxage=86400");
  } catch (e) {
    sendJSON(res, e.status || 500, { error: e.message || "Error inesperado" });
  }
}
