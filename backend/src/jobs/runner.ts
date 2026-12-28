import type { Collections } from '../services/collections.js';
import type { Config } from '../config.js';

// One process owns all writes. Approval, email delivery and reset cannot interleave.
// MongoDB transaction checks also protect approvals across different clients.
export class Serial {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn);
    this.tail = result.catch(() => undefined);
    return result;
  }
  async drain() {
    await this.tail;
  }
}
export function startJobs(c: Config, queue: Serial, mail: Collections) {
  const timers = new Set<NodeJS.Timeout>();
  let stopped = false;
  function schedule(fn: () => Promise<unknown>, delay: number, immediate = false) {
    const tick = async () => {
      timers.delete(timer);
      try {
        await queue.run(fn);
      } catch {
        console.warn('Background task failed. Check mailbox and database settings.');
      }
      if (!stopped) schedule(fn, delay);
    };
    const timer = setTimeout(tick, immediate ? 0 : delay);
    timers.add(timer);
  }
  if (c.MAIL_MODE === 'live') {
    schedule(() => mail.readInbox(), c.INBOX_POLL_SECONDS * 1000, true);
    if (c.REMINDER_INTERVAL_HOURS) schedule(() => mail.run(), c.REMINDER_INTERVAL_HOURS * 3600000);
  }
  return () => {
    stopped = true;
    for (const t of timers) clearTimeout(t);
  };
}
