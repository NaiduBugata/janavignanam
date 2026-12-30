import { apiUrl } from "./apiBase";

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string; timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 15000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl(path), {
      method: options.method || "GET",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const data = (await response.json().catch(() => ({}))) as {
      message?: string | string[];
      error?: string;
      code?: string;
    };
    if (!response.ok) {
      const message = Array.isArray(data.message)
        ? data.message.join(", ")
        : data.message || data.error || `Request failed (${response.status})`;
      throw new ApiError(message, response.status, data.code);
    }
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(
        "Request timed out. The backend did not respond in time.",
        408,
        "REQUEST_TIMEOUT",
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function apiUpload<T>(
  path: string,
  formData: FormData,
  token?: string,
  timeoutMs = 60000,
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl(path), {
      method: "POST",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });
    const data = (await response.json().catch(() => ({}))) as {
      message?: string | string[];
      error?: string;
      code?: string;
    };
    if (!response.ok) {
      const message = Array.isArray(data.message)
        ? data.message.join(", ")
        : data.message || data.error || `Request failed (${response.status})`;
      throw new ApiError(message, response.status, data.code);
    }
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(
        "Upload timed out. Please retry with a stable connection.",
        408,
        "REQUEST_TIMEOUT",
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}
