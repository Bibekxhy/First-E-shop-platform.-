#!/usr/bin/env bash
# Turns the check result into ONE GitHub issue (GitHub then notifies the repository owner by e-mail / the GitHub phone app).
#   down  -> open the issue "Shop is DOWN" (or add a comment to the one that is already open, so there is never a pile of copies)
#   up    -> if that issue is open, write "back up" on it and close it
#   usage: RESULT=up|down|skipped DETAIL=... SHOP_URL=... REPO=owner/name OWNER=owner RUN_URL=... GH_TOKEN=... bash scripts/ci/uptime_alert.sh
# `gh` can be replaced for tests with GH_BIN.
GH="${GH_BIN:-gh}"; LABEL="shop-down"; TITLE="Shop is DOWN (automatic uptime check)"
[ "${RESULT:-skipped}" = "skipped" ] && { echo "Nothing was checked, so no alert."; exit 0; }
now="$(date -u '+%Y-%m-%d %H:%M UTC')"
"$GH" label create "$LABEL" --repo "$REPO" --color B60205 --description "Opened by the uptime check while the live shop does not answer" >/dev/null 2>&1 || true
open_no=$("$GH" issue list --repo "$REPO" --label "$LABEL" --state open --json number --jq '.[0].number' 2>/dev/null || true)
if [ "$RESULT" = "down" ]; then
  body="The automatic check could not reach the live shop at **${now}**.

- Address checked: ${SHOP_URL}
- What it saw: ${DETAIL:-no details}
- Check run: ${RUN_URL:-n/a}

**What to do:** open the shop in a browser. If it does not load, look at the hosting (Google AI Studio / Cloud Run) for a failed deploy or a stopped service and redeploy the last working version. If it loads fine, the check may have had a network problem: this issue closes itself when the next check succeeds.

(This is a safety net that runs about every 15 minutes. It never signs in and changes nothing in the shop.)"
  if [ -z "$open_no" ] || [ "$open_no" = "null" ]; then
    "$GH" issue create --repo "$REPO" --title "$TITLE" --label "$LABEL" --assignee "${OWNER:-}" --body "$body" || "$GH" issue create --repo "$REPO" --title "$TITLE" --label "$LABEL" --body "$body" || echo "::warning::Could not open the alert issue (are Issues switched off for this repository?)"
  else
    "$GH" issue comment "$open_no" --repo "$REPO" --body "Still down at **${now}**. What it saw: ${DETAIL:-no details}" || true
    echo "Alert issue #$open_no is already open; added a comment."
  fi
else
  if [ -n "$open_no" ] && [ "$open_no" != "null" ]; then
    "$GH" issue comment "$open_no" --repo "$REPO" --body "The shop answered correctly again at **${now}**. Closing this alert." || true
    "$GH" issue close "$open_no" --repo "$REPO" || true
    echo "The shop is back: closed alert issue #$open_no."
  else
    echo "The shop is up and there is no open alert."
  fi
fi
exit 0
