# Operations guide

How the shop keeps its data safe and what to do when something goes wrong.

## What protects the data
| Layer | What it does |
|---|---|
| **Cloud copy** (Firestore, project `store-1f3d0`) | Customers, orders, catalog, settings, owner/manager login hashes and product photos are mirrored automatically. It only adds or updates; it never deletes. |
| **Reset protection** | If this server starts with an empty shop while the cloud has data, cloud syncing is **paused** so the empty shop cannot overwrite the cloud. |
| **Verified backups** | Compressed + SHA-256 checked, test-restored after every run, saved on disk and in the cloud. |
| **E-mail queue** | Failed e-mails are kept and retried (1 min up to 32 min, 6 tries). |
| **Crash-loop guard** | After 3 quick restarts / bad endings the app starts in **safe mode** (no background jobs) until the owner clears it. |
| **Operations Center** | Owner Hub → Operations Center. 12 specialists + a manager report problems and offer actions. |

Permission levels: **READ** (look only), **SAFE** (reversible, automatic or one tap), **APPROVAL** (owner types a word). Agents never get free database or shell access.

## If the host wiped the disk (customers say "account not found")
1. Sign in as owner (default login if your own was lost) → Operations Center. It shows **Possible data loss** and "cloud copy paused".
2. Open **Restore and overwrite** → choose *The cloud copy (latest)* (or a backup file) → **Preview**.
3. Tick catalog/settings/passwords if offered, type `RESTORE`, press **Restore**.
4. Restore only **adds** missing customers and orders (no duplicates, nothing deleted). Catalog/settings come back only if this shop's copy is older. Passwords come back only if the current ones are the built-in/environment defaults.
5. Cloud sync resumes by itself. Run **Back up now** and check the data check shows no errors.

Do **not** press "overwrite the cloud copy" unless you really mean it (type `OVERWRITE`).

## Environment variables (AI Studio → Secrets)
| Name | Purpose |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Service-account JSON for the cloud copy. Required for the cloud mirror. |
| `FIREBASE_STORAGE_BUCKET` | Optional. Photos go to Firebase Storage if set (needs the Blaze plan). |
| `OWNER_PASSWORD`, `SERVICE_PASSKEY` | Recommended: logins that survive a wipe. |
| `SMTP_USER`, `SMTP_PASS` | E-mail sending (Gmail needs an App Password). |
| `OPS_AUTO_RESTORE_EMPTY` | `true` = restore automatically when the server starts empty. Default off (restore needs approval). |
| `OPS_DURABLE_DIR` | Use a folder instead of Firestore (must be on a persistent disk, outside the data folder). |
| `OPS_DURABLE_DISABLE` | `1` turns the cloud mirror off. |
| `SENTRY_DSN` | Optional error reporting. |

## Rollback
Everything is additive. To switch the system off set `OPS_DURABLE_DISABLE=1`; to go back to the previous version, revert the merge commit on `main`. Cloud data is never deleted by the app.

## Tests (run before any release)
```
node scripts/test_ops.mjs
node_modules/.bin/tsx scripts/test_ops_stage3.mjs   # …stage4, stage5, stage6, stage7
node scripts/rehearsal_wipe_restore.mjs             # full wipe + restore against a real server (~3 min)
```
What these prove: our logic, with a folder or in-memory stand-in for the cloud. What only the live site can prove: the real Firestore restore, real Gmail, and the phone layout.

## Repair agents and the Login Sentinel

The Operations Center now has a **Repair agents** panel and a **Live** feed. Each agent has one job, checks on a timer, fixes what is SAFE by itself, then re-checks to prove the fix worked. After 3 failed fixes it stops and shows "Needs you".

