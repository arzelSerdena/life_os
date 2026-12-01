# Life OS commands. Run `just` to list them.

set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

# List the commands
default:
    @just --list --unsorted

# Build the frontend, apply migrations and run the app at http://127.0.0.1:8000
app port="8000": build migrate (serve port)

# Build the frontend, apply migrations and open in a standalone Chrome/Edge app window
launch port="8000": build migrate (open-window port) (serve port)

# Run the app from the last build and open in a standalone Chrome/Edge app window
serve-window port="8000": (open-window port) (serve port)

[private]
open-window port="8000":
    -Start-Process powershell.exe -ArgumentList '-NoProfile', '-WindowStyle', 'Hidden', '-Command', 'Start-Sleep -Milliseconds 1200; $b = if (Test-Path \"C:\Program Files\Google\Chrome\Application\chrome.exe\") { \"C:\Program Files\Google\Chrome\Application\chrome.exe\" } elseif (Test-Path \"$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe\") { \"$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe\" } else { \"msedge.exe\" }; Start-Process $b -ArgumentList \"--app=http://127.0.0.1:{{port}}\"' -WindowStyle Hidden

# Seed an isolated demo database (evern_demo on the configured Postgres server)
[working-directory: 'backend']
seed-demo:
    uv run python scripts/seed_demo.py

# Build the frontend, seed an isolated demo database, and run the app at http://127.0.0.1:8000
demo port="8000": build seed-demo (serve-demo port)

[private]
[working-directory: 'backend']
serve-demo port="8000":
    -$env:LIFE_OS_DATABASE_URL = (uv run python -m app.dev_db url evern_demo); uv run uvicorn app.main:app --host 127.0.0.1 --port {{port}}

# Run the app from the last build, without rebuilding or migrating
# (`-` ignores the exit code: PowerShell reports Ctrl C as a failure, exit code 1)
[working-directory: 'backend']
serve port="8000":
    -uv run uvicorn app.main:app --host 127.0.0.1 --port {{port}}

# Run the API (8000, reloading) and the Vite dev server (5173) together
[parallel]
dev: dev-api dev-web

# Run the API with reload, for the Vite dev server
[working-directory: 'backend']
dev-api:
    uv run uvicorn app.main:app --reload

# Run the Vite dev server (needs the API)
[working-directory: 'frontend']
dev-web:
    pnpm dev

# Install backend and frontend dependencies
install: (backend "uv sync") (frontend "pnpm install")

# Build the frontend into frontend/dist, which the API serves
[working-directory: 'frontend']
build:
    pnpm build
    pnpm size

# Apply database migrations
[working-directory: 'backend']
migrate:
    uv run alembic upgrade head

# Start a local PostgreSQL in Docker (if you don't run one yourself)
db-up:
    docker compose up -d db

# One-off: copy an old SQLite database (integer ids) into the empty Postgres one
[working-directory: 'backend']
import-sqlite path="data/life_os.db":
    uv run python -m app.legacy_import {{path}}

# Fix lint and formatting in both halves
fmt: (backend "uv run ruff check --fix .") (backend "uv run ruff format .") (frontend "pnpm format")

# Type-check both halves
typecheck: (backend "uv run pyright") (frontend "pnpm typecheck")

# Run the backend and frontend unit tests
test: (backend "uv run pytest") (frontend "pnpm test")

# Run the browser tests (own API on 8100 and Vite on 5180, on the throwaway evern_e2e database)
[working-directory: 'frontend']
e2e:
    pnpm e2e

# Everything to run before a PR
check: fmt typecheck test e2e

# Regenerate the API client after a backend API change
[working-directory: 'frontend']
api:
    pnpm api:generate

[private]
[working-directory: 'backend']
backend command:
    {{command}}

[private]
[working-directory: 'frontend']
frontend command:
    {{command}}
