# MovieTogether

Watch videos in sync with friends.

See [docs/PROJECT_SPEC.md](docs/PROJECT_SPEC.md) for the full product and technical specification, and [AGENTS.md](AGENTS.md) for engineering rules.

## Stack

- **Backend (`backend/`):** Laravel 13 (PHP 8.3+), Sanctum (SPA cookie auth), Laravel Reverb, Predis, Pest, Laravel Pint
- **Frontend (`frontend/`):** React 19, TypeScript, Vite, Tailwind CSS v4, React Router, Laravel Echo + `pusher-js`, Vitest, oxlint, Prettier
- **Data / Services:** MySQL 8, Redis (cache, queue, sessions)

## Running with Docker

Docker runs the entire stack (React + Vite, Nginx + PHP-FPM, Reverb WebSockets, Queue worker, Scheduler, MySQL 8, and Redis) with one command—no manual PHP, MySQL, or Redis setup required.

### Local Development (same ports as local setup)

```bash
# 1. Build and start all services in the background
docker compose up -d --build

# 2. Run database migrations (first time, or after new migrations)
docker compose exec backend php artisan migrate
```

Open the app in your browser (use `localhost`, not `127.0.0.1`, so Sanctum cookies work):

- **Frontend:** http://localhost:5173
- **API:** http://localhost:8000 (health check: http://localhost:8000/up)
- **WebSockets (Reverb):** ws://localhost:8080 (health check: http://localhost:8080/up)

Useful Docker commands:

```bash
# View logs
docker compose logs -f

# Stop containers (keeps database data)
docker compose down

# Stop containers and wipe database/cache volumes
docker compose down -v

# Run backend tests (isolated SQLite test DB so your MySQL dev data stays intact)
docker compose exec -e DB_CONNECTION=sqlite -e DB_DATABASE=database/testing.sqlite -e CACHE_STORE=array -e SESSION_DRIVER=array -e QUEUE_CONNECTION=sync -e BROADCAST_CONNECTION=null backend php artisan test

# Run backend formatting check
docker compose exec backend ./vendor/bin/pint --test

# Run frontend lint, tests, and build inside the container
docker compose exec frontend npm run lint
docker compose exec frontend npm test
docker compose exec frontend npm run build
```

### Production Build

The production stack compiles the React app into static files, runs PHP-FPM with OPcache (no dev dependencies), and serves everything through a single Nginx entry point (frontend, `/api`, `/sanctum`, `/broadcasting`, `/storage`, and `/app` WebSockets on one domain).

```bash
# 1. Copy the Docker env template and fill in strong secrets + your domain
cp .env.docker.example .env.docker

# 2. Generate an APP_KEY if needed
docker compose -f docker-compose.prod.yml --env-file .env.docker run --rm --no-deps backend php artisan key:generate --show

# 3. Build and start the production stack
docker compose -f docker-compose.prod.yml --env-file .env.docker up -d --build

# 4. Run database migrations
docker compose -f docker-compose.prod.yml --env-file .env.docker exec backend php artisan migrate --force
```

---

## Local Prerequisites (Without Docker)

- PHP 8.3+ with `pdo_mysql`, `gd`, `mbstring`, `openssl`, `curl`, `intl`, `zip`, `bcmath`, `sodium`
- Composer 2.x
- Node.js 22+ and npm
- MySQL 8+ (for example via Laragon or Docker)
- Redis (for example via Laragon or Docker)

## First-Time Setup

### 1. Start MySQL and Redis

Create the local database (if using MySQL locally):

```sql
CREATE DATABASE IF NOT EXISTS movietogether CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Make sure Redis is running on `127.0.0.1:6379` (for example, start Redis in Laragon or run `docker run -d --name movietogether-redis -p 6379:6379 redis:7-alpine`).

### 2. Backend

```bash
cd backend
composer install
cp .env.example .env
php artisan key:generate
php artisan migrate
```

### 3. Frontend

```bash
cd frontend
npm install
cp .env.example .env
```

## Running Locally

Always use `localhost` (not `127.0.0.1` in the browser) so Sanctum session cookies match `localhost:5173` and `localhost:8000`.

Run these in separate terminals:

```bash
# Terminal 1: Laravel API server (http://localhost:8000)
cd backend
php artisan serve --host=localhost --port=8000

# Terminal 2: Laravel Reverb WebSocket server (ws://localhost:8080)
cd backend
php artisan reverb:start

# Terminal 3: Queue worker (when jobs are enabled)
cd backend
php artisan queue:work

# Terminal 4: Vite frontend dev server (http://localhost:5173)
cd frontend
npm run dev
```

## Tests, Lint, Formatting & Build

### Backend

```bash
cd backend
php artisan test
./vendor/bin/pint --test
./vendor/bin/pint        # auto-fix formatting
```

### Frontend

```bash
cd frontend
npm test                 # Vitest
npm run lint             # oxlint
npm run format:check     # Prettier check
npm run format           # Prettier fix
npm run build            # TypeScript check + Vite production build
```
