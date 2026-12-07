import { defineConfig } from "vite";
import player from "./api/player.js";
import game from "./api/game.js";
import lichess from "./api/lichess.js";

// En local servimos las mismas funciones de /api que usa Vercel en produccion.
const localApi = {
  name: "local-api",
  configureServer(server) {
    server.middlewares.use("/api/player", (req, res) => player(withFullUrl(req, "/api/player"), res));
    server.middlewares.use("/api/game", (req, res) => game(withFullUrl(req, "/api/game"), res));
    server.middlewares.use("/api/lichess", (req, res) => lichess(withFullUrl(req, "/api/lichess"), res));
  },
};

function withFullUrl(req, base) {
  // connect recorta el prefijo montado; lo restauramos para que el handler lea la query.
  req.url = base + (req.url.startsWith("?") || req.url.startsWith("/") ? req.url.replace(/^\//, "") : req.url);
  return req;
}

export default defineConfig({
  plugins: [localApi],
});
