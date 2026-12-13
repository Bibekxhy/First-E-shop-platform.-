import assert from 'node:assert/strict';
import {
  DIRECT_CHAT_TTL_MS,
  appendDirectChatMessage,
  customerCanDirectChat,
  filterThreadsByChannel,
  findCustomerThreads,
  findThreadForCustomer,
  managerTotalChatUnread,
  markDirectChatRead,
  pruneExpiredDirectChats
} from '../src/server/directChat';
import type { DirectChatThread } from '../src/types/store';

const t0 = new Date('2026-11-22T10:00:00.000Z').getTime();

// 1. Blank/missing customer number cannot initiate chat; newly created customer accounts (even with 0 or pending orders) CAN
const nonAcceptedOrders = [
  { customerNumber: 'NP-1001', status: 'pending', orderNumber: 1 },
  { customerNumber: 'NP-1001', status: 'rejected', orderNumber: 2 },
  { customerNumber: 'NP-1001', status: 'cancelled', orderNumber: 3 }
];
assert.equal(customerCanDirectChat([], [], '', t0), false);
assert.equal(customerCanDirectChat([], [], '   ', t0), false);
assert.equal(customerCanDirectChat([], [], 'NP-NEW-1', t0), true);
assert.equal(customerCanDirectChat(nonAcceptedOrders, [], 'NP-1001', t0), true);

// 2. Customers with accepted, out_for_delivery, or completed orders can also chat
const acceptedOrders = [
  ...nonAcceptedOrders,
  { customerNumber: 'NP-1001', status: 'accepted', orderNumber: 4 }
];
assert.equal(customerCanDirectChat(acceptedOrders, [], 'NP-1001', t0), true);

// 3. Unified customer thread + unread counts + manager replies
let threads: DirectChatThread[] = [];
const msg1 = appendDirectChatMessage(threads, {
  customerNumber: 'NP-1001',
  customerName: 'Aarav Shrestha',
  customerPhone: '9800000001',
  district: 'Kathmandu',
  orderNumbers: [4],
  senderRole: 'customer',
  senderLabel: 'Aarav Shrestha',
  text: 'Please call before arriving.',
  orderNumber: 4,
  nowMs: t0
});
assert.ok(msg1);
threads = msg1.threads;
assert.equal(threads.length, 1);
assert.equal(threads[0].unreadForManager, 1);
assert.equal(threads[0].unreadForCustomer, 0);
assert.equal(managerTotalChatUnread(threads, t0), 1);

// Manager reads thread
const readByMgr = markDirectChatRead(threads, 'NP-1001', 'manager', t0 + 1000);
threads = readByMgr.threads;
assert.equal(readByMgr.changed, true);
assert.equal(managerTotalChatUnread(threads, t0 + 1000), 0);

// Manager replies
const msg2 = appendDirectChatMessage(threads, {
  customerNumber: 'NP-1001',
  customerName: 'Aarav Shrestha',
  customerPhone: '9800000001',
  district: 'Kathmandu',
  orderNumbers: [4],
  senderRole: 'manager',
  senderLabel: 'Store Manager',
  text: 'Sure, our rider will call 10 mins ahead!',
  nowMs: t0 + 5000
});
assert.ok(msg2);
threads = msg2.threads;
assert.equal(threads.length, 1); // Still single unified thread for this customer
assert.equal(threads[0].messages.length, 2);
assert.equal(threads[0].unreadForCustomer, 1);
assert.equal(threads[0].unreadForManager, 0);

// Customer reads reply
const readByCust = markDirectChatRead(threads, 'NP-1001', 'customer', t0 + 6000);
threads = readByCust.threads;
assert.equal(readByCust.thread?.unreadForCustomer, 0);

// 4. Unlimited customer profiles & unlimited replies for managers (no recent limit/defense cap)
for (let i = 2; i <= 15; i++) {
  const num = `NP-${1000 + i}`;
  const res = appendDirectChatMessage(threads, {
    customerNumber: num,
    customerName: `Customer ${i}`,
    customerPhone: `98000000${String(i).padStart(2, '0')}`,
    district: 'Lalitpur',
    orderNumbers: [100 + i],
    senderRole: 'customer',
    senderLabel: `Customer ${i}`,
    text: `Question from customer ${i}`,
    nowMs: t0 + i * 1000
  });
  assert.ok(res);
  threads = res.threads;
}
assert.equal(threads.length, 15);

// Burst 30 manager replies to customer NP-1002 with zero rate/count cap
for (let r = 1; r <= 30; r++) {
  const rep = appendDirectChatMessage(threads, {
    customerNumber: 'NP-1002',
    customerName: 'Customer 2',
    customerPhone: '9800000002',
    district: 'Lalitpur',
    senderRole: 'manager',
    senderLabel: 'Store Manager',
    text: `Update #${r}`,
    nowMs: t0 + 20_000 + r * 500
  });
  assert.ok(rep);
  threads = rep.threads;
}
assert.equal(findThreadForCustomer(threads, 'NP-1002', t0 + 50_000)?.messages.length, 31);

