import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function deploymentHeaders(rawBackend: string | undefined): Plugin {
  const backend = rawBackend ? new URL(rawBackend) : undefined;
  if (backend && (backend.href !== backend.origin + "/" ||
    (backend.protocol !== "https:" && !(backend.protocol === "http:" && backend.hostname === "127.0.0.1")))) {
    throw new Error("VITE_SUPABASE_URL must be an HTTPS origin or the local loopback API.");
  }
  const api = backend ? ` ${backend.origin}` : "";
  const headers = {
    "Content-Security-Policy": [
      "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob:${api}`, "font-src 'self'", `connect-src 'self'${api}`,
      "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
    ].join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  };
  return {
    name: "nuethub-deployment-headers",
    apply: "build",
    generateBundle() {
      const lines = Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`);
      this.emitFile({ type: "asset", fileName: "_headers", source: ["/*", ...lines, ""].join("\n") });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  return { plugins: [react(), tailwindcss(), deploymentHeaders(env.VITE_SUPABASE_URL)] };
});
