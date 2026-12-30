#!/usr/bin/env bash
set -euo pipefail

# Start PulseAudio in daemon mode with a virtual null sink for Chromium audio capture
rm -rf /tmp/pulse-socket /tmp/pulse-runtime
mkdir -p /tmp/pulse-runtime
export XDG_RUNTIME_DIR=/tmp/pulse-runtime

pulseaudio --daemonize=yes --exit-idle-time=-1 --disallow-exit --system=false \
  --load="module-native-protocol-unix auth-anonymous=1 socket=/tmp/pulse-socket" \
  --load="module-null-sink sink_name=movietogether_sink sink_properties=device.description=MovieTogether" \
  --log-target=stderr 2>/dev/null || true

# Set default sink so Chromium routes all audio into movietogether_sink.monitor
PULSE_SERVER=unix:/tmp/pulse-socket pactl set-default-sink movietogether_sink 2>/dev/null || true

# Start Xvfb virtual display (1920x1080 max screen so both 720p and 1080p viewports fit cleanly)
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 1920x1080x24 -ac +extension GLX +render -noreset &
XVFB_PID=$!

# Wait briefly for Xvfb socket
for _ in $(seq 1 20); do
  if [ -S /tmp/.X11-unix/X99 ]; then
    break
  fi
  sleep 0.2
done

cleanup() {
  kill "$XVFB_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

exec "$@"