| Agent | Looks after | Fixes by itself |
|---|---|---|
| Login Sentinel (24/7, every 30 s) | customer accounts, owner/manager login | adds missing customers/orders back and restores the real owner/manager login from the cloud copy |
| Photo Repair | product/logo/sale photos | fetches missing photos from the cloud |
| Cloud Sync Repair | the cloud copy | retries a failed sync |
| Backup Repair | daily backup | makes a verified backup if older than 26 h |
| Email Repair | e-mails | re-queues failed e-mails |
| Cache & Temp Cleaner | leftover .tmp files | removes them |
| Data File Repair | store.json, customers_orders.json, credentials.json | writes them back from memory |
| Bug & Error Watcher, Memory Keeper, Disk Space Watcher | errors, memory, disk | report only (code bugs cannot be rewritten automatically) |

The sentinel also runs immediately when a customer gets "Account not found" or the owner login fails. It is add-only and never deletes or overwrites newer data. Switch it off with `OPS_SENTINEL=off`. Agents never delete shop records, change prices/orders or run shell commands (see `src/ops/permissions.ts`). Tests: `scripts/test_ops_stage9.mjs`, `scripts/rehearsal_sentinel.mjs`.

## Recycle bin

When the owner deletes a product, a group, or uses "delete all" (or a catalog restore replaces the catalog), the deleted things are first saved in `data/trash.json` and in the cloud copy (collection `trash`), then removed from the shop. Operations Center → **Recycle bin** lists them with **Recover** (adds back, never overwrites or duplicates) and **Delete forever** (owner must type `DELETE`; the content is erased locally and in the cloud, only a small "deleted forever" note stays). Nothing is ever emptied automatically. Photos of items in the bin stay on disk. The **Recycle Bin Guard** agent keeps the cloud copy in step and rebuilds the bin from the cloud after a disk wipe. Photo files already uploaded to the cloud are not erased by "Delete forever" (they may be shared with other products). Tests: `scripts/test_ops_stage10.mjs`, `scripts/rehearsal_recycle.mjs`.

## Problem Solver (advanced agent)

Rule-based, not an AI: every minute it (1) wakes an agent that stopped checking, (2) detects an agent whose fix failed twice in a row, stops the endless retrying and tells the owner the likely reason and what to check, (3) reads the error log and, when the same error repeats 5+ times in 30 minutes, names the likely cause in plain words (disk full, network, rejected key, Firebase quota, corrupted file, memory). It never changes shop data.

Login Sentinel note: the cloud copy keeps every customer record it ever saw. Old duplicates (same phone or username as an existing customer) can never be restored, so the sentinel compares who is really missing, not record counts.

## Safe mode, redeploys and stronger agents

Hosts such as AI Studio stop the app on every redeploy without a clean shutdown. That used to look like a crash loop and switched on SAFE MODE, which paused sync, backups, e-mail and all agents. Now: a forced stop only counts as a crash if a real crash was recorded (2 needed in 10 minutes; 5 pure forced stops are still treated as a loop). Safe mode only pauses cloud sync, backups and the e-mail worker; every other agent keeps working. The **Safe Mode Keeper** ends a false safe mode after ~45 s when the current run had no crash. Agents re-check a problem every 30 s (not every 10 min), an agent can have a stronger second fix, Data File Repair also detects empty/damaged files, Photo Repair also re-fetches 0-byte photos, and every check appears in the Live feed. Tests: `scripts/test_ops_stage9.mjs` (35), `scripts/rehearsal_redeploy.mjs`.

## Incident log, runbooks, restore drill

- **Incident log:** every problem an agent meets is written up (what, when, steps tried, how it ended: fixed automatically / cleared by itself / resolved after owner). Shown in Operations Center → Incident log and kept in `recovery-history.jsonl`. API: `GET /api/ops/incidents`.
- **Runbooks:** every agent has plain steps for the owner; they appear on its card while it needs you.
- **Never gives up for good:** after 3 failed fixes an agent reports to the owner, then tries again every 10 minutes.
- **Restore Drill agent:** weekly it downloads the newest backup from the CLOUD, unpacks it in a temp folder, checks counts and fields and compares with the live shop. A failed drill is reported. Tests: `scripts/test_ops_stage11.mjs`.

## Login guard: protect first, restore second

