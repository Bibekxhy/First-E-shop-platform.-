#!/usr/bin/env bash
# Asks the live shop two simple questions (read-only, like any visitor). Prints what it saw and writes the result for the alert step.
#   usage: SHOP_URL=https://... bash scripts/ci/uptime_check.sh      (writes RESULT=up|down|skipped and DETAIL=... to $GITHUB_OUTPUT if set)
# exit code: 0 = up or skipped, 1 = down (or SHOP_URL is wrong)
out() { [ -n "${GITHUB_OUTPUT:-}" ] && printf '%s\n' "$1" >> "$GITHUB_OUTPUT"; return 0; }
if [ -z "${SHOP_URL:-}" ]; then
  echo "::notice::SHOP_URL is not set yet, so nothing was checked. Add it under Settings > Secrets and variables > Actions > Variables."
  out "result=skipped"; exit 0
fi
url="${SHOP_URL%/}"
case "$url" in
  https://*) ;;
  http://127.0.0.1:*) [ "${UPTIME_TEST:-}" = "1" ] || { echo "::error::SHOP_URL must start with https:// (it is: $url)"; out "result=down"; out "detail=SHOP_URL is not a valid https address: $url"; exit 1; } ;; # local fake server, tests only
  *) echo "::error::SHOP_URL must start with https:// (it is: $url)"; out "result=down"; out "detail=SHOP_URL is not a valid https address: $url"; exit 1 ;;
esac
if printf '%s' "$url" | grep -q '[[:space:]]'; then echo "::error::SHOP_URL must not contain spaces"; out "result=down"; out "detail=SHOP_URL contains spaces"; exit 1; fi

tmp="${RUNNER_TEMP:-/tmp}"
# one retry after 30 seconds (UPTIME_RETRY_WAIT for tests), so a single hiccup or a cold start does not raise the alarm
ask() { curl -sS --max-time 25 -o "$2" -w '%{http_code} %{time_total}' "$1" 2>&1; }
ok=0
for try in 1 2; do
  h=$(ask "$url/api/health" "$tmp/health.json") || h="curl-failed"
  p=$(ask "$url/" "$tmp/page.html") || p="curl-failed"
  hc=${h%% *}; pc=${p%% *}
  echo "try $try: /api/health -> $h | / -> $p"
  if [ "$hc" = "200" ] && grep -q '"status":"ok"' "$tmp/health.json" && [ "$pc" = "200" ] && grep -qi '<div id="root"' "$tmp/page.html"; then ok=1; break; fi
  [ "$try" = "1" ] && sleep "${UPTIME_RETRY_WAIT:-30}"
done
if [ "$ok" != "1" ]; then
  echo "::error::The live shop did not answer correctly. /api/health: $h  |  home page: $p"
  head -c 300 "$tmp/health.json" 2>/dev/null || true
  out "result=down"; out "detail=/api/health answered: ${h//$'\n'/ }  |  home page answered: ${p//$'\n'/ }"
  exit 1
fi
ms=$(printf '%s' "$h" | awk '{printf "%d", $2*1000}')
[ "$ms" -gt 5000 ] && echo "::warning::The shop answered, but slowly (${ms} ms for /api/health)."
echo "The shop is up."
out "result=up"
