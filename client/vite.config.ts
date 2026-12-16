import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react-swc";
import { defineConfig, loadEnv, type Plugin } from "vite";

function validateApiBasePlugin(mode: string): Plugin {
  return {
    name: "validate-production-api-base",
    configResolved(config) {
      if (config.command !== "build") return;
      const env = loadEnv(mode, config.root, "VITE_");
      const raw = (process.env.VITE_API_BASE_URL ?? env.VITE_API_BASE_URL ?? "").trim();
      if (/onrender\.com/i.test(raw)) {
        throw new Error(
          `Refusing to build with legacy Render VITE_API_BASE_URL="${raw}". Set VITE_API_BASE_URL to the Railway backend origin.`,
        );
      }
      if (process.env.VERCEL_ENV === "production") {
        if (!raw) {
          throw new Error(
            "VERCEL_ENV=production build requires VITE_API_BASE_URL to be set to the Railway backend origin.",
          );
        }
        let parsed: URL;
        try {
          parsed = new URL(raw);
        } catch {
          throw new Error(
            `VERCEL_ENV=production VITE_API_BASE_URL="${raw}" must be a valid https:// URL.`,
          );
        }
        if (parsed.protocol !== "https:") {
          throw new Error(
            `VERCEL_ENV=production VITE_API_BASE_URL="${raw}" must use https://.`,
          );
        }
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
    hmr: {
      overlay: false,
    },
    proxy: {
      "/api": {
        target: "http://127.0.0.1:5000",
        changeOrigin: true,
      },
    },
  },
  plugins: [react(), tailwindcss(), validateApiBasePlugin(mode)],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
    dedupe: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
    ],
  },
  build: {
    chunkSizeWarningLimit: 1000,
  },
}));