Root cause of "the owner id/password goes back to default and customers vanish": a login change or a new customer only reached the cloud copy minutes later, so a host restart seconds after the change lost it. Now:
- Changing the owner/manager login or registering a customer pushes to the cloud immediately (`pushNow`), then reads the login back from the cloud as proof.
- Other changes sync after 3 seconds (was 10).
- The Login Sentinel also checks the other direction: anything this server holds that is not in the cloud (login, customers) is flagged after 45 s and saved. Then it restores if something is missing.
- **Reality Checker** agent visits the shop over HTTP every 2 minutes like a customer (home page, product data, one real photo).
Tests: `scripts/test_ops_stage9.mjs` (46), `scripts/rehearsal_login_guard.mjs` (fails on the previous code, passes now).

## Restarts: crash vs. host stop (Restart Analyst)

"Restarts after a bad end (24 h)" used to count every start that followed a forced stop. On AI Studio every redeploy or pull stops the app without a clean shutdown, so this counter climbed even when nothing was wrong, and no agent could "fix" a history counter.

- A **real crash** (an error the app recorded) is counted separately from a **host stop** (the host stopping the app).
- The health check warns only on 2 or more real crashes in 24 h. Host stops are shown as normal.
- SIGHUP and SIGUSR2 are treated as planned stops (clean shutdown).
- The **Restart Analyst** repair agent explains a real crash in plain words (for example "the disk is full") and says when the cause is unknown.

## Adding a Gmail as the reset / backup e-mail (Mail Setup Inspector)

Owner Hub → ID, Pass & Reset Email → Reset Email. The owner types the real Gmail address and the real 16-letter Google App Password (nothing is suggested or pre-filled).

1. The server checks the input, finds Google's mail server (DNS), opens a secure connection (port 587, then 465), **really logs in** with the code, and sends one test message to the Gmail itself. A % bar and a step list show where it is.
2. Only when every step passes is the Gmail saved as the Reset Email and as the sender. A fresh backup is then sent to it. Password-reset codes and the daily backup use this account.
3. When a step fails nothing is changed and the inspector says which step failed, why, and what to do (code rejected, normal password typed, 2-Step Verification off, Google security block, too many attempts, daily limit, network blocked). A network problem is never blamed on the code.
4. The account is saved with the owner login (three copies + the cloud copy), so a restart does not lose it. It is never sent to browsers or put in a backup file.
5. Limits: one check at a time, 6 tries per 10 minutes. Non-Gmail addresses can still use the old "verification code by e-mail" way.

## Hardening and speed (what changed and why)

