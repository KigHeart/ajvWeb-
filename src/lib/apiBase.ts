const configured = import.meta.env.VITE_API_BASE_URL?.trim() ?? "";
const base = configured.replace(/\/+$/, "");

if (base && !/^https:\/\//i.test(base) && !/^http:\/\/localhost(?::\d+)?$/i.test(base) && !/^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(base)) {
  throw new Error("VITE_API_BASE_URL must use HTTPS (HTTP is allowed only for localhost development)");
}

/** Resolve same-origin or separately hosted Ajentir API routes. */
export function apiUrl(path: string): string {
  if (!path.startsWith("/api/")) throw new Error("Ajentir API paths must start with /api/");
  return `${base}${path}`;
}
