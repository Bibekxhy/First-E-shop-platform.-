// Bounded concurrency gate & FIFO queue for transactional checkout RPCs.
// Smooths 1,000+ simultaneous checkout bursts so PostgreSQL / Supabase connection pools
// never get flooded or time out, while returning fast 503 backpressure only if truly saturated.

export interface CheckoutQueueStats {
  active: number;
  queued: number;
  maxConcurrent: number;
  maxQueue: number;
  completed: number;
  rejected: number;
}

export class CheckoutBusyError extends Error {
  readonly status = 503;
  readonly retryAfterSeconds: number;
  constructor(message = 'Checkout is very busy right now. Please try again in a few seconds.', retryAfterSeconds = 5) {
    super(message);
    this.name = 'CheckoutBusyError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function createCheckoutQueue(opts?: {
  maxConcurrent?: number;
  maxQueue?: number;
  maxWaitMs?: number;
}) {
  const maxConcurrent = Math.max(4, Number(opts?.maxConcurrent ?? process.env.CHECKOUT_MAX_CONCURRENT) || 35);
  const maxQueue = Math.max(50, Number(opts?.maxQueue ?? process.env.CHECKOUT_MAX_QUEUE) || 2500);
  const maxWaitMs = Math.max(2000, Number(opts?.maxWaitMs ?? process.env.CHECKOUT_QUEUE_WAIT_MS) || 18_000);

  let active = 0;
  let completed = 0;
  let rejected = 0;

  interface Waiter {
    resolve: () => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
    settled: boolean;
  }
  const waiters: Waiter[] = [];

  const pump = () => {
    while (active < maxConcurrent && waiters.length > 0) {
      const next = waiters.shift()!;
      if (next.settled) continue;
      next.settled = true;
      clearTimeout(next.timer);
      active++;
      next.resolve();
    }
  };

  const acquire = (): Promise<void> => {
    if (active < maxConcurrent) {
      active++;
      return Promise.resolve();
    }
    if (waiters.length >= maxQueue) {
      rejected++;
      return Promise.reject(new CheckoutBusyError('High checkout traffic right now. Please tap Place Order again in a moment.', 5));
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        settled: false,
        timer: setTimeout(() => {
          if (waiter.settled) return;
          waiter.settled = true;
          const idx = waiters.indexOf(waiter);
          if (idx !== -1) waiters.splice(idx, 1);
          rejected++;
          reject(new CheckoutBusyError('Checkout queue timed out due to heavy traffic. Please try again.', 5));
        }, maxWaitMs)
      };
      waiter.timer.unref?.();
      waiters.push(waiter);
    });
  };

  const release = () => {
    if (active > 0) active--;
    completed++;
    pump();
  };

  async function run<T>(fn: () => Promise<T>): Promise<T> {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  function stats(): CheckoutQueueStats {
    return {
      active,
      queued: waiters.length,
      maxConcurrent,
      maxQueue,
      completed,
      rejected
    };
  }

  return { run, stats };
}
