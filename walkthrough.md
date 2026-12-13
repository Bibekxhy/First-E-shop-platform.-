# Security Summary

**Reviewed Files**: 33
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Order Creation Mass Assignment | `src/server/routes/orderssync.ts` | 646 | New customer orders spread raw request fields (`...sanitizedOrder`), only deleting 5 promo keys, allowing clients to inject internal workflow fields (`acceptedAt`, `dispatchedAt`, `packingAt`, `driverId`, `serviceNotes`, `stockHold`, `promoUsageReleased`). | High | Fixed | Replaced object spread with an explicit allowlist of customer-supplied delivery/contact fields while server-computing pricing, totals, promos, tokens, status, and customer ownership. |
| Pending Order Edit Bypass | `src/server/routes/orderssync.ts` | 499 | When editing a pending order, matched items replaced quantities from the request (`{ ...re }`) instead of clamping to the original quantity, and duplicate line items were not deduplicated. | High | Fixed | Deduplicated line item keys (`seenKeys`) and enforced `quantity <= originalQuantity` across both catalog-matched and fallback branches. |
| Untrusted Host Header Injection | `src/payments/routes.ts`, `src/integration/serverIntegration.ts` | 27, 467 | Payment gateway callback URLs (`Khalti`/`eSewa`) and `/openapi.json` reflected `req.get('host')` and `x-forwarded-proto` directly without validation when `APP_URL` was unset. | High | Fixed | Restricted protocols strictly to `http`/`https` and validated `Host` values against `/^[a-zA-Z0-9._-]+(?::\d{1,5})?$/` with safe fallback. |
| CSRF Gap on Non-JSON Requests | `server.ts` | 338 | Cookie-authenticated mutations lacking both `Origin` and `Referer` headers were permitted unconditionally even for non-JSON browser form content types. | Medium | Fixed | Rejected cookie-only mutations lacking both `Origin` and `Referer` unless `Sec-Fetch-Site` is `same-origin`/`none` or `Content-Type` is `application/json`. |
| Prototype Pollution Guards | `src/server/routes/orderssync.ts`, `src/server/routes/integration.ts` | 179, 486 | Dynamic object merging in `putSettingsHandler` and bracket indexing in `appNotes[id]` did not filter `__proto__`, `constructor`, or `prototype` keys. | Medium | Fixed | Stripped prototype keys from settings objects, backed `appNotes` with a null-prototype map, rejected unsafe IDs, and guarded reads/writes with `Object.hasOwn`. |
| Profile Photo Path Containment | `src/server/profilePhotos.ts`, `src/server/routes/profilephotos.ts` | 27, 22 | Staff lookups on `/api/customers/:num/photo` accepted arbitrary `:num` strings and lacked explicit `path.resolve` directory containment checks before file access. | Medium | Fixed | Enforced `/^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{1,40}$/` identifier validation on both route and store layers plus `path.resolve` prefix containment within `profile_photos`. |
| Backup & Settings Secret Scrubbing | `src/server/routes/ownermail.ts`, `server.ts` | 28, 936 | `buildBackup` deleted credential hashes but omitted plaintext fallback keys (`ownerPassword`, `servicePasskey`, `mailAppPassword`), and `SECRET_SETTING_KEYS` omitted `mailAppPassword`. | Medium | Fixed | Added `mailAppPassword` to `SECRET_SETTING_KEYS` and stripped `ownerPassword`, `servicePasskey`, hashes, and `mailAppPassword` from backups. |
| API Key Synchronous Write Amplification | `src/integration/serverIntegration.ts` | 157 | Every request authenticated with `X-Integration-Key` synchronously wrote `tokens.json` to disk and synced to Supabase to update `lastUsedAt`. | Medium | Fixed | Throttled `lastUsedAt` persistence on integration API keys to at most once every 60 seconds per key. |
| Unbounded Security/Rate-Limit Maps | `server.ts`, `src/server/routes/orderssync.ts`, `src/server/driverKeys.ts` | 978, 424, 76 | Per-IP and per-customer tracking maps (`authFails`, `aiRateLimits`, `lastOrderAt`, driver `fails`) grew without expiry sweep or upper bound, creating OOM DoS exposure under bot floods. | Medium | Fixed | Added expired-entry sweeps and bounded capacity eviction (5,000–10,000 entries) on all four maps. |
| External Redirect Scheme Guard | `server.ts` | 1936 | `/api/og/product-image/:key` redirected to external `source.url` without an explicit inline scheme assertion at the `res.redirect` sink. | Low | Fixed | Added an explicit `https://` protocol guard immediately before `res.redirect(302, source.url)`. |
| Transitive Package Advisories | `package.json` | — | Lockfile audit reports 11 transitive advisories (`ws@8.22.0` via `@google/genai`, and `websocket-driver`/`fast-xml-parser`/`uuid` via optional `firebase-admin`). | Low | Needs Follow-Up | Upgrade `@google/genai` when upstream updates `ws`, and remove unused `optionalDependencies` (`firebase-admin`) before production container builds. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Browser Security Headers & CSP | `src/security/headers.ts`, `server.ts` | Sets strict production Content Security Policy (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors`), HSTS on HTTPS, `X-Content-Type-Options: nosniff`, and strict `Referrer-Policy`. |
| Session Cookies & Revocation | `server.ts`, `src/server/routes/auth.ts` | Issues signed 32-byte random session tokens in `HttpOnly; Secure; SameSite=None` cookies, validates bearer/cookie sessions server-side, and enforces blacklist revocation across active sessions. |
| Credential Storage & Auth Limits | `src/auth/credentialStore.ts`, `src/server/loginGuard.ts` | Hashes staff and customer credentials with `bcrypt` (`cost 12`), locks brute-force attempts per IP, device cookie, and account with exponential backoff, and binds verification codes with SHA-256 + timing-safe comparison. |
| Server-Side Pricing & Payments | `src/server/routes/orderssync.ts`, `src/payments/core.ts`, `src/payments/routes.ts` | Recomputes product prices, delivery fees, and promo discounts from server state, binds payment initiation with timing-safe HMAC (`orderToken`) and server transaction lookup against Khalti/eSewa APIs. |
| Database & Storage Access | `src/db/supabaseAdmin.ts`, `src/db/supabaseRepo.ts`, `src/db/supabaseStorage.ts` | Uses parameterized PostgREST queries/RPCs via Supabase SDK, locks public tables with RLS, sanitizes DB error messages before logging, and uses deterministic/contained keys in Storage. |
| Client Rendering & Upload Checks | `src/` (`StoreContext.tsx`, `WelcomeScreen.tsx`), `src/server/compress.ts` | Zero `dangerouslySetInnerHTML`, `innerHTML`, or `eval` usage; validates external social links to `https?://`; sniffs magic bytes (`JPEG`/`PNG`/`WebP`/`GIF`) and re-encodes uploaded images with `sharp`. |

## PoC Verification

### Order Creation Mass Assignment & Pending Edit Quantity Bypass
#### Summary
| Field | Value |
|---|---|
| Issue Type | Parameter Tampering / Mass Assignment |
| Impact | High |
| Affected File | `src/server/routes/orderssync.ts:499,646` |
| Test Scenario | Customer `POST /api/orders` submitting `status: "completed"`, `acceptedAt`, `assignedDriverId`, `stockHold` on new order, or duplicated/inflated item quantities (`quantity: 50`) on a pending order originally containing `quantity: 1`. |

#### How It Was Fixed
New customer orders only copy allowlisted contact/shipping fields (`id`, `customerName`, `phone`, `district`, `municipality`, `wardNo`, `place`, `createdAt`) while overwriting pricing, status, driver assignment, and payment state. Pending-order edits deduplicate item keys and clamp each item's quantity to at most `old.quantity`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malicious payload arrives at `POST /api/orders` (`postOrdersHandler`) | Authenticated customer branch runs (`orderssync.ts:472`) |
| 2 | On creation (`orderssync.ts:646`), `createdOrder` constructs a clean object from explicit delivery strings only | Injected fields (`acceptedAt`, `driverId`, `stockHold`, `status: "completed"`) are discarded |
| 3 | On pending edit (`orderssync.ts:499`), `seenKeys` skips duplicate `(productId, size, comboPartId)` rows and clamps `quantity <= Math.max(1, Number(old.quantity))` | Quantities stay `<= 1` and totals recalculate safely |

#### Conclusion
**Fix Verified** - Customers can no longer spoof staff workflow metadata on order creation or inflate item quantities during pending-order edits.

---

### Host Header Poisoning in Payment & OpenAPI URLs
#### Summary
| Field | Value |
|---|---|
| Issue Type | Host Header Injection |
| Impact | High |
| Affected File | `src/payments/routes.ts:27`, `src/integration/serverIntegration.ts:467` |
| Test Scenario | Request with `APP_URL` unset and spoofed `Host: attacker.example/@evil.com` + `X-Forwarded-Proto: javascript` sent to payment initiation or `/api/v1/openapi.json`. |

#### How It Was Fixed
Both `baseUrl()` and `/openapi.json` normalize the scheme strictly to `http` or `https` and reject any `Host` value not matching `/^[a-zA-Z0-9._-]+(?::\d{1,5})?$/`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with `Host: attacker.example/@evil.com` hits `baseUrl(req)` (`payments/routes.ts:24`) or `/openapi.json` (`serverIntegration.ts:467`) | Handler inspects headers |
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

---

### Prototype Pollution, Path Containment & Secret Scrubbing
#### Summary
| Field | Value |
|---|---|
| Issue Type | Prototype Key Pollution / Path Containment / Sensitive Field Leakage |
| Impact | Medium |
| Affected File | `src/server/routes/integration.ts:486,858`, `src/server/profilePhotos.ts:27`, `src/server/routes/profilephotos.ts:22`, `src/server/routes/ownermail.ts:28` |
| Test Scenario | Requests attempting `/api/v1/integration/orders/__proto__/notes`, `/api/customers/..%2f..%2fetc/photo`, or exporting owner backups containing `mailAppPassword` / fallback credential keys. |

#### How It Was Fixed
Note storage rejects prototype keys and uses a null-prototype object guarded with `Object.hasOwn`; profile photo lookups validate customer IDs against a strict regex and assert `path.resolve` stays inside `profile_photos`; backup export and public settings explicitly delete all plaintext/hashed credentials and `mailAppPassword`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Requests arrive with `id = "__proto__"` or `:num = "../secret"` | Enters route validation |
| 2 | `UNSAFE_NOTE_KEYS.has(id)` returns `400`; `SAFE_NUM_RE.test(want)` fails and returns `404`; `resolveWithin()` enforces `dir + path.sep` prefix | Invalid keys and traversal paths blocked |
| 3 | Backup generator runs (`ownermail.ts:28`) | `ownerPassword`, `servicePasskey`, hashes, and `mailAppPassword` stripped |

#### Conclusion
**Fix Verified** - Prototype key poisoning, directory escape in profile photo handling, and secret retention in backups are prevented.
