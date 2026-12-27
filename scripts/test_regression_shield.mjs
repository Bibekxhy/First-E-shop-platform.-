#!/usr/bin/env node
/**
 * Unified Core & UI Regression Test Shield.
 * Runs all fast, deterministic storefront, UI, accessibility, SEO, pricing, route, chatbot,
 * and messaging regression suites in one command (`npm test` or `npm run test:core`).
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const nodeBin = process.execPath;

const suites = [
  { name: 'Protected Features', cmd: nodeBin, args: ['scripts/check_protected_features.mjs'] },
  { name: 'Frontend UI, A11y, Media & SEO Shield', cmd: npxBin, args: ['tsx', 'scripts/test_ui_shield.tsx'] },
  { name: 'Card Menu & Grid Columns', cmd: npxBin, args: ['tsx', 'scripts/test_card_menu_grid_columns.ts'] },
  { name: 'Express Route Table Snapshot', cmd: nodeBin, args: ['scripts/test_route_table.mjs'] },
  { name: 'Categories & Navigation', cmd: npxBin, args: ['tsx', 'scripts/test_categories.ts'] },
  { name: 'Order Pricing & Discounts', cmd: nodeBin, args: ['scripts/test_order_pricing.mjs'] },
  { name: 'Delivery Fee Rules', cmd: npxBin, args: ['tsx', 'scripts/test_delivery_fee.ts'] },
  { name: 'AI Chatbot & Gemini Routing', cmd: npxBin, args: ['tsx', 'scripts/test_chatbot.ts'] },
  { name: 'Direct Customer/Staff Chat', cmd: npxBin, args: ['tsx', 'scripts/test_direct_chat.ts'] },
  { name: 'Google SEO Engine', cmd: npxBin, args: ['tsx', 'scripts/test_google_seo.ts'] },
  { name: 'Product Share & OG Meta SEO', cmd: npxBin, args: ['tsx', 'scripts/test_product_share_seo.ts'] },
  { name: 'Persistence Topology & Graceful Shutdown', cmd: npxBin, args: ['tsx', 'scripts/test_persistence_topology.ts'] },
  { name: 'Security Headers & CSP', cmd: npxBin, args: ['tsx', 'scripts/test_security_headers.ts'] },
  { name: 'Security Audit & Bug Fixes', cmd: npxBin, args: ['tsx', 'scripts/test_security_audit_fixes.ts'] },
  { name: 'Multi-Agent Simulation Bug Fixes', cmd: npxBin, args: ['tsx', 'scripts/test_multi_agent_bugfixes.ts'] },
];

const startedAll = Date.now();
const failures = [];

console.log(`\n=== Running Regression Test Shield (${suites.length} suites) ===\n`);

for (const suite of suites) {
  const t0 = Date.now();
  const res = spawnSync(suite.cmd, suite.args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  const ms = Date.now() - t0;
  if (res.status === 0) {
    console.log(`✔ ${suite.name} (${ms}ms)`);
  } else {
    console.error(`✖ ${suite.name} FAILED (${ms}ms)`);
    if (res.stdout) console.error(res.stdout.trim());
    if (res.stderr) console.error(res.stderr.trim());
    failures.push(suite.name);
  }
}

const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1);
console.log(`\n=== Regression Shield Summary: ${suites.length - failures.length}/${suites.length} passed in ${totalSec}s ===`);

if (failures.length > 0) {
  console.error(`Failed suites: ${failures.join(', ')}`);
  process.exit(1);
}
