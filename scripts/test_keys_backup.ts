// The daily copy of the login keys: made, checked, and put back only where something is missing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createKeysBackup } from '../src/ops/durable/keysBackup.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fail++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'));
const store = new MemoryDurableStore();
let reloaded = 0;
const kb = createKeysBackup({ dataDir: dir, store, reload: () => { reloaded++; } });

const tokens = [{ id: 'tok-bootstrap-master', name: 'boot' }, { id: 'tok-1', name: 'Manager phone', keyHash: 'abc' }];
const drivers = [{ id: 'd1', name: 'Ram', codeMac: 'mac1' }];
(async () => {
  let r: any = await kb.run();
  ok(!r.ok, 'nothing to copy yet is said plainly');
  fs.writeFileSync(path.join(dir, 'integration_tokens.json'), JSON.stringify(tokens));
  fs.writeFileSync(path.join(dir, 'driver_keys.json'), JSON.stringify(drivers));
  fs.writeFileSync(path.join(dir, 'driver_secret.key'), 'aa'.repeat(32));
  r = await kb.run();
  ok(r.ok && r.savedToCloud && r.files.length === 3, 'the three key files are copied to the disk and the cloud');
  r = await kb.run();
  ok(r.ok && r.unchanged, 'a second run with nothing changed makes no new copy');
  ok((await store.listBackups()).filter((b) => b.name.startsWith('keys-backup-')).length === 1, 'one copy in the cloud');

  // live files are never replaced
  r = await kb.restoreIfMissing();
  ok(r.restored.length === 0, 'with real keys on the disk nothing is restored');

  // a wiped disk: the shop made a fresh bootstrap key and has no drivers
  fs.writeFileSync(path.join(dir, 'integration_tokens.json'), JSON.stringify([{ id: 'tok-bootstrap-master', name: 'new boot' }]));
  fs.rmSync(path.join(dir, 'driver_keys.json')); fs.rmSync(path.join(dir, 'driver_secret.key'));
  fs.rmSync(path.join(dir, 'backups'), { recursive: true, force: true }); // the local copies went with the disk
  r = await kb.restoreIfMissing();
  ok(r.restored.includes('integration_tokens.json') && r.restored.includes('driver_keys.json') && r.restored.includes('driver_secret.key'), 'keys, driver keys and the driver secret come back from the cloud copy');
  ok(JSON.parse(fs.readFileSync(path.join(dir, 'integration_tokens.json'), 'utf8')).length === 2, 'the manager key list is the saved one');
  ok(fs.readFileSync(path.join(dir, 'driver_secret.key'), 'utf8') === 'aa'.repeat(32), 'the driver secret is the saved one');
  ok(reloaded === 1, 'the running server was told to read them again');

  // keep only the newest 14
  const fs2 = fs; void fs2;
  for (let i = 0; i < 17; i++) {
    fs.writeFileSync(path.join(dir, 'driver_keys.json'), JSON.stringify([...drivers, { id: 'x' + i, name: 'n', codeMac: 'm' + i }]));
    await new Promise((res) => setTimeout(res, 1100));
    await kb.run();
  }
  const local = fs.readdirSync(path.join(dir, 'backups', 'keys')).filter((n) => n.startsWith('keys-backup-'));
  ok(local.length <= 14, `only the newest 14 are kept on the disk (${local.length})`);
  console.log(fail ? `${fail} failed` : 'all passed');
  process.exit(fail ? 1 : 0);
})();
