export function sendJSON(res, status, body, cacheControl = "no-store") {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", status === 200 ? cacheControl : "no-store");
  res.end(JSON.stringify(body));
}
