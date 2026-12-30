#!/usr/bin/env sh
set -eu

cd /var/www/html

# Ensure Laravel writable directories exist
mkdir -p \
    storage/framework/cache/data \
    storage/framework/sessions \
    storage/framework/views \
    storage/logs \
    storage/app/public \
    bootstrap/cache

# When running as root (e.g. php-fpm master), ensure www-data owns writable paths
if [ "$(id -u)" = "0" ]; then
    chown -R www-data:www-data storage bootstrap/cache
fi

# In local development, only the primary backend container installs vendor/ and prepares .env
if [ "${DOCKER_BOOTSTRAP:-false}" = "true" ]; then
    if [ ! -f vendor/autoload.php ]; then
        echo "[entrypoint] Installing Composer dependencies..."
        composer install --no-interaction --prefer-dist
    fi

    if [ ! -f .env ] && [ -f .env.example ]; then
        echo "[entrypoint] Creating backend/.env from .env.example..."
        cp .env.example .env
    fi

    # Generate APP_KEY only if not provided via environment and missing/empty in .env
    if [ -z "${APP_KEY:-}" ] && [ -f .env ] && ! grep -Eq '^APP_KEY=.+' .env; then
        echo "[entrypoint] Generating APP_KEY..."
        php artisan key:generate --force --no-interaction
    fi

    # Ensure public/storage relative symlink exists for uploaded avatars
    if [ ! -e public/storage ] && [ ! -L public/storage ]; then
        php artisan storage:link --relative --no-interaction || true
    fi
fi

# In production web/backend startup, ensure storage link exists
if [ "${APP_ENV:-local}" = "production" ] && [ "${1:-}" = "php-fpm" ]; then
    if [ ! -e public/storage ] && [ ! -L public/storage ]; then
        php artisan storage:link --relative --no-interaction || true
    fi
fi

exec "$@"
