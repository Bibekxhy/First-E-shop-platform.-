import { adviceFor, createHeadAgent } from '../src/ops/headAgent.ts';
let p=0,f=0; const ok=(c,n)=>{c?p++:(f++,console.log('FAIL',n))}; const ctx={refused:[]};
const slow=adviceFor('Performance Monitoring Specialist','Memory 80 MB used of 4000 MB. Event-loop delay 900 ms. Reading that is not OK: Server speed (event loop): Delay p95 900 ms',ctx);
ok(/measurement/.test(slow.why)&&!slow.owner,'slow loop -> says it is a measurement, wait and retry');
const mem=adviceFor('Performance Monitoring Specialist','Memory 3700 MB used of 4000 MB. Reading that is not OK: Memory: 3700 MB used of 4000 MB allowed (93%).',ctx);
ok(/memory/i.test(mem.why)&&mem.owner&&mem.todo.some(t=>/Restart/.test(t)),'memory 93% -> restart advice');
const disk=adviceFor('Performance Monitoring Specialist','Reading that is not OK: Disk write: The server cannot write to its data folder: EROFS',ctx);
ok(/cannot write/.test(disk.why)&&disk.owner,'disk fail -> serious advice');
// settle is called before the final look
let order=[]; let n=0;
const h=createHeadAgent({hubStatus:()=>({agents:[]}),hubRun:async()=>{},center:async()=>{n++;order.push('center'+n);return {agents:[]}},settle:async()=>{order.push('settle')},sync:async()=>({ok:true,wrote:0}),backup:async()=>({}),drill:async()=>({ok:true}),securityRecent:()=>[],recentErrors:()=>[],stepTimeoutMs:2000});
const id=h.start().id; for(let i=0;i<50&&h.get(id).state==='running';i++) await new Promise(r=>setTimeout(r,100));
ok(h.get(id).state==='done'&&order.join(',')==='center1,settle,center2','settle runs between the first and the final look: '+order.join(','));
{
  const t = adviceFor('Crash and Error Detection Specialist','1 errors', { refused: [], lastError: 'Reality Checker: As a customer I see: the home page does not answer.' });
  ok(t.owner===false && /not a crash/i.test(t.why),'repair-agent blip is explained as not a crash');
  const c = adviceFor('Crash and Error Detection Specialist','1 errors', { refused: [], lastError: 'TypeError: x is undefined' });
  ok(c.owner===true,'a real crash is still escalated to the owner');
}

console.log(`${p} passed, ${f} failed`); process.exit(f?1:0);
