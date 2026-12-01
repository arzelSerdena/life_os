// Starts the API for the browser tests on a fresh, throwaway PostgreSQL database
// (evern_e2e), so a test run never touches real data or the dev servers on 8000 and 5173.
import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";

const port = process.argv[2] ?? "8100";
const backend = resolve(import.meta.dirname, "../../backend");

const reset = spawnSync("uv", ["run", "python", "-m", "app.dev_db", "reset", "evern_e2e"], {
  cwd: backend,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
if (reset.status !== 0) process.exit(reset.status ?? 1);
const databaseUrl = reset.stdout.trim().split(/\r?\n/).at(-1);

const api = spawn("uv", ["run", "uvicorn", "app.main:app", "--port", port], {
  cwd: backend,
  // Browser tests run as the local developer, never through Clerk.
  env: { ...process.env, LIFE_OS_DATABASE_URL: databaseUrl, LIFE_OS_DEV_AUTH_BYPASS: "true" },
  stdio: "inherit",
});
api.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => api.kill(signal));
