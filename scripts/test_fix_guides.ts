// Run: tsx scripts/test_fix_guides.ts
import { fixGuideFor, GENERIC_STEPS } from '../src/ops/fixGuides.ts';
import { adviceFor } from '../src/ops/headAgent.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };
const note = 'Email Repair: its fix has failed 2 times in a row, so retrying will not help. Problem: "The Gmail login (SMTP_USER / SMTP_PASS) is rejected.". Check SMTP_USER / SMTP_PASS (use a Gmail App Password).';
const g = fixGuideFor(note);
ok('the Gmail-login problem gets real steps (App Password, Owner Hub, Secrets)', !!g && g.todo.length >= 4 && /App password/i.test(g.todo.join(' ')) && /Owner Hub/.test(g.todo.join(' ')) && /SMTP_PASS/.test(g.todo.join(' ')));
ok('steps do not tell the owner to paste the App Password into a chat', /Never paste the App Password into a chat/.test(g!.todo.join(' ')));
const a = adviceFor('Email Delivery Specialist', 'Mail is not getting through.', { refused: [], lastError: 'E-mail provider refused our login (check SMTP_USER / SMTP_PASS)' });
ok('the Email card gives the same Gmail steps', a.todo.length >= 4 && /App password/i.test(a.todo.join(' ')));
ok('cloud paused', /safe add-only/.test(fixGuideFor('Syncing is paused to protect the cloud copy: x')!.todo.join(' ')));
ok('photos missing', /pulled back from the cloud/.test(fixGuideFor('3 of 30 photos are missing or empty on this server.')!.why + fixGuideFor('3 of 30 photos are missing or empty on this server.')!.todo.join(' ')));
ok('restore drill failed', !!fixGuideFor('The last restore drill FAILED: bad file'));
ok('an unknown problem still gets useful steps, with "Copy report" only last', GENERIC_STEPS.length >= 4 && /Copy report/.test(GENERIC_STEPS[GENERIC_STEPS.length - 1]) && !/Claude/.test(GENERIC_STEPS.join(' ')));
const u = adviceFor('Something New', 'weird thing', { refused: [] });
ok('unknown cards fall back to the generic steps (not just "send to Claude")', u.todo[0] === GENERIC_STEPS[0]);
if (failed) { console.log(failed, 'FAILED'); process.exit(1); } console.log('All fix-guide checks passed.');
