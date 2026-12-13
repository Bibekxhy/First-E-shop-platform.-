import { repriceOrderLower, staffMoveAllowed, staffRefusalMessage, applyStaffStatus } from '../src/server/orderPricing.ts';
let p=0,f=0; const ok=(c,n)=>{c?p++:(f++,console.log('FAIL',n))};
const mk=(status,price=2000,extra={})=>({status,items:[{productId:'a',price,quantity:1}],totalPrice:price,...extra});
let cat={a:2000}; const look=(id)=>cat[id]??null;
// sale 999 starts after the customer ordered at 2000
cat={a:999};
let o=mk('pending'); ok(repriceOrderLower(o,look)&&o.items[0].price===999&&o.totalPrice===999,'pending follows sale down');
// sale ends -> price back to 2000: never raised
cat={a:2000}; ok(!repriceOrderLower(o,look)&&o.items[0].price===999,'never goes back up');
// accept locks at current lowest price
cat={a:999}; let prev=mk('pending'); let m={...prev,status:'out_for_delivery'};
applyStaffStatus(prev,m,look,'T1'); ok(m.items[0].price===999&&m.acceptedAt==='T1','accept takes current price and locks');
// after lock, a later sale does not change the money (server only reprices pending w/o acceptedAt)
ok(!!m.acceptedAt,'locked flag set');
// second accept does not re-lock
let prev2={...m}; let m2={...prev2,status:'completed'}; applyStaffStatus(prev2,m2,look,'T2'); ok(m2.acceptedAt==='T1','second transition keeps first lock');
// rules
ok(!staffMoveAllowed({status:'out_for_delivery',acceptedAt:'T'},'pending'),'locked cannot go back to pending');
ok(!staffMoveAllowed({status:'out_for_delivery'},'rejected'),'only pending can be rejected');
ok(staffMoveAllowed({status:'pending'},'rejected'),'pending can be rejected');
ok(!staffMoveAllowed({status:'pending'},'returned'),'only completed can be returned');
ok(staffMoveAllowed({status:'completed'},'returned'),'completed can be returned');
let r=mk('pending'); applyStaffStatus(r,{...r,status:'rejected'},look,'T'); const rj={...r,status:'rejected'}; applyStaffStatus(r,rj,look,'T3'); ok(rj.rejectedAt==='T3'&&!rj.acceptedAt,'reject stamps rejectedAt, no lock');
// unknown product keeps price
cat={}; let u=mk('pending'); ok(!repriceOrderLower(u,look)&&u.items[0].price===2000,'removed product keeps saved price');
// owner phone that is behind must not revive final orders
ok(!staffMoveAllowed({status:'cancelled'},'accepted'),'cancelled stays cancelled');
ok(!staffMoveAllowed({status:'cancelled'},'pending'),'cancelled cannot go pending');
ok(!staffMoveAllowed({status:'returned'},'completed'),'returned is final');
ok(!staffMoveAllowed({status:'completed'},'cancelled'),'delivered cannot be cancelled');
ok(!staffMoveAllowed({status:'completed'},'out_for_delivery'),'delivered cannot be un-delivered');
ok(staffMoveAllowed({status:'accepted'},'out_for_delivery')&&staffMoveAllowed({status:'out_for_delivery'},'completed'),'normal forward moves allowed');
ok(staffMoveAllowed({status:'out_for_delivery'},'cancelled'),'owner may still cancel an active order');
ok(/delivered/.test(staffRefusalMessage({status:'completed'}))&&/cancelled by the customer/.test(staffRefusalMessage({status:'cancelled'})),'refusal message names the real status');
console.log(`${p} passed, ${f} failed`); process.exit(f?1:0);
