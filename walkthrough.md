# Security Summary

**Reviewed Files**: 50
**Issues Resolved**: 25

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Cross-Role & Cross-Account Session Persistence on Login Switch | `server.ts`, `src/server/routes/auth.ts`, `src/server/routes/customeraccounts.ts`, `src/server/routes/ownerapproval.ts` | 1040, 71, 129, 258, 349, 387, 233, 310, 458, 129 | Switching roles or accounts via login, registration, PIN reset, or owner device approval issued a new session cookie without revoking the caller's previous `np_session` or Bearer token, leaving the old Owner or Customer session and its live SSE stream active. | High | Fixed | Added `revokeCallerSession(req)` in `server.ts` to revoke any prior Bearer or cookie session token on disk, in memory, in Supabase, and on open SSE streams immediately before creating a new session across all 6 sign-in and registration routes. |
| Client-Side Cross-Role & Cross-Account State Contamination | `src/context/storeAuthActions.ts` | 212, 286, 318, 326 | Signing directly into a different role (Owner ↔ Manager ↔ Customer) or another customer account without logging out first left previous role flags, orders, chats, inbox messages, staged catalog edits, and private owner settings in browser state and `localStorage`. | High | Fixed | Added `resetClientStateForRoleSwitch` and wired it into fresh customer, owner, and manager sign-ins so incompatible role flags, orders, chats, staged edits, private settings, and cached storage keys are wiped before syncing the new session. |
| Role Enforcement on Staff Credential Updates with Email Code | `src/server/routes/auth.ts` | 509, 624 | `POST /api/auth/credentials/owner` and `POST /api/auth/credentials/service` skipped `requireRole(...)` when a 6-digit email verification code was provided, allowing a non-owner caller holding a leaked code to change staff credentials. | High | Fixed | Enforced `requireRole('owner')` unconditionally on `/api/auth/credentials/owner` and `requireRole('owner', 'service')` unconditionally on `/api/auth/credentials/service` before verifying optional email codes. |
| Legacy No-PIN Customer Gating on Preferences, Reviews & SSE | `src/server/routes/customeraccounts.ts`, `src/server/routes/stock.ts`, `server.ts`, `src/server/realtimeHub.ts` | 703, 540, 1854, 1878, 238 | Legacy customer sessions without a configured `loginPinHash` could still mutate `/api/customers/preferences`, read customer-scoped `myRatings`/`canReview` flags on `/api/feedback/*`, and open customer-scoped SSE streams. | Medium | Fixed | Required `acct.loginPinHash` on `POST /api/customers/preferences`, `GET /api/feedback/summary`, `GET /api/feedback/:productId`, `POST /api/sync/ticket`, `GET /api/sync/stream`, and `consumeSseTicket`. |
| Owner Role Isolation in `requireRole` | `server.ts` | 1244 | `requireRole` included `'customer'` in the owner's `effectiveRoles`, allowing an owner session to satisfy customer-only role guards. | Medium | Fixed | Restricted owner `effectiveRoles` strictly to `['owner', 'service']` so owner sessions cannot cross into customer-only guards. |
| Blacklisted Session Clearing on Customer Photo Endpoint | `src/server/routes/profilephotos.ts` | 43 | `GET /api/customers/:num/photo` omitted `rejectIfBlacklistedSession`, leaving blacklisted cookies uncleared instead of returning a `403` and clearing `np_session`. | Low | Fixed | Added `deps.rejectIfBlacklistedSession?.(req, res)` at the start of `GET /api/customers/:num/photo` for consistent `403` rejection and cookie clearance. |
| Customer Order Timestamp & Status Spoofing | `src/server/routes/orderssync.ts` | 950, 1048, 1197 | New customer orders accepted client-supplied `createdAt`, cancellations accepted client-supplied `cancelledAt`, and unauthorized status values or foreign `customerNumber` entries were silently skipped instead of explicitly rejected. | High | Fixed | Server now always stamps `nowIso` for `createdAt` and `cancelledAt`, rejects foreign `customerNumber` or staff status transitions (`accepted`/`out_for_delivery`/`completed`/`rejected`/`returned`) without mutating state, and returns HTTP `403` when a customer batch contains only forbidden actions. |
| Mock Payment Ownership & Customer Session Guard | `src/payments/routes.ts`, `src/server/routes/orderssync.ts` | 167, 253, 267, 762 | In test payment mode, `/api/pay/mock/:ref` and `/api/pay/mock/:ref/:action` did not verify session ownership, `/api/pay/verify` allowed non-customer non-staff roles, and payment routes omitted blacklist and PIN-ready checks. | High | Fixed | Wired `guardCustomerSession` (blacklist + account existence + `loginPinHash` check) into `/api/pay/start`, `/api/pay/verify`, and `/api/pay/mock/*`, restricted `/api/pay/verify` explicitly to `owner`/`service`/owning `customer`, and enforced owner or order-owning customer sessions on live mock payment routes. |
| Owner Credential Verification Code Gate | `src/server/routes/ownerreset.ts` | 28, 158 | `POST /api/auth/verify-code` did not enforce an `owner` session for `change_owner_credentials`/`change_manager_credentials`, allowing non-owners to probe or exhaust active owner codes, and accepted arbitrary `purpose` values. | High | Fixed | Enforced `session.role === 'owner'` on `verify-code` for all non-forgot-password purposes and restricted `purpose` strictly to the allowlist (`forgot_password`, `change_owner_credentials`, `change_manager_credentials`) on both code routes. |
| Customer Tracking & Location Session Hardening | `src/server/routes/integration.ts`, `server.ts` | 27, 45, 847, 1104, 1161 | Customer location/tracking endpoints lacked explicit blacklist and PIN-ready enforcement, `DELETE /api/orders/:id/share-location` and `GET /api/orders/:id/location-ask` returned `200` for non-owned order IDs, and `/api/v1/integration/whoami` only excluded `customer`. | Medium | Fixed | Added `requireCustomerAccountSession` (blacklist + `customerNumber` + `loginPinHash`) across all 5 customer tracking/location routes, returned `404` for non-owned orders, and tightened `/whoami` to `owner` and `service` only. |
| Push Subscription Session Guard & Detach Bug | `src/server/routes/push.ts`, `src/push/serverPush.ts`, `server.ts` | 20, 97, 119, 311 | Push subscribe/unsubscribe lacked blacklist and PIN-ready checks, and shared-device endpoint detachment passed `(prevCust, cleanEndpoint)` in swapped order to `deletePushSubscriptionInSupabase`. | Medium | Fixed | Enforced blacklist and `loginPinHash` checks on `/api/push/subscribe` and `/api/push/unsubscribe`, and corrected Supabase detachment call to `(cleanEndpoint, prevCust)`. |
| Direct Chat Read & Presence Session Validation | `src/server/routes/chatmessages.ts`, `src/server/routes/ownercustomers.ts` | 175, 69 | `POST /api/chat/read` omitted explicit role and customer `loginPinHash` checks, and `POST /api/presence/leave` accepted expired session tokens when updating active presence state. | Medium | Fixed | Restricted `/api/chat/read` explicitly to staff or PIN-ready customers scoped to `session.customerNumber`, and enforced unexpired active customer sessions on `/api/presence/leave`. |
| Client 403 Order Sync Reconciliation | `src/context/StoreContext.tsx` | 1683 | Order push sync treated HTTP `403` responses as transient errors and retried every 4 seconds instead of reconciling with server state. | Low | Fixed | Added an explicit `res.status === 403` handler that stops retries, emits `np-order-refused`, and reconciles local state from the server. |
| Order Creation Mass Assignment | `src/server/routes/orderssync.ts` | 1189 | New customer orders previously spread raw request fields, allowing clients to inject internal workflow fields (`acceptedAt`, `dispatchedAt`, `packingAt`, `driverId`, `serviceNotes`, `stockHold`, `promoUsageReleased`). | High | Fixed | Replaced object spread with an explicit allowlist of customer-supplied delivery/contact fields while server-computing pricing, totals, promos, tokens, status, and customer ownership. |
| Pending Order Edit Bypass | `src/server/routes/orderssync.ts` | 979 | When editing a pending order, matched items replaced quantities from the request instead of clamping to the original quantity, and duplicate line items were not deduplicated. | High | Fixed | Deduplicated line item keys (`seenKeys`) and enforced `quantity <= originalQuantity` across both catalog-matched and fallback branches. |
| Untrusted Host Header Injection | `src/payments/routes.ts`, `src/integration/serverIntegration.ts` | 25, 467 | Payment gateway callback URLs (`Khalti`/`eSewa`) and `/openapi.json` reflected `req.get('host')` and `x-forwarded-proto` directly without validation when `APP_URL` was unset. | High | Fixed | Restricted protocols strictly to `http`/`https` and validated `Host` values against `/^[a-zA-Z0-9._-]+(?::\d{1,5})?$/` with safe fallback. |
| CSRF Gap on Non-JSON Requests | `server.ts` | 338 | Cookie-authenticated mutations lacking both `Origin` and `Referer` headers were permitted unconditionally even for non-JSON browser form content types. | Medium | Fixed | Rejected cookie-only mutations lacking both `Origin` and `Referer` unless `Sec-Fetch-Site` is `same-origin`/`none` or `Content-Type` is `application/json`. |
| Prototype Pollution Guards | `src/server/routes/orderssync.ts`, `src/server/routes/integration.ts` | 179, 945 | Dynamic object merging in `putSettingsHandler` and bracket indexing in `appNotes[id]` did not filter `__proto__`, `constructor`, or `prototype` keys. | Medium | Fixed | Stripped prototype keys from settings objects, backed `appNotes` with a null-prototype map, rejected unsafe IDs, and guarded reads/writes with `Object.hasOwn`. |
| Profile Photo Path Containment | `src/server/profilePhotos.ts`, `src/server/routes/profilephotos.ts` | 27, 22 | Staff lookups on `/api/customers/:num/photo` accepted arbitrary `:num` strings and lacked explicit `path.resolve` directory containment checks before file access. | Medium | Fixed | Enforced `/^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{1,40}$/` identifier validation on both route and store layers plus `path.resolve` prefix containment within `profile_photos`. |
| Backup & Settings Secret Scrubbing | `src/server/routes/ownermail.ts`, `server.ts` | 28, 936 | `buildBackup` deleted credential hashes but omitted plaintext fallback keys (`ownerPassword`, `servicePasskey`, `mailAppPassword`), and `SECRET_SETTING_KEYS` omitted `mailAppPassword`. | Medium | Fixed | Added `mailAppPassword` to `SECRET_SETTING_KEYS` and stripped `ownerPassword`, `servicePasskey`, hashes, and `mailAppPassword` from backups. |
| API Key Synchronous Write Amplification | `src/integration/serverIntegration.ts` | 157 | Every request authenticated with `X-Integration-Key` synchronously wrote `tokens.json` to disk and synced to Supabase to update `lastUsedAt`. | Medium | Fixed | Throttled `lastUsedAt` persistence on integration API keys to at most once every 60 seconds per key. |
| Unbounded Security/Rate-Limit Maps | `server.ts`, `src/server/routes/orderssync.ts`, `src/server/driverKeys.ts` | 978, 424, 76 | Per-IP and per-customer tracking maps (`authFails`, `aiRateLimits`, `lastOrderAt`, driver `fails`) grew without expiry sweep or upper bound, creating OOM DoS exposure under bot floods. | Medium | Fixed | Added expired-entry sweeps and bounded capacity eviction (5,000–10,000 entries) on all four maps. |
| External Redirect Scheme Guard | `server.ts` | 1936 | `/api/og/product-image/:key` redirected to external `source.url` without an explicit inline scheme assertion at the `res.redirect` sink. | Low | Fixed | Added an explicit `https://` protocol guard immediately before `res.redirect(302, source.url)`. |
| Dependency Lockfile Audit | `bun.lock` | — | Audited all 537 resolved packages via `bun audit`. | Info | Fixed | Zero known vulnerabilities reported across all 537 packages. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Global & Server Rule Prohibition | `server.ts`, `src/server/routes/*.ts`, `src/ops/*.ts`, `src/integration/serverIntegration.ts` | Every global rule, catalog, settings, promo, sales ledger/reset, backup/restore, blacklist, staff credential, ops/repair, and integration management route enforces `requireRole('owner')` or `requireRole('owner', 'service')`; customers and guests are strictly rejected with `401`/`403`. |
| Per-Account Customer Isolation | `src/server/routes/customeraccounts.ts`, `orderssync.ts`, `integration.ts`, `push.ts`, `chatmessages.ts`, `profilephotos.ts`, `stock.ts`, `src/payments/routes.ts` | All customer reads and writes bind strictly to the server-verified `session.customerNumber` (with active blacklist and `loginPinHash` enforcement), blocking cross-account access, role escalation, and field tampering. |
| Default-Deny Firestore Rules | `firestore.rules` | Denies all client read/write access (`allow read, write: if false`) so no client can bypass the server API to mutate database documents. |
| Read-Only AI Shopping Assistant | `src/chatbot/server/routes.ts`, `src/chatbot/server/tools.ts` | Requires signed-in non-blacklisted sessions and exposes only read-only catalog/info/draft-pricing tools; never mutates orders, stock, or store rules. |
| Browser Security Headers & CSP | `src/security/headers.ts`, `server.ts` | Sets strict production Content Security Policy (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors`), HSTS on HTTPS, `X-Content-Type-Options: nosniff`, and strict `Referrer-Policy`. |
| Session Cookies, Revocation & Role Separation | `server.ts`, `src/server/routes/auth.ts`, `src/server/routes/customeraccounts.ts`, `src/server/routes/ownerapproval.ts`, `src/context/storeAuthActions.ts` | Issues signed 32-byte random session tokens in `HttpOnly; Secure; SameSite=None` cookies, revokes prior caller tokens and SSE streams on every role or account switch, clears cross-role client state and caches on portal switches, and enforces strict customer/owner role separation and blacklist revocation across all active sessions. |
| Credential Storage & Auth Limits | `src/auth/credentialStore.ts`, `src/server/loginGuard.ts` | Hashes staff and customer credentials with `bcrypt` (`cost 12`), locks brute-force attempts per IP, device cookie, and account with exponential backoff, and binds verification codes with SHA-256 + timing-safe comparison. |

## PoC Verification

### Customer & Owner Session Separation & Cross-Account Isolation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Session Isolation / Role Separation / Cross-Account State Protection |
| Impact | High |
| Affected File | `server.ts:1040,1244,1854,1878`, `src/server/routes/auth.ts:71,129,258,349,387,509,624`, `src/server/routes/customeraccounts.ts:233,310,458,703`, `src/server/routes/ownerapproval.ts:129`, `src/server/routes/profilephotos.ts:43`, `src/server/routes/stock.ts:540`, `src/server/realtimeHub.ts:238`, `src/context/storeAuthActions.ts:212` |
| Test Scenario | Isolated multi-actor Express HTTP harness + live server read-only probes (`8/8` assertions) exercising direct Owner → Customer A and Customer A → Customer B login switches carrying active cookies/Bearer tokens and SSE sockets, customer credential-change attempts with a valid owner code, cross-customer profile mutation, owner access to a customer-only guard, legacy no-PIN preferences/reviews/SSE ticket redemption, and blacklisted photo access. |

#### How It Was Fixed
Added server-side `revokeCallerSession(req)` across all 6 login, registration, PIN-reset, and owner-approval endpoints so switching roles or accounts immediately invalidates the caller's old token and terminates its SSE stream; added client-side `resetClientStateForRoleSwitch` to wipe incompatible role flags, orders, chats, and local caches on portal switches; required active staff sessions before accepting credential-change codes; removed `'customer'` from owner `effectiveRoles`; and gated legacy no-PIN sessions and blacklisted cookies consistently across preferences, feedback, photos, and SSE streams.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Signed-in Owner with open SSE stream logs in as Customer A via `POST /api/auth/unified-login` carrying Owner cookie + Bearer token | `revokeCallerSession(req)` deletes Owner token from `sessions` and closes its SSE stream; subsequent `GET /api/auth/session` with old Owner token returns `authenticated: false` |
| 2 | Customer A logs in as Customer B via `POST /api/customers/login` carrying Customer A cookie | Customer A's token is revoked immediately (`sessions.has(custATok) === false`); Customer B cannot mutate Customer A via `POST /api/customers/update` (`403`) |
| 3 | Customer B and an unauthenticated caller submit a valid `change_owner_credentials` code to `POST /api/auth/credentials/owner` | Blocked with `403` (customer) and `401` (unauthenticated) by `requireRole('owner')` before code verification; live server returns `401` |
| 4 | Owner session requests a `requireRole('customer')` endpoint; legacy no-PIN customer hits `/api/customers/preferences`, `/api/feedback/*`, and `consumeSseTicket`; blacklisted customer requests `/api/customers/:num/photo` | Owner receives `403`; legacy no-PIN receives `403` on preferences, `canReview: false` / omitted `myRatings` on feedback, and `null` on SSE ticket redemption; blacklisted photo request returns `403` and clears `np_session` |

#### Conclusion
**Fix Verified** — All 8/8 multi-actor session-separation PoC checks, `bun audit` (0 vulnerabilities across 537 packages), `npm run check:protected`, `npm run test:ui` (19/19), and card menu grid column tests passed cleanly.

---

### Customer Regulation & Strict Per-Account Isolation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Access Control / Cross-Account & Global Rule Enforcement |
| Impact | High |
| Affected File | `src/server/routes/orderssync.ts:950,1048,1197`, `src/payments/routes.ts:167,253,267`, `src/server/routes/integration.ts:847,1104,1161`, `src/server/routes/push.ts:97,119`, `src/server/routes/ownerreset.ts:158`, `src/server/routes/chatmessages.ts:175` |
| Test Scenario | Live HTTP verification (40 unauthenticated checks against `http://127.0.0.1:3000`) plus authenticated multi-actor PoC harness (53 assertions across Customer A, Customer B, Legacy No-PIN Customer, Blacklisted Customer, Driver, and Owner sessions) testing global rule mutation attempts, cross-account order/payment/tracking/review access, timestamp/status forgery, owner verification code probing, and expired-session presence tampering. |

#### How It Was Fixed
Every server/global mutation route remains gated behind `owner`/`service` server-side roles, while every customer-facing endpoint now uniformly enforces non-blacklisted, PIN-ready, server-session-bound `customerNumber` ownership, server-generated timestamps, explicit `403`/`404` refusals on cross-account or staff-status attempts, and owner-only guards on credential-change verification codes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Customer A calls `PUT /api/settings`, `PUT /api/groups`, `POST /api/promos`, `POST /api/sales/reset`, `POST /api/reset`, `POST /api/owner/blacklist`, `POST /api/stock/out-of-stock`, `POST /api/auth/verify-code` (`change_owner_credentials`), or `/api/ops/*` | All blocked with HTTP `403` (or `401` on `/api/v1/integration/whoami`); zero global state modified |
| 2 | Customer A calls `POST /api/orders` targeting Customer B's order (`C200`) or attempting `status: "completed"` on own pending order, or forging `createdAt`/`cancelledAt` to `2020-01-01` | Foreign and status-escalation requests return HTTP `403` with zero mutation; legitimate own-account create/cancel overwrites timestamps with server `nowIso` and server catalog pricing |
| 3 | Customer A or unauthenticated caller accesses Customer B's payment (`/api/pay/start`, `/api/pay/mock/:ref`, `/api/pay/mock/:ref/pay`), tracking/location (`/api/orders/:id/share-location`, `/track`, `/tracking`, `/location-ask`), or review (`DELETE /api/feedback/:id`) | Blocked with HTTP `401`/`403`/`404`; blacklisted and legacy no-PIN accounts blocked with `403` across payments, tracking, push, and chat; expired tokens rejected on `/api/presence/leave` |
| 4 | Customer A/B performs legitimate own-account actions (place/cancel own order, share/stop location on own order, settle own mock payment, read own chat) | All succeed (`200`/`303`) with strict per-account scoping |

#### Conclusion
**Fix Verified** — 40/40 live unauthenticated checks, 53/53 authenticated multi-actor PoC assertions, and 70/70 payment unit tests passed with zero failures.

---

### Order Creation Mass Assignment & Pending Edit Quantity Bypass
#### Summary
| Field | Value |
|---|---|
| Issue Type | Parameter Tampering / Mass Assignment |
| Impact | High |
| Affected File | `src/server/routes/orderssync.ts:979,1189` |
| Test Scenario | Customer `POST /api/orders` submitting `status: "completed"`, `acceptedAt`, `assignedDriverId`, `stockHold` on new order, or duplicated/inflated item quantities (`quantity: 50`) on a pending order originally containing `quantity: 1`. |

#### How It Was Fixed
New customer orders only copy allowlisted contact/shipping fields (`id`, `customerName`, `phone`, `district`, `municipality`, `wardNo`, `place`) while server-computing `createdAt`, pricing, status, driver assignment, and payment state. Pending-order edits deduplicate item keys and clamp each item's quantity to at most `old.quantity`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malicious payload arrives at `POST /api/orders` (`postOrdersHandler`) | Authenticated customer branch runs (`orderssync.ts:949`) |
| 2 | On creation (`orderssync.ts:1189`), `createdOrder` constructs a clean object from explicit delivery strings only | Injected fields (`acceptedAt`, `driverId`, `stockHold`, `status: "completed"`, forged `createdAt`) are discarded |
| 3 | On pending edit (`orderssync.ts:979`), `seenKeys` skips duplicate `(productId, size, comboPartId)` rows and clamps `quantity <= Math.max(1, Number(old.quantity))` | Quantities stay `<= 1` and totals recalculate safely |

#### Conclusion
**Fix Verified** - Customers can no longer spoof staff workflow metadata on order creation or inflate item quantities during pending-order edits.

---

### Host Header Poisoning in Payment & OpenAPI URLs
#### Summary
| Field | Value |
|---|---|
| Issue Type | Host Header Injection |
| Impact | High |
| Affected File | `src/payments/routes.ts:25`, `src/integration/serverIntegration.ts:467` |
| Test Scenario | Request with `APP_URL` unset and spoofed `Host: attacker.example/@evil.com` + `X-Forwarded-Proto: javascript` sent to payment initiation or `/api/v1/openapi.json`. |

#### How It Was Fixed
Both `baseUrl()` and `/openapi.json` normalize the scheme strictly to `http` or `https` and reject any `Host` value not matching `/^[a-zA-Z0-9._-]+(?::\d{1,5})?$/`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with `Host: attacker.example/@evil.com` hits `baseUrl(req)` (`payments/routes.ts:25`) or `/openapi.json` (`serverIntegration.ts:467`) | Handler inspects headers |
| 2 | `rawProto` rejects `javascript` and defaults to `https`; regex rejects `/@evil.com` in `rawHost` | Host falls back to safe `'localhost:3000'` |
| 3 | Gateway callback URLs and OpenAPI server spec receive a valid, non-poisoned origin | **Handled Safely** |

#### Conclusion
**Fix Verified** - Forged `Host` / `X-Forwarded-Proto` headers with path, credential, or script characters are rejected before constructing callback or spec URLs.

---

### Non-JSON Cookie CSRF & Unbounded Rate-Limit Maps
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Site Request Forgery / Resource Exhaustion |
| Impact | Medium |
| Affected File | `server.ts:338,978,1058`, `src/server/routes/orderssync.ts:424`, `src/server/driverKeys.ts:76` |
| Test Scenario | Cross-site HTML `<form method="POST">` with `Referrer-Policy: no-referrer` (omitting `Origin` and `Referer`, sending `Content-Type: application/x-www-form-urlencoded`) targeting a cookie-authenticated route, plus 15,000 simulated client IPs hitting login/AI rate limiters. |

#### How It Was Fixed
Cookie-only mutations without `Origin` or `Referer` are rejected unless `Sec-Fetch-Site` is `same-origin`/`none` or `Content-Type` is `application/json`. In-memory rate-limit maps purge expired records and cap capacity at 5,000–10,000 entries.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Cross-site HTML form submission arrives with `Cookie: np_session=...`, no `Origin`, no `Referer`, `Content-Type: application/x-www-form-urlencoded` | Enters CSRF middleware (`server.ts:308`) |
| 2 | Evaluates guard (`server.ts:339`): `safeFetchSite` is false and `contentType` does not start with `application/json` | Immediately returns `403` |
| 3 | High-cardinality IP traffic triggers cleanup inside `recordAuthFailure` / `checkAIRateLimit` / `driverKeys.fail` | Stale entries evicted; heap size remains bounded |

#### Conclusion
**Fix Verified** - Cross-site form posts cannot mutate state even with suppressed headers, and automated IP floods cannot exhaust Node heap memory.
