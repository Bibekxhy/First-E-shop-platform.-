# Online payments (eSewa + Khalti) — built step by step, removable

Status: **All 5 steps built.** Nothing has been tested against real eSewa/Khalti yet (see the checklist). Default is OFF: with `PAYMENTS_MODE=off` customers see no payment buttons.

**Owner's decision (2026-11-24): for now this shop is Cash on Delivery ONLY.** Payments stay OFF (`PAYMENTS_MODE` must stay unset, i.e. never set in AI Studio Secrets). Customers see no payment button and no mention of online payment; the chatbot says online payment is not available yet. CI (`codOnlyChecks` in `scripts/ci/e2e.mjs`) fails if payments ever show up by default. When the owner wants online payment, go through the checklist below.

## The rules this feature follows
- **Customers pay only AFTER the manager accepted the order.** The price is locked at acceptance and out-of-stock orders are already rejected, so there is nothing to refund for those. Cash on Delivery and WhatsApp stay as they are.
- **A payment counts only when the gateway confirms it to our server** (Khalti lookup says `Completed`, eSewa signature is valid AND its status check says `COMPLETE`) with the exact order amount. The "success" page the phone lands on is never trusted. Pending / Initiated / Refunded / Expired / wrong amount are never "paid".
- The amount is always the server's own order total. A phone cannot send or change it, and cannot write `payment` on an order.
- Secret keys live only in `.env` / AI Studio Secrets, never in the app code.

## Steps
1. ✅ Server: config, eSewa + Khalti logic, routes, built-in test page (`PAYMENTS_MODE=mock`), tests (`scripts/test_payments.mjs`).
2. ✅ Customer screen: Pay box on accepted orders in My Orders, "check payment" for unfinished payments, notice when coming back from the gateway, Paid badge.
3. ✅ Manager / owner screens: "PAID · no cash" tag on order cards, "Paid online ... Do not collect cash" in order details, "Check" button for unfinished payments.
4. ✅ Go-live panel in Operations Center ("Online payments": OFF / TEST PAGE / SANDBOX / LIVE, which keys are set, warnings, payments waiting) + the checklist below.
5. ✅ Background re-check every 2 minutes of live payments started 1 minute to 24 hours ago (customer closed the tab after paying).

## Turn it off (keeps all code; nothing about payments shows in the shop)
Leave `PAYMENTS_MODE` unset or set it to `off` (the default). Customers see no buttons and the owner sees no "Online payments" card. Past orders that were already paid keep their Paid tag.
To bring it back later, just set `PAYMENTS_MODE=mock` (test) or `live`.

## Remove it completely
`node scripts/remove_payments.mjs` — deletes `src/payments/`, the tests, this file and every line marked `[payments]`
(`grep -rn "\[payments\]" .` lists them). Everything else stays exactly as before.

## Testing without real money
`PAYMENTS_MODE=mock` shows both buttons and sends the customer to a built-in test page with "Pay (test)" / "Fail (test)".
Test payments are marked `mock: true` on the order.

## Settings (.env)
The payment settings were REMOVED from `.env.example` on purpose, because AI Studio kept asking for them. The code works without them (payments stay off). When you want payments, tell Claude: it will add these lines back to `.env.example` and walk you through the keys.
`PAYMENTS_MODE` (off|mock|live), `PAYMENTS_SANDBOX=true` (eSewa/Khalti test servers), `ESEWA_PRODUCT_CODE`, `ESEWA_SECRET_KEY`, `KHALTI_SECRET_KEY`.
Optional overrides: `ESEWA_FORM_URL`, `ESEWA_STATUS_URL`, `KHALTI_BASE_URL`, `APP_URL`.
The default gateway addresses follow eSewa's and Khalti's published docs as I understand them; confirm them in the docs before the first live payment.

## Go-live checklist (do the stages in order; never skip to real money)
Each shop needs ITS OWN eSewa/Khalti merchant account and keys. The money goes to that shopkeeper's account.

**A. Get the keys** (shop owner, with PAN + bank account)
- eSewa merchant account → product code + secret key. Khalti merchant account → live secret key.
- Test keys: eSewa publishes test credentials in its developer docs; Khalti has a sandbox merchant admin (dev.khalti.com). Copy test values from their docs, not from this file.

**B. Put them on the server** (`.env` or AI Studio Secrets, never in the code): `ESEWA_PRODUCT_CODE`, `ESEWA_SECRET_KEY`, `KHALTI_SECRET_KEY`, `APP_URL` (the shop's https address).

**C. Stage 1 - test page (no gateway, no money)**: `PAYMENTS_MODE=mock`.
Place an order as a customer → manager accepts → customer taps Pay → "Pay (test)". Check: customer sees "Paid (test)", manager sees "PAID (test)" and "Do not collect cash". Try "Fail (test)" and pay again.

**D. Stage 2 - gateway sandbox**: `PAYMENTS_MODE=live`, `PAYMENTS_SANDBOX=true`, test keys.
Operations Center → Online payments must say SANDBOX with the keys "ready". Test: a successful payment, pressing cancel on the gateway page, and paying then closing the tab (the order must turn Paid within a few minutes, or via "check payment").

**E. Stage 3 - one real small payment**: `PAYMENTS_SANDBOX` off, real keys, a product priced as low as the gateway allows (check each gateway's minimum amount).
Pay it yourself. Verify ALL of: the order shows Paid with the right amount; the payment appears in the eSewa/Khalti merchant dashboard with the same amount and transaction id; refund it from the dashboard.

**F. Switch on for customers**: the panel must say LIVE with no warnings. Keep Cash on Delivery.

**G. Weekly**: compare the merchant dashboard statement with the orders marked Paid. The panel shows how many payments "need a check by hand".

## Known gaps (be honest with shopkeepers)
- Refunds are manual (merchant dashboard). If a paid order is returned, the shopkeeper refunds from eSewa/Khalti.
- Customer WhatsApp/notification message texts were not changed: check that none of them tell a paid customer to "pay cash".
- Gateway addresses default to what eSewa/Khalti document (rc/test hosts for sandbox); confirm in their docs and override with `ESEWA_FORM_URL`, `ESEWA_STATUS_URL`, `KHALTI_BASE_URL` if they changed.
- Nothing here was run against the real gateways or a real phone when it was built.
- Checked against the published docs on 2026-11-24 (reading only, no gateway call): Khalti addresses, request fields, `Key <secret>` header and the lookup statuses match; Khalti's minimum is above Rs. 10 and the server now refuses smaller Khalti payments with a clear message. eSewa form fields, the HMAC-SHA256 signature (`total_amount,transaction_uuid,product_code`) and the `COMPLETE` status match; the production status address was corrected to `epay.esewa.com.np`. **Still unconfirmed:** eSewa's sandbox status address (the code uses `rc.esewa.com.np`; eSewa's page shows `uat.esewa.com.np`). If the sandbox test (stage D) never turns Paid after a good test payment, set `ESEWA_STATUS_URL` to the other one.
