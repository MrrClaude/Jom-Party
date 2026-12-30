FROM mcr.microsoft.com/playwright:v1.52.0-noble

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    PULSE_SERVER=unix:/tmp/pulse-socket \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ffmpeg \
    pulseaudio \
    xvfb \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY remote-browser/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY remote-browser/src ./src
COPY remote-browser/entrypoint.sh /usr/local/bin/remote-browser-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/remote-browser-entrypoint.sh \
    && chmod +x /usr/local/bin/remote-browser-entrypoint.sh

EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=5 \
    CMD curl -fsS http://127.0.0.1:4000/health || exit 1

ENTRYPOINT ["/usr/local/bin/remote-browser-entrypoint.sh"]
CMD ["node", "src/server.js"]
