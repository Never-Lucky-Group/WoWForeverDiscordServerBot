import { logger } from '../lib/logger.js';

// Reports are kept for this long after their raid started; the data is for recent raids only.
export const RETENTION_DAYS = 28;
export const RETENTION_SECONDS = RETENTION_DAYS * 24 * 60 * 60;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

// Deletes reports older than RETENTION_DAYS. Returns how many were deleted.
export function purgeOldReports(store, now = Date.now()) {
  const cutoff = Math.floor(now / 1000) - RETENTION_SECONDS;
  const deleted = store.deleteReportsBefore(cutoff);
  if (deleted > 0) logger.info({ deleted, cutoff }, 'Deleted old Warcraft Logs reports');
  return deleted;
}

// Runs purgeOldReports() now and then every few hours until stopped.
export class LogsRetention {
  #timer = null;

  constructor({ store, now = () => Date.now() }) {
    this.store = store;
    this.now = now;
  }

  start() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.run(), CLEANUP_INTERVAL_MS);
    // Never keeps the process alive on its own.
    this.#timer.unref?.();
    this.run();
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
  }

  run() {
    try {
      return purgeOldReports(this.store, this.now());
    } catch (error) {
      logger.error({ err: error }, 'Failed to delete old Warcraft Logs reports');
      return 0;
    }
  }
}
