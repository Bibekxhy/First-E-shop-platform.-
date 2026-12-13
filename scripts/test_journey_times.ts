// The shop stamps the time of "sent out" and "delivered" once, and never overwrites it.
import { applyStaffStatus } from '../src/server/orderPricing.ts';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fail++; };
const lk: any = () => null;
const a = applyStaffStatus({ status: 'accepted', acceptedAt: 'x' }, { status: 'out_for_delivery', items: [] }, lk, 'T1');
ok(a.dispatchedAt === 'T1' && !a.completedAt, 'going out for delivery stamps dispatchedAt');
const b = applyStaffStatus({ status: 'out_for_delivery', acceptedAt: 'x', dispatchedAt: 'T1' }, { status: 'completed', dispatchedAt: 'T1', items: [] }, lk, 'T2');
ok(b.dispatchedAt === 'T1' && b.completedAt === 'T2', 'delivery stamps completedAt and keeps dispatchedAt');
const c = applyStaffStatus({ status: 'out_for_delivery', acceptedAt: 'x' }, { status: 'out_for_delivery', items: [] }, lk, 'T3');
ok(!c.dispatchedAt, 'no change of step stamps nothing');
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
