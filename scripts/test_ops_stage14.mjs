// Head Agent: steps, percent, report, advice, limits
import { createHeadAgent, adviceFor } from '../src/ops/headAgent.ts';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok  ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = async (h, id) => { for (let i = 0; i < 400; i++) { const j = h.get(id); if (j.state !== 'running') return j; await sleep(10); } return h.get(id); };

const mk = (o = {}) => {
  const calls = [];
  let bad = true; // one card is orange until the repair agents have run
  const deps = {
    hubStatus: () => ({ agents: [{ id: 'a', name: 'Photo Fixer', state: 'ok' }, { id: 'b', name: 'Sync Agent', state: bad ? 'problem' : 'ok', note: 'x' }] }),
    hubRun: async (id, force) => { calls.push(['run', id, force]); if (id === 'b') bad = false; },
    center: async () => ({ agents: bad ? [{ name: 'Backup and Recovery Specialist', level: 'warn', summary: 'Connected, first copy not finished yet.' }, { name: 'Other', level: 'ok', summary: 'fine' }] : [{ name: 'Other', level: 'ok', summary: 'fine' }] }),
    sync: async () => { calls.push(['sync']); return { ok: true, wrote: 12 }; },
    backup: async () => { calls.push(['backup']); return {}; },
    drill: async () => { calls.push(['drill']); return { ok: true, note: 'Unpacked and checked b1' }; },
    securityRecent: () => [], recentErrors: () => [], history: (a, dt) => calls.push(['history', a, dt]),
    stepTimeoutMs: 300, ...o
  };
  return { deps, calls };
};

console.log('A. a normal run');
{
  const { deps, calls } = mk(); const h = createHeadAgent(deps);
  const s = h.start(); ok(s.ok && !s.already, 'starts');
  const s2 = h.start(); ok(s2.already && s2.id === s.id, 'pressing twice does not start a second run');
  const seen = []; let j; for (let i = 0; i < 400; i++) { j = h.get(s.id); seen.push(j.percent); if (j.state !== 'running') break; await sleep(5); }
  ok(j.state === 'done' && j.percent === 100, 'finishes at 100%');
  ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), 'percent never goes backwards');
  ok(j.steps.length === 7 && j.steps.every((x) => x.state === 'ok'), 'all 7 steps ok');
  ok(calls.filter((c) => c[0] === 'run').every((c) => c[2] === true) && calls.filter((c) => c[0] === 'run').length === 2, 'every repair agent was run, forced');
  const order = calls.map((c) => c[0]).filter((x) => x !== 'history');
  ok(order.join() === 'run,run,sync,backup,drill', 'order: agents, cloud copy, backup, drill: ' + order.join());
  ok(j.report.fixed.length === 1 && /Backup and Recovery/.test(j.report.fixed[0]), 'the fixed card is listed');
  ok(j.report.stillNeeds.length === 0 && /Fixed 1/.test(j.report.headline), 'headline says fixed');
  ok(calls.some((c) => c[0] === 'history' && c[1] === 'head.run'), 'the run is written in the history');
}
console.log('B. what cannot be fixed is explained, never hidden');
{
  const { deps } = mk({ center: async () => ({ agents: [{ name: 'Weird Specialist', level: 'fail', summary: 'Something odd happened with a@b.com abcdefghijklmnop' }] }) });
  const h = createHeadAgent(deps); const j = await wait(h, h.start().id);
  ok(j.state === 'done' && j.report.stillNeeds.length === 1, 'still-needs list has the card');
  ok(/Copy report|Claude/.test(j.report.stillNeeds[0].todo.join(' ')), 'generic advice points to the Claude report');
  ok(!/a@b\.com|abcdefghijklmnop/.test(j.report.forClaude) && /HEAD AGENT REPORT/.test(j.report.forClaude), 'report for Claude has no e-mail address or 16-letter secret');
}
console.log('C. failures of single steps do not stop the run');
{
  const { deps } = mk({ sync: async () => { throw new Error('PERMISSION_DENIED: service account'); }, drill: async () => { await sleep(2000); return { ok: true }; } });
  const h = createHeadAgent(deps); const j = await wait(h, h.start().id);
  ok(j.state === 'done', 'run still finishes');
  ok(j.steps[2].state === 'warn' && /PERMISSION_DENIED/.test(j.steps[2].note), 'a failed cloud copy is shown with its reason');
  ok(j.steps[4].state === 'warn' && /longer than/.test(j.steps[4].note), 'a hanging step is cut off by the time limit');
}
{
  const { deps } = mk({ hubRun: async () => { throw new Error('boom'); } });
  const h = createHeadAgent(deps); const j = await wait(h, h.start().id);
  ok(j.state === 'done' && j.report.notes.some((n) => /boom/.test(n)), 'a crashing repair agent is noted, others continue');
}
{
  const { deps } = mk({ center: async () => { throw new Error('no center'); }, hubStatus: () => { throw new Error('no hub'); } });
  const h = createHeadAgent(deps); const j = await wait(h, h.start().id);
  ok(j.state === 'done', 'even with no hub and no center it finishes with a report');
}
console.log('D. plain-language advice');
{
  const a = adviceFor('Security Monitoring Specialist', '17 refused attempts on the operations pages in the last 10 minutes.', { refused: [{ route: '/api/ops/live', status: 401 }] });
  ok(/not signed in|forgot/i.test(a.why) && /Sign out and sign in/.test(a.todo[0]) && !a.owner, 'refused ops pages (401) → sign in again, no panic');
  const b = adviceFor('Backup and Recovery Specialist', 'Connected, first copy not finished yet.', { refused: [] });
  ok(/first copy/i.test(b.why), 'first cloud copy explained');
  const c = adviceFor('Backup and Recovery Specialist', 'Connected, first copy not finished yet.', { refused: [], syncError: 'PERMISSION_DENIED' });
  ok(c.owner && /PERMISSION_DENIED/.test(c.todo[0]), 'cloud copy error is shown to the owner');
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
