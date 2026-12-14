const DEFAULT_ALLOWED_ORIGINS = [
  "https://macrostack.co.uk",
  "https://www.macrostack.co.uk",
  "https://app.macrostack.co.uk",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
  "http://localhost:8081",
  "http://127.0.0.1:8081",
  "http://localhost:3000",
];

function getAllowedOrigins(): Set<string> {
  const extra = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);
}

export function getCorsHeaders(
  req: Request,
  options?: { methods?: string; allowHeaders?: string }
): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = getAllowedOrigins();
  const allowOrigin = allowed.has(origin) ? origin : "https://macrostack.co.uk";

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Vary": "Origin",
    "Access-Control-Allow-Headers":
      options?.allowHeaders ??
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": options?.methods ?? "POST, OPTIONS",
  };
}
