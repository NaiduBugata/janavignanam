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
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 15000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onExternalAbort, { once: true });
  }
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
      if (options.signal?.aborted) {
        throw err;
      }
      throw new ApiError(
        "Request timed out. The backend did not respond in time.",
        408,
        "REQUEST_TIMEOUT",
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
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

export function apiUploadWithProgress<T>(
  path: string,
  formData: FormData,
  token?: string,
  onProgress?: (pct: number) => void,
  timeoutMs = 60000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", apiUrl(path), true);
    xhr.timeout = timeoutMs;
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }
    if (onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          onProgress(Math.min(95, Math.max(5, Math.round((ev.loaded / ev.total) * 95))));
        }
      };
    }
    xhr.onload = () => {
      let data: {
        message?: string | string[];
        error?: string;
        code?: string;
      };
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve(data as T);
      } else {
        const message = Array.isArray(data.message)
          ? data.message.join(", ")
          : data.message || data.error || `Request failed (${xhr.status})`;
        reject(new ApiError(message, xhr.status || 500, data.code));
      }
    };
    xhr.onerror = () => {
      reject(new ApiError("Network error during upload. Please retry.", 0, "NETWORK_ERROR"));
    };
    xhr.ontimeout = () => {
      reject(
        new ApiError(
          "Upload timed out. Please retry with a stable connection.",
          408,
          "REQUEST_TIMEOUT",
        ),
      );
    };
    xhr.send(formData);
  });
}
