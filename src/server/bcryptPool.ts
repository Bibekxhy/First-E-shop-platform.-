import { Worker } from 'node:worker_threads';
import os from 'node:os';
import bcrypt from 'bcryptjs';

type JobKind = 'compare' | 'hash';

interface PendingJob {
  id: number;
  kind: JobKind;
  a: string;
  b: string | number;
  resolve: (value: any) => void;
  reject: (err: unknown) => void;
}

interface PoolSlot {
  worker: Worker;
  busy: boolean;
  currentJob: PendingJob | null;
}

const WORKER_SCRIPT = `
import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

if (parentPort) {
  parentPort.on('message', async (msg) => {
    try {
      if (msg.kind === 'compare') {
        const result = await bcrypt.compare(String(msg.a ?? ''), String(msg.b ?? ''));
        parentPort.postMessage({ id: msg.id, ok: true, result });
      } else if (msg.kind === 'hash') {
        const result = await bcrypt.hash(String(msg.a ?? ''), Number(msg.b) || 10);
        parentPort.postMessage({ id: msg.id, ok: true, result });
      } else {
        parentPort.postMessage({ id: msg.id, ok: false, error: 'Unknown job kind' });
      }
    } catch (err) {
      parentPort.postMessage({ id: msg.id, ok: false, error: err && err.message ? err.message : String(err) });
    }
  });
}
`;

const MAX_PENDING_QUEUE = 1000;
const configuredSize = Number(process.env.BCRYPT_WORKERS);
const POOL_SIZE =
  Number.isFinite(configuredSize) && configuredSize > 0
    ? Math.min(8, Math.floor(configuredSize))
    : Math.max(2, Math.min(4, os.cpus().length || 2));

const slots: PoolSlot[] = [];
const queue: PendingJob[] = [];
const inFlightById = new Map<number, { slot: PoolSlot; job: PendingJob }>();
let nextJobId = 1;
let initialized = false;
let shuttingDown = false;
let workersDisabled = false;

function spawnSlot(index: number): PoolSlot | null {
  if (shuttingDown || workersDisabled) return null;
  try {
    const worker = new Worker(WORKER_SCRIPT, { eval: true });
    worker.unref();
    const slot: PoolSlot = { worker, busy: false, currentJob: null };

    worker.on('message', (msg: { id: number; ok: boolean; result?: any; error?: string }) => {
      const active = inFlightById.get(msg.id);
      if (active) {
        inFlightById.delete(msg.id);
        slot.busy = false;
        slot.currentJob = null;
        if (msg.ok) active.job.resolve(msg.result);
        else active.job.reject(new Error(msg.error || 'Bcrypt worker error'));
      } else {
        slot.busy = false;
        slot.currentJob = null;
      }
      pumpQueue();
    });

    const handleWorkerDown = (err?: unknown) => {
      const job = slot.currentJob;
      slot.busy = false;
      slot.currentJob = null;
      if (job) {
        inFlightById.delete(job.id);
        runFallback(job.kind, job.a, job.b).then(job.resolve, job.reject);
      }
      const slotPos = slots.indexOf(slot);
      if (!shuttingDown && slotPos !== -1) {
        const replacement = spawnSlot(index);
        if (replacement) {
          slots[slotPos] = replacement;
        } else {
          slots.splice(slotPos, 1);
          if (slots.length === 0) workersDisabled = true;
        }
        pumpQueue();
      } else if (err && slotPos !== -1) {
        slots.splice(slotPos, 1);
      }
    };

    worker.on('error', (err) => handleWorkerDown(err));
    worker.on('exit', (code) => {
      if (!shuttingDown && code !== 0) handleWorkerDown(new Error(`Bcrypt worker exited ${code}`));
    });

    return slot;
  } catch {
    workersDisabled = true;
    return null;
  }
}

function ensurePool(): boolean {
  if (shuttingDown || workersDisabled) return false;
  if (!initialized) {
    initialized = true;
    for (let i = 0; i < POOL_SIZE; i++) {
      const slot = spawnSlot(i);
      if (slot) slots.push(slot);
    }
    if (slots.length === 0) workersDisabled = true;
  }
  return slots.length > 0 && !workersDisabled;
}

function pumpQueue(): void {
  if (shuttingDown) return;
  while (queue.length > 0) {
    const free = slots.find((s) => !s.busy);
    if (!free) return;
    const job = queue.shift()!;
    free.busy = true;
    free.currentJob = job;
    inFlightById.set(job.id, { slot: free, job });
    try {
      free.worker.postMessage({ id: job.id, kind: job.kind, a: job.a, b: job.b });
    } catch {
      free.busy = false;
      free.currentJob = null;
      inFlightById.delete(job.id);
      runFallback(job.kind, job.a, job.b).then(job.resolve, job.reject);
    }
  }
}

async function runFallback(kind: JobKind, a: string, b: string | number): Promise<any> {
  if (kind === 'compare') return bcrypt.compare(String(a ?? ''), String(b ?? ''));
  return bcrypt.hash(String(a ?? ''), Number(b) || 10);
}

function enqueue(kind: JobKind, a: string, b: string | number): Promise<any> {
  if (!ensurePool() || queue.length >= MAX_PENDING_QUEUE) {
    return runFallback(kind, a, b);
  }
  return new Promise((resolve, reject) => {
    const job: PendingJob = { id: nextJobId++, kind, a, b, resolve, reject };
    queue.push(job);
    pumpQueue();
  });
}

export function bcryptCompare(plain: string, hash: string): Promise<boolean> {
  return enqueue('compare', String(plain ?? ''), String(hash ?? ''));
}

export function bcryptHash(plain: string, rounds = 10): Promise<string> {
  return enqueue('hash', String(plain ?? ''), rounds);
}

export function shutdownBcryptPool(): void {
  shuttingDown = true;
  while (queue.length > 0) {
    const job = queue.shift()!;
    runFallback(job.kind, job.a, job.b).then(job.resolve, job.reject);
  }
  for (const s of slots) {
    try { void s.worker.terminate(); } catch { /* ignore */ }
  }
  slots.length = 0;
}