// 5. Sliding 24h auto-delete window after conversation stops
const replyTime = t0 + 23 * 60 * 60 * 1000 + 59 * 60 * 1000; // 23h59m after t0
// Thread NP-1001 last message was at t0 + 5000, so at 23h59m after t0 it is still alive!
assert.ok(findThreadForCustomer(threads, 'NP-1001', replyTime), 'Thread must still exist before 24h expires');

// Customer sends a follow-up at 23h59m -> slides expiry to replyTime + 24h
const slideRes = appendDirectChatMessage(threads, {
  customerNumber: 'NP-1001',
  customerName: 'Aarav Shrestha',
  customerPhone: '9800000001',
  district: 'Kathmandu',
  senderRole: 'customer',
  senderLabel: 'Aarav Shrestha',
  text: 'Thanks, received!',
  nowMs: replyTime
});
assert.ok(slideRes);
threads = slideRes.threads;

// At t0 + 30h, NP-1001 is STILL alive (because of slide), while earlier threads (NP-1002..NP-1015) have expired
const after30h = pruneExpiredDirectChats(threads, t0 + 30 * 60 * 60 * 1000);
assert.equal(after30h.threads.length, 1);
assert.equal(after30h.threads[0].customerNumber, 'NP-1001');
assert.equal(after30h.removed, 14);

// At replyTime + 24h exactly, NP-1001 auto-deletes too
const afterFullIdle = pruneExpiredDirectChats(threads, replyTime + DIRECT_CHAT_TTL_MS);
assert.equal(afterFullIdle.threads.length, 0);

// 6. Two isolated customer profiles: Owner vs Manager
{
  let splitThreads: DirectChatThread[] = [];

  // Customer messages Owner -> goes strictly to Owner box
  const toOwner = appendDirectChatMessage(splitThreads, {
    channel: 'owner',
    customerNumber: 'NP-2001',
    customerName: 'Sita Gurung',
    customerPhone: '9811111111',
    district: 'Pokhara',
    orderNumbers: [21],
    senderRole: 'customer',
    senderLabel: 'Sita Gurung',
    text: 'Hi Owner, great fabric quality!',
    nowMs: t0
  });
  assert.ok(toOwner);
  splitThreads = toOwner.threads;

  assert.equal(filterThreadsByChannel(splitThreads, 'owner', t0).length, 1);
  assert.equal(filterThreadsByChannel(splitThreads, 'manager', t0).length, 0);
  assert.equal(managerTotalChatUnread(splitThreads, 'owner', t0), 1);
  assert.equal(managerTotalChatUnread(splitThreads, 'manager', t0), 0);

  // Same customer messages Manager -> goes strictly to Manager box (separate thread)
  const toManager = appendDirectChatMessage(splitThreads, {
    channel: 'manager',
    customerNumber: 'NP-2001',
    customerName: 'Sita Gurung',
    customerPhone: '9811111111',
    district: 'Pokhara',
    orderNumbers: [21],
    senderRole: 'customer',
    senderLabel: 'Sita Gurung',
    text: 'Hi Manager, please deliver after 4 PM.',
    nowMs: t0 + 1000
  });
  assert.ok(toManager);
  splitThreads = toManager.threads;

  assert.equal(findCustomerThreads(splitThreads, 'NP-2001', t0 + 1000).length, 2);
  assert.equal(filterThreadsByChannel(splitThreads, 'owner', t0 + 1000).length, 1);
  assert.equal(filterThreadsByChannel(splitThreads, 'manager', t0 + 1000).length, 1);
  assert.equal(filterThreadsByChannel(splitThreads, 'owner', t0 + 1000)[0].messages[0].text, 'Hi Owner, great fabric quality!');
  assert.equal(filterThreadsByChannel(splitThreads, 'manager', t0 + 1000)[0].messages[0].text, 'Hi Manager, please deliver after 4 PM.');

  // Owner reads & replies in Owner box; Manager unread stays 1
  const ownerRead = markDirectChatRead(splitThreads, 'NP-2001', 'owner', 'owner', t0 + 2000);
  splitThreads = ownerRead.threads;
  assert.equal(managerTotalChatUnread(splitThreads, 'owner', t0 + 2000), 0);
  assert.equal(managerTotalChatUnread(splitThreads, 'manager', t0 + 2000), 1);

  const ownerReply = appendDirectChatMessage(splitThreads, {
    channel: 'owner',
    customerNumber: 'NP-2001',
    customerName: 'Sita Gurung',
    customerPhone: '9811111111',
    district: 'Pokhara',
    senderRole: 'owner',
    senderLabel: 'Store Owner',
    text: 'Thank you so much Sita!',
    nowMs: t0 + 3000
  });
  assert.ok(ownerReply);
  splitThreads = ownerReply.threads;
  assert.equal(findThreadForCustomer(splitThreads, 'NP-2001', t0 + 3000, 'owner')?.unreadForCustomer, 1);
  assert.equal(findThreadForCustomer(splitThreads, 'NP-2001', t0 + 3000, 'manager')?.unreadForCustomer, 0);

  // Manager replies in Manager box too
  const managerReply = appendDirectChatMessage(splitThreads, {
    channel: 'manager',
    customerNumber: 'NP-2001',
    customerName: 'Sita Gurung',
    customerPhone: '9811111111',
    district: 'Pokhara',
    senderRole: 'manager',
    senderLabel: 'Authorized Manager',
    text: 'Noted, rider will arrive at 4:30 PM.',
    nowMs: t0 + 4000
  });
  assert.ok(managerReply);
  splitThreads = managerReply.threads;

  // Customer reading Owner profile clears ONLY Owner unread, leaving Manager unread at 1
  const custReadsOwner = markDirectChatRead(splitThreads, 'NP-2001', 'customer', 'owner', t0 + 5000);
  splitThreads = custReadsOwner.threads;
  assert.equal(findThreadForCustomer(splitThreads, 'NP-2001', t0 + 5000, 'owner')?.unreadForCustomer, 0);
  assert.equal(findThreadForCustomer(splitThreads, 'NP-2001', t0 + 5000, 'manager')?.unreadForCustomer, 1);
}

