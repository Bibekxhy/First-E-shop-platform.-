# Making a copy of this site for another shopkeeper

One shop = one copy of the code + its own Firebase project + its own Cloud Run service. Nothing is shared between shops.

## 1. Never copy
- `data/` (customers, orders, logins, photos). It is not in git, and it must not be moved to another shop: those customers belong to the first shop.
- Any `.env` file, passwords, API keys, the first shop's Firebase project.
- The first shop's address in the uptime check (see step 5).

## 2. Make the copy
1. Make a clean copy with **no git history** (so old files and screenshots do not travel): `node scripts/export_clean_copy.mjs ../new-shop`. It lists what still mentions the first shop. Create a new empty GitHub repo and push that copy to it. (To keep receiving bug fixes later, see "Bug fixes" below; that needs a link back to this repo, which a buyer who must not see the history should not get.)
2. Edit **`src/shopConfig.ts`**: app name, starting shop name, contact details, delivery phone, credentials folder name.
3. Run `npx tsx scripts/apply_shop_config.ts`. It rewrites the page title, the phone install name and the link preview. `scripts/test_shop_config.ts` fails if they ever disagree with `shopConfig.ts`, or if a shop name is typed again somewhere else in the code.
4. Replace the pictures that carry the first shop's brand: `public/assets/logo-192.png`, `logo-512.png`, `chatbot-mascot.png`, `sale-banner.jpg`, `public/assets/icons`, and `favicon.ico`.

## 3. New accounts for the new shop
- New Google Cloud / Firebase project (the shop's own Firestore). Billing is only needed if the free Firestore quota (about 1 GiB) is exceeded.
- New Cloud Run service from the new repo. **Set "Maximum instances" to 1**: the shop keeps its live data in memory, a second copy would split it.
- Secrets for the new service (never in git): `OWNER_PASSWORD`, `SERVICE_PASSKEY`, `SESSION_SECRET` (64 random hex characters), `GEMINI_API_KEY`, the Gmail/SMTP settings from `.env.example`. Optional: `PROFILE_PHOTOS_ENABLED=1` (customer profile photos are off by default).

## 4. First run
1. Open the site, sign in as owner, set the real shop name, phone numbers and address in Settings (a saved value always wins over `shopConfig.ts`).
2. Place a test order from a phone, accept it, restart the service, confirm the order is still there.
3. In the Ops center, check the cloud copy shows as working.

## 5. The checks in GitHub
- Shop checks and Rehearsals run on every push and need no setup.
- `uptime.yml` pings the first shop's address by default. In the new repo, set the repository variable `SHOP_URL` to the new shop's address (Settings, Secrets and variables, Variables).

## 6. Outside uptime monitor (recommended)
GitHub's scheduled checks (`uptime.yml`) run only a few times a day in practice, so an outage could go unnoticed for hours. Add a free outside monitor as well:
1. Create an account at UptimeRobot (or a similar service) and check its current terms: the free plan's allowed use (personal or commercial) has been described differently by different sources.
2. Add a monitor of type "HTTP(s)" for `https://<the shop address>/api/health`, checked every 5 minutes (the free plan's interval, as far as I know).
3. Set the alert to your e-mail (and the shopkeeper's). The shop answers `{"status":"ok"}` on that address when it is up.

## Bug fixes after the copy
Fixes made in the main repo do not reach a copy by themselves. The simplest way: in the copy run `git remote add upstream <main repo URL>`, then `git fetch upstream` and `git merge upstream/main`. Conflicts should only appear in `src/shopConfig.ts` and the brand pictures. Keep your own changes to the shop-specific files small so merges stay easy.

## Selling the website only (the plan: you keep the code and the hosting)
The shopkeeper gets a working website, not the code. What that means:
- **They receive:** the shop's address, the owner login (they change the password themselves in the app), the manager login for their staff, and a short owner guide. The owner can download a full backup of their shop data from the app (Data backup), so they are never locked in.
- **You keep:** the GitHub repo, the hosting (Cloud Run / AI Studio project), the Firebase project, the Gemini and Gmail keys. Keep each shop's secrets separate; never reuse one shop's `SESSION_SECRET`, passwords or keys for another.
- **Agree in writing before you sell** (not legal advice, ask someone qualified if the amount is large): who pays hosting and Firebase costs if the free quotas run out; who owns the shop's customer data (normally the shopkeeper); what happens if you stop hosting (they get their backup and enough time to move); your support and update promise; what the shopkeeper may not do. The shop's privacy notice (Owner settings) should name the shopkeeper's shop as the one keeping the customers' details.
- **A copy per shop still drifts apart:** with several shops, each has its own repo copy (`node scripts/export_clean_copy.mjs`) and a fix must be applied to each. Because you keep the code, you can instead keep one repo and give each shop only its own settings and secrets; that is a bigger change and is not built yet.
- Because the shopkeeper never sees the repo, its old history is not a concern for them. The clean copy still helps if a repo ever goes to an outside developer or a buyer of the code.

## If you ever sell the code itself
Transfer: the GitHub repo (use a clean copy with no history), the Google Cloud / Firebase project (the data lives there), the domain. Give them the owner and manager passwords and the Gmail/SMTP and Gemini keys. Remove your own access and any tool that can still push to the repo, unless you have agreed to keep maintaining it.
