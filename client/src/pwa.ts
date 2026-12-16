const RELOAD_GUARD_KEY = "jv.sw.reloadedAt";
const UPDATE_INTERVAL_MS = 15 * 60 * 1000;

const dirtyControls = new Set<Element>();

function isTrackableControl(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (!target.matches("input, textarea, select")) return false;
  if (target.closest("[data-auth-form='true']")) return false;
  if (target.closest("[data-sw-ignore-dirty='true']")) return false;
  if (target instanceof HTMLInputElement && target.type === "search") return false;
  return true;
}

function trackDraftChanges(): void {
  document.addEventListener("input", (event) => {
    if (isTrackableControl(event.target)) {
      dirtyControls.add(event.target);
    }
  });
  document.addEventListener("change", (event) => {
    if (isTrackableControl(event.target)) {
      dirtyControls.add(event.target);
    }
  });
  document.addEventListener("submit", (event) => {
    if (event.target instanceof HTMLFormElement) {
      for (const control of Array.from(dirtyControls)) {
        if (!control.isConnected || event.target.contains(control)) {
          dirtyControls.delete(control);
        }
      }
    }
  });
  document.addEventListener("reset", (event) => {
    if (event.target instanceof HTMLFormElement) {
      for (const control of Array.from(dirtyControls)) {
        if (!control.isConnected || event.target.contains(control)) {
          dirtyControls.delete(control);
        }
      }
    }
  });
}

export function hasUnsavedDraft(): boolean {
  for (const control of Array.from(dirtyControls)) {
    if (!control.isConnected) {
      dirtyControls.delete(control);
      continue;
    }
    if (control instanceof HTMLInputElement) {
      if (control.type === "file" && control.files && control.files.length > 0) return true;
      if (control.type !== "file" && control.value.trim().length > 0) return true;
    } else if (control instanceof HTMLTextAreaElement) {
      if (control.value.trim().length > 0) return true;
    } else if (control instanceof HTMLSelectElement) {
      if (control.value.trim().length > 0) return true;
    }
  }
  const fileInputs = document.querySelectorAll<HTMLInputElement>("input[type='file']");
  for (const input of fileInputs) {
    if (input.files && input.files.length > 0) return true;
  }
  return false;
}

function showUpdateBanner(): void {
  if (document.getElementById("jv-sw-update-banner")) return;
  const banner = document.createElement("div");
  banner.id = "jv-sw-update-banner";
  banner.setAttribute("role", "status");
  banner.style.cssText = [
    "position:fixed",
    "bottom:16px",
    "right:16px",
    "z-index:9999",
    "max-width:360px",
    "background:#1e293b",
    "color:#f8fafc",
    "padding:12px 14px",
    "border-radius:12px",
    "box-shadow:0 10px 25px rgba(0,0,0,0.22)",
    "font-family:system-ui,-apple-system,sans-serif",
    "font-size:13px",
    "display:flex",
    "align-items:center",
    "gap:10px",
  ].join(";");

  const text = document.createElement("span");
  text.textContent = "App update ready. Unsaved edits are preserved — reload when ready.";
  text.style.flex = "1";

  const reloadBtn = document.createElement("button");
  reloadBtn.type = "button";
  reloadBtn.textContent = "Reload";
  reloadBtn.style.cssText =
    "background:#f8fafc;color:#0f172a;border:none;border-radius:8px;padding:6px 10px;font-weight:600;cursor:pointer;";
  reloadBtn.addEventListener("click", () => window.location.reload());

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.textContent = "Later";
  dismissBtn.style.cssText =
    "background:transparent;color:#cbd5e1;border:none;padding:6px 6px;cursor:pointer;";
  dismissBtn.addEventListener("click", () => banner.remove());

  banner.append(text, reloadBtn, dismissBtn);
  document.body.appendChild(banner);
}

function reloadOnceSafely(): void {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || "0");
    if (Date.now() - last < 15000) return;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // Proceed with reload if sessionStorage is unavailable.
  }
  window.location.reload();
}

export function registerPwaUpdates(): void {
  if (import.meta.env.VITE_CAPACITOR === "true") return;
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

  trackDraftChanges();

  let hadController = Boolean(navigator.serviceWorker.controller);
  let handledControllerChange = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (handledControllerChange) return;
    handledControllerChange = true;
    if (hasUnsavedDraft()) {
      showUpdateBanner();
    } else {
      reloadOnceSafely();
    }
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => {
        const checkUpdate = () => {
          registration.update().catch(() => undefined);
        };
        checkUpdate();
        window.addEventListener("online", checkUpdate);
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") checkUpdate();
        });
        window.setInterval(checkUpdate, UPDATE_INTERVAL_MS);
      })
      .catch(() => undefined);
  });
}
