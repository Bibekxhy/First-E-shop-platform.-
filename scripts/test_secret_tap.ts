import { createExactTripleTapTrigger } from '../src/utils/secretTap.ts';

let pass = 0;
let fail = 0;
const ok = (cond: boolean, msg: string) => {
  if (cond) {
    pass++;
    console.log('PASS', msg);
  } else {
    fail++;
    console.log('FAIL', msg);
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const opts = { maxTapGapMs: 80, pauseDelayMs: 110 };

// 1. 1 tap + pause -> locked
{
  let opened = 0;
  const t = createExactTripleTapTrigger(() => { opened++; }, opts);
  t.tap();
  await sleep(160);
  ok(opened === 0, '1 tap then pause remains locked');
}

// 2. 2 taps + pause -> locked
{
  let opened = 0;
  const t = createExactTripleTapTrigger(() => { opened++; }, opts);
  t.tap();
  await sleep(30);
  t.tap();
  await sleep(160);
  ok(opened === 0, '2 taps then pause remains locked');
}

// 3. Exact 3 taps + pause -> opens
{
  let opened = 0;
  const t = createExactTripleTapTrigger(() => { opened++; }, opts);
  t.tap();
  await sleep(30);
  t.tap();
  await sleep(30);
  t.tap();
  ok(opened === 0, 'does not open immediately on the 3rd tap before pausing');
  await sleep(160);
  ok(opened === 1, 'exactly 3 taps followed by pause opens once');
}

// 4. Continuous 4 taps (1,2,3,4) -> remains locked
{
  let opened = 0;
  const t = createExactTripleTapTrigger(() => { opened++; }, opts);
  for (let i = 0; i < 4; i++) {
    t.tap();
    await sleep(30);
  }
  await sleep(160);
  ok(opened === 0, 'continuous 4 taps without pausing stays locked');
}

// 5. Continuous 5+ taps (1,2,3,4,5,6,7) -> remains locked, then later valid 3-tap opens
{
  let opened = 0;
  const t = createExactTripleTapTrigger(() => { opened++; }, opts);
  for (let i = 0; i < 7; i++) {
    t.tap();
    await sleep(30);
  }
  await sleep(160);
  ok(opened === 0, 'continuous 7 taps without pausing stays locked');

  // Fresh intentional attempt afterward
  t.tap();
  await sleep(30);
  t.tap();
  await sleep(30);
  t.tap();
  await sleep(160);
  ok(opened === 1, 'fresh 3 taps + pause succeeds after earlier continuous tapping reset');
}

// 6. Slow 2 + pause + 1 -> remains locked
{
  let opened = 0;
  const t = createExactTripleTapTrigger(() => { opened++; }, opts);
  t.tap();
  await sleep(30);
  t.tap();
  await sleep(140); // exceeds maxTapGapMs
  t.tap();
  await sleep(160);
  ok(opened === 0, '2 taps + pause + 1 tap stays locked');
}

// 7. Reset cancels pending 3rd-tap unlock
{
  let opened = 0;
  const t = createExactTripleTapTrigger(() => { opened++; }, opts);
  t.tap();
  await sleep(25);
  t.tap();
  await sleep(25);
  t.tap();
  t.reset();
  await sleep(160);
  ok(opened === 0, 'reset prevents pending 3-tap unlock');
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