Security
- **The reset Gmail is private.** The visitors' copy of the settings no longer contains `recoveryEmail`; only a signed-in owner gets it. A general settings update can never replace it (a stale phone cannot undo a new reset e-mail). Connecting a Gmail changes the reset e-mail; the public shop contact e-mail changes with it only when it was the very same old address (an address the owner chose himself is never touched).
- **Codes.** Codes are never written to the server log. Codes that change the shop logins need an owner sign-in. At most 6 codes an hour per person (12 for the whole shop), and at most 8 wrong or code-less guesses per person (30 for the shop) per hour.
- **Cross-site guard.** A change that arrives with only the sign-in cookie from another website is refused (the app's own pages and the Authorization header are not affected).
- **Small bodies on public routes** (login, register, codes: 100 KB). The owner can still send big catalogs and backups.
- **Cloud Link Guard** (repair agent): if the cloud copy system never connected 4 minutes after start (for example an AI Studio edit removed `durableP.then`), the Operations Center says so instead of waiting forever.
- **Backup size guard**: a daily backup too big for Gmail (about 17 MB) is reported clearly; the cloud copy is not affected.

Speed
- Big answers (the catalog) and the built app files are gzipped; app files with a hash in their name are cached for a year; `index.html` is always re-checked.
- A hidden browser tab no longer polls every 4 seconds.
- The owner and manager windows are one separate file that only signed-in staff download.

Not changed on purpose: customer login with only a phone number (the owner's decision), and the return-policy choices (need the owner's business decision).

## Head Agent ("Fix everything") — branch feat/head-agent, not on main yet

A button at the top of the Operations Center. Press it and the Head Agent works through 7 steps with a live percentage ring: look at every card, wake all repair agents (forced check + safe fix), copy everything to the cloud (and wait until that copy has really finished once), make a fresh backup, test-restore it (a drill, never touches the live shop), look again, and write a report.

- Safe actions only (permission `head.run` = SAFE). It never deletes shop records, never overwrites the cloud copy, never runs shell commands.
- What it cannot fix is explained in plain words (why, what to do). "Copy report for Claude" gives a text with no passwords, no e-mail addresses and no 16-letter codes.
- Routes (owner only): POST /api/ops/head/run, GET /api/ops/head/:id, GET /api/ops/head/latest.
- Tests: scripts/test_ops_stage14.mjs (21), scripts/rehearsal_head_agent.mjs (12, real server).

### Head Agent: bottom button and the nightly run
- A second "Fix everything" button sits at the bottom of the Operations Center (it shows the percentage while it works) and controls the same run.
- If nobody presses it, the Head Agent runs by itself once a night, 02:00 to 05:00 shop time (`OPS_TIMEZONE`, default Asia/Kathmandu; `OPS_NIGHT_START_HOUR` / `OPS_NIGHT_END_HOUR`; `OPS_NIGHTLY=off` turns it off). It checks every 10 minutes.
- Catch-up: if the app slept through the night (hosts stop idle apps), the last run is older than 30 hours and the app has been awake 3 minutes, it runs then.
- The time of the last run is kept in the cloud copy (meta/head-last), so a restart that wipes the server disk does not repeat it. A run the owner pressed counts too.
- A night run that leaves something for the owner sends ONE e-mail a day to the reset e-mail, with the plain explanation. The owner's own button never sends mail.
- Tests: scripts/test_ops_stage15.mjs (15), scripts/rehearsal_head_night.mjs (4, real server).


## E-mail identity: shop name in every mail, and the old address removed (E-mail identity)

- Every mail reads the CURRENT shop name when it is made (subjects, the heading in the code mail, the backup subject and file name, the night-check subject, the Gmail-connected test mail). Nothing carries a copied name any more. Change the shop name in settings and the next mail has it; mail still waiting in the queue is renamed too (`src/ops/mailIdentity.ts`).
- The "From" is `"Shop name" <connected Gmail>`. A Gmail connected with its App Password always wins over the old `SMTP_FROM` / `SMTP_USER` Secrets. Google itself only lets a Gmail send as itself, so the sender ADDRESS is the connected Gmail; the NAME is the shop name.
- Changing the reset e-mail goes through one function (`changeResetEmail`). It removes the old address from the private setting, the public contact e-mail (when it was the same address), the three credential copies and the cloud copy, waiting mail (moved to the new address), "bounced" marks, unused codes and reset tokens, and the `.bak` copy of the shop file. With the Gmail connect flow the old saved sender login is replaced as well.
- Changing the reset e-mail by the old verification-code flow changes only WHERE mail goes. The answer then says plainly that mail is still sent from the old sender until the new Gmail is connected with its App Password.
- If `SMTP_USER`, `SMTP_PASS` or `SMTP_FROM` still exist in AI Studio Secrets they are ignored once a Gmail is connected; delete them anyway so the old account is not used if the saved login is ever removed.
- No old address is hard-coded any more (credential defaults, starter catalog, welcome page, push subject, seed file). A fresh server starts with an empty reset e-mail; use `OWNER_PASSWORD` or the Gmail connect to set it.
- History that was already written (old backup e-mails in the owner's inbox, older cloud history snapshots, git history) is not rewritten.

## Operations Center layout (four tabs)

The Operations Center is split into four tabs so nothing is a long scroll. A red or amber dot on a tab means something in it needs a look. The last tab you used is remembered for the session.

- **Overview**: Operations Manager status, the Head Agent (Fix everything), the nine "At a glance" tiles (tap a tile to jump to its details) and Quick actions in two groups (Backups; Check and repair).
- **Agents**: the live pulse, the Repair agents (details folded under each agent), the Live feed, the Incident log and the 12 specialists.
- **Backups**: Recycle bin, Restore and overwrite (Step 1 choose, Step 2 preview, Step 3 type RESTORE), Backups and storage, Recovery history.
- **Health**: Health checks (problems first), E-mail delivery, Crashes and errors, Security alerts, Speed and server.

Nothing was removed: every button, check and list from the old single page is still there. The "Fix everything" bar stays at the bottom on every tab.

## Android integration: it updates itself (live scan)

The Android Integration documents (Owner Hub > Android Integration) are no longer only a hand-written list. Every time they are asked for, the server reads its own code (`src/integration/liveScan.ts`):

- **Endpoints:** every `app.get/post/put/delete/patch(...)` in `server.ts` and `src/**`, with who may call it (owner / service / signed-in / public-or-checked-inside), the body and query field names, and the answer codes the handler can give.
- **Screens:** every file in `src/components`.
- **Data shape:** field names and types of customers, orders, settings and catalog as they really are now (never values; names that look like passwords, hashes, tokens or codes are left out).
- **Repair agents:** asked from the running server.

What the scan finds and nobody wrote up yet is marked **auto-discovered** (Features and Pages tabs) and is also merged into the OpenAPI file. A written description whose endpoint no longer exists is reported as stale. The update check (`/diff`, the manifest checksum) now includes the scan, so a native app learns when anything changed. It re-reads only when a source file changed (cached by file size and time), and the screen re-reads every 30 seconds while open.

Two honest numbers on the Overview tab: **Found in code** (everything the scan sees, 100% by construction) and **Written up** (how many endpoints also have a hand-written description; today about 13%). To raise it, add the endpoint to `src/integration/registry.ts`; nothing else needs editing. New endpoints are never missing from the list just because nobody wrote a description.

Limits: the scan reads source text, so a route registered in an unusual way (a path built from a variable, or loaded from another package) is not seen. Who may call a route is read from the guard written on the route line; a check made inside the handler shows as "public-or-checked-inside".

## Customer messages (inbox) and Out of stock / Restock

- Messages are kept on the customer's account on the server (not in the browser). A signed-in customer sees them on any device, also after clearing the site. Nobody else gets them. A visitor who is not signed in gets nothing; the messages wait until the next login. **Deleted by themselves after 7 days** (checked every hour), newest 50 per customer.
- Kinds: order accepted, order delivered, out of stock, back in stock. Each event is sent once.
- Manager Hub: every order has a ⋮ button (also in the order details). "Out of stock" asks to confirm, then the order is declined with the reason `out_of_stock`, moves to the **Stock pending** tile, the product is marked out of stock in the shop, and the customer gets the apology. "Restock" (shown instead once the product is out) puts the product back and sends each waiting customer ONE message with the product code asking them to order again.
- Allowed on new, accepted and on-the-way orders (not on finished ones). Owner and manager only. The order notes record who pressed it and when.
- Server calls: `POST /api/stock/out-of-stock {orderId, productIds}`, `POST /api/stock/restock {productId}`, `POST /api/messages/read {ids}`.
- Tests: `scripts/test_ops_stage18.mjs`, `scripts/rehearsal_messages.mjs`, `scripts/rehearsal_stock.mjs`.

## Report a problem

- Customer: 3-line menu > My Account > **⚠️ Report a problem**. A 3-line box and a Send button. Needs a signed-in customer; 3 to 600 letters; at most 5 per hour per customer.
- Owner: the **💬** button at the top of the Owner Hub header (red number = new). It lists every report as a message with a blank default profile picture on the right. The owner never sees a name, phone number or account number, and cannot change or delete anything there (read only).
- Server: `POST /api/reports` (customer), `GET /api/reports` (owner only). Reports are **deleted by themselves after 24 hours** (checked every 10 minutes and whenever the owner opens the list); newest 200 kept; copied to the cloud backup. Test: `scripts/rehearsal_reports.mjs`.
- The 💬 list has three buttons: **Latest**, **Oldest** and **Common**. Common uses a small "common problem finder" (`src/server/reportGroups.ts`): it compares the important words of each report (plain keyword matching on the server, no outside AI service), puts reports about the same problem together and shows the biggest group on top with a "Same problem · N reports" label. It can miss reports that describe one problem in totally different words. Test: `scripts/test_ops_stage19.mjs`.

## Orders that delete themselves

Finished orders go by themselves (checked every hour and whenever the app syncs): **cancelled** and **Not accepted** (declined) orders are deleted 24 hours after they finish, for the customer and the manager alike. **Completed** orders leave the manager / owner list 24 hours after delivery (the server stops sending them), stay in the customer's list for **7 days**, then are deleted. A delivered order's sale is saved in the sales record the moment it is delivered, so Total Sales and Sales insights do not drop when the manager's list drops the order. Never deleted: new, pending, accepted / on the way, and **Stock pending** (the 24 hours start only after Restock). Returned orders are not touched. Rules live in `src/server/orderExpiry.ts`; tests: `scripts/test_ops_stage20.mjs`, `scripts/test_order_visibility.mjs`, `scripts/rehearsal_order_visibility.mjs`.
Before a completed order is deleted, its amount and date are saved as one small line in the sales ledger (`src/server/salesLedger.ts`, `GET /api/sales/ledger`, owner only, copied to the cloud backup). Total Sales = completed orders still in the list + the ledger, so it stays right after the deletion. Sales deleted before this was added cannot be recovered. Test: `scripts/test_ops_stage21.mjs`.

## Refresh keeps you where you are

The app remembers the screen (shop, Owner Hub or Manager Hub) in `np_screen_v1` (and the hub in `np_active_portal_v1`). After a refresh it shows "Opening your page…" while the server confirms the login (`/api/auth/session`), then returns to the same hub. If the login is gone or expired, it goes to the welcome screen and forgets the screen. Logging out clears it. A login lasts 7 days (server session and cookie). If the server cannot be reached for a few seconds the welcome screen shows, but the saved screen is kept for the next refresh. Test: `scripts/rehearsal_refresh.mjs` (real server + the real app in a browser).

Inside the hub the spot is remembered too (`src/utils/viewState.ts`, kept in the browser tab as `np_view_*`): shop category, subcategory, gender, search text and "show more" length; Manager Hub tab (All / Pending / Completed / Not accepted / Stock pending) and search; Owner Hub search, category, gender, subcategory and sales range; and how far down the page you were (per hub). It is forgotten on logout or when the login is gone. Not remembered on purpose: open pop-ups and forms (an unfinished order form, upload form or sign-in box start closed after a refresh).

## Devices and managers
- One login can be signed in on 2 devices at a time (each customer account, and the owner). A 3rd sign-in signs out the oldest device, which shows "You were signed out".
- Managers share one passkey and up to 20 devices can be signed in at once (the 21st signs out the oldest). Change the numbers with `OWNER_MAX_DEVICES`, `CUSTOMER_MAX_DEVICES`, `MANAGER_MAX_DEVICES`.
- Every change is pushed live to all open phones. A manager can only move an order forward (pending > accepted > out for delivery > completed), so a late tap from a slow phone never undoes another manager's work.
- Tests: `scripts/test_session_limits.mjs`, `scripts/rehearsal_devices_managers.mjs`.

## Integration keys (apps that run the shop without the password)
- Owner Hub > Android Integration > Android API Key makes a key (`int_...`). It is shown once. Choose the role (Manager or Owner) and when it expires (30 days, 90 days or 1 year).
- A key works as a session with that role on the shop's own routes (send it as `X-Integration-Key: <key>` or `Authorization: Bearer <key>`).
- A key can NOT sign in, change passwords or recovery, restore, reset, or make or revoke keys. Those need a real owner sign-in.
- Older keys, including the automatic "master" key in `data/bootstrap_android_key.txt`, only read the discovery pages and cannot run the shop. Revoke the master key if you do not use it.
- Every change a key makes is in the audit log (Android Integration > Audit); plain reads are logged at most once a minute per key. Revoking a key stops it at once.
- Tests: `node scripts/rehearsal_api_keys.mjs`.
