# Analizador de Ajedrez

Analiza tus partidas de **Chess.com** y **Lichess** jugada por jugada con **Stockfish**, directamente en el navegador.

- Busca cualquier usuario de Chess.com y elige una de sus partidas recientes, con filtros por Rápidas, Blitz, Bala y Diarias (hasta 30 de cada ritmo de los últimos 6 meses, desde la API pública de Chess.com).
- También busca usuarios de **Lichess** (API pública de Lichess).
- Acepta el enlace de una partida de Chess.com o Lichess, o un PGN pegado.
- **Barra de evaluación** que se mueve en cada jugada.
- **Jugadas clasificadas**: Brillante, Genial, Libro, Mejor, Excelente, Buena, Imprecisión, Error, Omisión y Error grave.
- Botón **💡 Mejor jugada**: muestra con una flecha la mejor jugada en la posición actual, sea tuya o de tu rival, con la línea principal.
- Botón **Ver la mejor** en cada jugada mala para ver qué había que jugar.
- **Precisión** de cada jugador, resumen de jugadas y gráfico de evaluación clicable.
- **Explorar**: arrastra (o toca) una pieza para probar otra jugada; el motor la evalúa y la clasifica al momento. Las variantes se guardan en el navegador y aparecen como ramas en la lista de jugadas (se pueden abrir, alargar, ramificar y borrar).
- **Motor en vivo** (botón ∞ o tecla L): análisis continuo de la posición con las 3 mejores líneas; al tocar una línea se juega su primera jugada.
- **Reintentar tus errores**: practica las posiciones donde fallaste hasta encontrar la mejor jugada, con pista y solución.
- **Resumen del entrenador**: una frase sobre cómo jugaste cada fase, el momento clave de la partida y la precisión por fase (apertura, medio juego y final).
- **Estadísticas** en la página del jugador: resultados por color, cómo ganas y cómo pierdes (mate, abandono, tiempo, desconexión), rachas, duración de las partidas, rating en el tiempo, aperturas más jugadas y, analizando varias partidas de una vez, precisión en el tiempo, precisión por fase, errores típicos y tus jugadas brillantes con enlace a cada una.
- **Sonidos** al mover, capturar y dar jaque (se apagan con 🔊 o la tecla S).
- **Rating estimado** de cada jugador en la partida, según su precisión (aproximado).
- **Compartir** una imagen de cualquier jugada con su clasificación (WhatsApp, Instagram o descarga).
- Relojes de la partida, atajos de teclado (← → Inicio Fin, F para girar, B para mejor jugada, S para sonido, L para el motor en vivo).
- Los análisis se guardan en el navegador, así que volver a abrir una partida es instantáneo.

## Cómo funciona

| Parte | Dónde corre |
|---|---|
| Interfaz (Vite + JavaScript) | Navegador |
| Stockfish 19 lite (WASM, un hilo) | Navegador, en un Web Worker |
| `/api/player`, `/api/game` (Chess.com) y `/api/lichess` (Lichess) | Funciones serverless de Vercel |

Como el motor corre en el navegador de cada visitante, el servidor no hace trabajo pesado y entra en el plan gratuito de Vercel.

## Desarrollo

```powershell
npm install
npm run dev
```

Abre http://localhost:5173. El servidor de Vite también sirve las rutas `/api` en local.

## Despliegue en Vercel

1. Importa este repositorio en https://vercel.com/new (detecta Vite solo).
2. Cada `git push` a `main` vuelve a publicar la página.

## Clasificación de jugadas

Se calcula la probabilidad de ganar antes y después de cada jugada (fórmula de Lichess) y se mira cuánto se pierde:

| Pérdida | Clasificación |
|---|---|
| Jugada del motor | Mejor |
| ≤ 2 % | Excelente |
| ≤ 5 % | Buena |
| ≤ 10 % | Imprecisión |
| ≤ 20 % | Error |
| > 20 % | Error grave |

- **Libro**: la partida sigue una línea de apertura conocida (base pública de Lichess, CC0; se regenera con `node scripts/build-openings.mjs`).
- **Genial**: es la mejor y la segunda opción del motor pierde 10 % o más.
- **Brillante**: buena jugada que deja una pieza a merced del rival (sacrificio) y la posición sigue siendo buena.
- **Omisión**: un error (10–20 %) cuando tenías una oportunidad clara (el rival acababa de fallar o ibas ganando), sin llegar a perder la partida.

La **precisión** usa el método de Lichess: la mitad es un promedio ponderado por lo movida que estuvo la partida y la otra mitad una media armónica, que castiga mucho los errores graves.

## Créditos y licencia

- [Stockfish](https://stockfishchess.org) vía [stockfish.js](https://github.com/nmrugg/stockfish.js) (GPLv3).
- Piezas de Cburnett, Wikimedia Commons (CC BY-SA 3.0), adaptadas por cm-chessboard.
- [chess.js](https://github.com/jhlywa/chess.js) (BSD-2).
- Datos de la [API pública de Chess.com](https://www.chess.com/news/view/published-data-api). Proyecto independiente, sin relación con Chess.com.

Código bajo GPL-3.0 (por incluir Stockfish).
