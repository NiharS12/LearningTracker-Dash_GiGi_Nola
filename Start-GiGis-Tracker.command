#!/bin/bash
# Double-click this file to start GiGi's New Orleans Student Progress System.
# It starts the server, then opens the app in your browser automatically.
cd "$(dirname "$0")"

clear
cat <<'BANNER'

  ═══════════════════════════════════════════════════════
     🌟  GiGi's New Orleans Student Progress System  🌟
  ═══════════════════════════════════════════════════════

BANNER

if ! command -v node >/dev/null 2>&1; then
  echo "  Node.js isn't installed (or isn't on PATH)."
  echo "  Install it from https://nodejs.org and try again."
  echo
  read -r -p "  Press Enter to close..."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "  First-time setup: installing dependencies (one time only)..."
  echo
  npm install || { read -r -p "  Install failed. Press Enter to close..."; exit 1; }
  clear
fi

node server.js &
SERVER_PID=$!
trap 'echo; echo "  Stopping the tracker — goodbye! 👋"; kill $SERVER_PID 2>/dev/null' INT TERM EXIT

# Wait until the server answers, then open the app in the default browser.
for _ in $(seq 1 50); do
  if curl -s -o /dev/null "http://localhost:3000/login"; then break; fi
  sleep 0.2
done
open "http://localhost:3000"

echo
echo "  ✅ The app just opened in your browser (http://localhost:3000)."
echo "  📱 Other devices on this WiFi can use the Network address shown above."
echo "  ⛔ Leave this window open while the tracker is in use."
echo "     Press Ctrl+C (or close this window) to stop."
echo

wait $SERVER_PID
