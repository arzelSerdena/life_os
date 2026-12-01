import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // Libraries change far less often than the app; in their own files they stay cached
        // (assets are served immutable) across app releases.
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[/](react|react-dom|scheduler|react-router)[/]/ },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      // LIFE_OS_API_URL points a second dev server at another API, such as one on a scratch DB.
      "/api": process.env.LIFE_OS_API_URL ?? "http://127.0.0.1:8000",
    },
  },
  test: {
    environment: "jsdom",
    // The same zone everywhere (CI runs in UTC), so the browser's zone matches the
    // mocked settings and the time-zone prompt only shows where a test asks for it.
    env: { TZ: "UTC" },
    setupFiles: "./src/test-setup.ts",
    // Browser tests in e2e/ run with Playwright (pnpm e2e).
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
