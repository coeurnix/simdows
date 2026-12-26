#!/bin/sh
# Serves the "app" folder to this computer only and opens it in your browser. Nothing is installed.
cd "$(dirname "$0")/app" 2>/dev/null || { echo 'The "app" folder is missing. Please unpack the whole ZIP file first.'; exit 1; }
PORT="${1:-8095}"; URL="http://localhost:$PORT/"
if python3 -c 1 >/dev/null 2>&1; then set -- python3 -m http.server "$PORT" --bind 127.0.0.1
elif ruby -run -rwebrick -e 1 >/dev/null 2>&1; then set -- ruby -run -e httpd . -p "$PORT" -b 127.0.0.1
elif command -v php >/dev/null 2>&1; then set -- php -S "localhost:$PORT"
else
  echo "This needs Python 3, Ruby or PHP, and none was found."
  echo "You can use Simdows without a download at https://simdows.coeurnix.workers.dev/app/"; exit 1
fi
echo; echo "  Simdows is running at $URL"; echo "  Keep this window open while you use it. Press Ctrl+C to stop."; echo
(sleep 1; if command -v open >/dev/null 2>&1; then open "$URL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"; fi) >/dev/null 2>&1 &
"$@" >/dev/null 2>&1 || { echo "  The server ended. Is port $PORT in use? Try: $0 8096"; exit 1; }