// 7. Read receipts (Sent -> Read) and timestamps across Owner & Manager chats
import {
  formatChatDayHeading,
  formatChatTimestamp,
  getMessageReadAt,
  isMessageReadByRecipient
} from '../src/utils/directChatHelpers';

{
  let rThreads: DirectChatThread[] = [];
  const step1 = appendDirectChatMessage(rThreads, {
    channel: 'owner',
    customerNumber: 'NP-3001',
    customerName: 'Kiran Thapa',
    customerPhone: '9800003001',
    district: 'Kathmandu',
    senderRole: 'customer',
    senderLabel: 'Kiran Thapa',
    text: 'Is blue M available?',
    nowMs: t0
  });
  assert.ok(step1);
  rThreads = step1.threads;
  assert.equal(isMessageReadByRecipient(step1.thread, step1.message), false, 'New customer message starts as Sent (unread)');
  assert.equal(getMessageReadAt(step1.thread, step1.message), undefined);

  // Owner reads the thread -> customer message transitions to Read with readAt timestamp
  const step2 = markDirectChatRead(rThreads, 'NP-3001', 'owner', 'owner', t0 + 2000);
  assert.equal(step2.changed, true);
  rThreads = step2.threads;
  const ownerThreadAfterRead = findThreadForCustomer(rThreads, 'NP-3001', t0 + 2000, 'owner');
  assert.ok(ownerThreadAfterRead);
  assert.equal(isMessageReadByRecipient(ownerThreadAfterRead, ownerThreadAfterRead.messages[0]), true);
  assert.equal(getMessageReadAt(ownerThreadAfterRead, ownerThreadAfterRead.messages[0]), new Date(t0 + 2000).toISOString());

  // Re-reading without new messages is idempotent (changed === false)
  const step2Repeat = markDirectChatRead(rThreads, 'NP-3001', 'owner', 'owner', t0 + 2500);
  assert.equal(step2Repeat.changed, false);

  // Owner replies -> reply itself is unread by customer until customer reads it
  const step3 = appendDirectChatMessage(rThreads, {
    channel: 'owner',
    customerNumber: 'NP-3001',
    customerName: 'Kiran Thapa',
    customerPhone: '9800003001',
    district: 'Kathmandu',
    senderRole: 'owner',
    senderLabel: 'Store Owner',
    text: 'Yes! Ready to dispatch today.',
    nowMs: t0 + 4000
  });
  assert.ok(step3);
  rThreads = step3.threads;
  assert.equal(isMessageReadByRecipient(step3.thread, step3.thread.messages[0]), true);
  assert.equal(isMessageReadByRecipient(step3.thread, step3.message), false, 'New owner reply starts as Sent (unread by customer)');

  // Customer reads -> owner reply transitions to Read
  const step4 = markDirectChatRead(rThreads, 'NP-3001', 'customer', 'owner', t0 + 7000);
  assert.equal(step4.changed, true);
  assert.ok(step4.thread);
  assert.equal(isMessageReadByRecipient(step4.thread, step4.thread.messages[1]), true);
  assert.equal(getMessageReadAt(step4.thread, step4.thread.messages[1]), new Date(t0 + 7000).toISOString());

  // Timestamp & day heading helpers across midnight
  const nextDayMs = t0 + 24 * 60 * 60 * 1000;
  assert.equal(formatChatDayHeading(new Date(nextDayMs).toISOString(), nextDayMs), 'Today');
  assert.equal(formatChatDayHeading(new Date(t0).toISOString(), nextDayMs), 'Yesterday');
  assert.ok(formatChatTimestamp(new Date(t0).toISOString(), nextDayMs).startsWith('Yesterday, '));
  assert.ok(!formatChatTimestamp(new Date(nextDayMs).toISOString(), nextDayMs).startsWith('Yesterday'));
}

console.log('ALL DIRECT CHAT TESTS PASSED');
