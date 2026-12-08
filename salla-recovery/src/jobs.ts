import { purgeOldEvents, syncCarts } from './lib/service';
import { getSettings } from './lib/settings';

/** Salla abandoned-cart sync every 30 min (first run after 1 min), daily purge of old events. */
export function startJobs() {
  if (process.env.NODE_ENV === 'test' || process.env.DISABLE_JOBS === 'true') return;
  const sync = async () => {
    try {
      const s = await getSettings();
      if (s.sallaVerifiedAt) await syncCarts();
    } catch (e) {
      console.warn('[jobs] Salla sync failed:', (e as Error).message);
    }
  };
  setTimeout(sync, 60_000);
  setInterval(sync, 30 * 60_000);
  setInterval(() => purgeOldEvents().catch(() => undefined), 24 * 3600_000);
}
