// Run: tsx scripts/test_topic.ts  - off-topic questions get a fixed reply with NO AI call; shop questions still reach the AI
import { runChat } from '../src/chatbot/server/chat.ts';
import { INITIAL_GROUPS } from './fixtures/demoCatalog.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };
const shop: any = { groups: INITIAL_GROUPS, settings: { shopName: 'TrendWear Nepal' } };
let calls = 0;
const generate = async () => { calls++; return { candidates: [{ content: { role: 'model', parts: [{ text: 'AI answer' }] } }], text: 'AI answer' }; };
const ask = async (text: string, prior: any[] = []) => { calls = 0; const r = await runChat({ generate: generate as any, model: 'm', shop, messages: [...prior, { role: 'user', text }] }); return { r, calls }; };

const OFF = ['Who is the prime minister of Nepal?', 'Write a python program to sort a list', 'What is the capital of France', 'Tell me a joke about cats',
  'Explain quantum physics to me', 'who won the football world cup', 'solve 25 times 4 plus 100 for my homework', 'give me a recipe for momo',
  'तिमी को हौ र नेपालको राजधानी के हो?', 'how do I hack a wifi network'];
for (const q of OFF) { const x = await ask(q); ok(`off-topic gets the fixed reply, 0 AI calls: "${q}"`, x.calls === 0 && x.r.toolCalls.includes('off_topic') && /TrendWear Nepal|TrendWear/.test(x.r.reply)); }

const ON = ['hello', 'hi', 'namaste', 'thanks', 'Do you have black jeans?', 'sasto tshirt dekhau', 'I want to buy a kurta for my wife', 'what is the price of the red shirt',
  'how do I place an order?', 'do you deliver to Pokhara', 'is cash on delivery available', 'can I return or exchange this', 'size M', 'कपडा देखाउनुस्', 'मलाई जुत्ता चाहियो', 'show me new arrivals for kids',
  'what time do you open', 'where is your shop located', 'winter jacket under 3000', 'mero lagi ramro sweater suggest gara', 'any discount offer', 'I need a gift for my brother wedding'];
for (const q of ON) { const x = await ask(q); ok(`shop question still reaches the assistant: "${q}"`, x.calls >= 1 || x.r.cards.length > 0); }

// Roman Nepali price talk is ambiguous, so it goes to the assistant (whose own rules then refuse it in one short sentence)
const amb = await ask('bitcoin ko price kati huncha kun coin kinnu'); ok('ambiguous Roman Nepali price question is let through (the AI prompt refuses it)', amb.calls >= 1);
const x = await ask('the blue one', [{ role: 'user', text: 'show me shirts' }, { role: 'assistant', text: 'Here are shirts' }]);
ok('short follow-up inside a shop conversation still works', x.calls >= 1);
const y = await ask('and who is the president of America today', [{ role: 'user', text: 'show me shirts' }, { role: 'assistant', text: 'Here are shirts' }]);
ok('long off-topic question inside a shop conversation is still refused', y.calls === 0);
if (failed) { console.log(failed, 'FAILED'); process.exit(1); } console.log('All topic checks passed.');
