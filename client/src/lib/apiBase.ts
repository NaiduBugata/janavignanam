const LEGACY_RENDER_HOST_RE = /(?:^|\.)onrender\.com$/i;

const configuredBase = () => {
  const raw = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!raw) {
    if (
      import.meta.env.PROD &&
      typeof window !== "undefined" &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1"
    ) {
      throw new Error(
        "VITE_API_BASE_URL is not configured for production. Set it to the Railway API origin.",
      );
    }
    return "";
  }

  let parsedHost: string;
  try {
    parsedHost = new URL(raw).hostname;
  } catch {
    parsedHost = "";
  }
  if (
    (parsedHost && LEGACY_RENDER_HOST_RE.test(parsedHost)) ||
    /onrender\.com/i.test(raw)
  ) {
    throw new Error(
      `Legacy Render backend (${parsedHost || raw}) is disallowed. Use the Railway API origin.`,
    );
  }

  return raw;
};

/** URL for a path that already includes `/api`. Empty base keeps the Vite dev proxy. */
export function apiUrl(path: string): string {
  const base = configuredBase();
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (!base) return normalized;
  if (base.endsWith("/api")) return `${base.slice(0, -4)}${normalized}`;
  return `${base}${normalized}`;
}

/** Axios base for routes mounted under `/api`. */
export function newsApiBase(): string {
  const base = configuredBase();
  if (!base) return "/api";
  if (base.endsWith("/api")) return base;
  return `${base}/api`;
}
