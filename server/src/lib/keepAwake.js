import { logger } from './logger.js';

/**
 * Render's free plan puts a web service to sleep after 15 minutes without a request, and the next
 * visitor waits about a minute for it to wake. While the service is awake this asks its own public
 * /api/health address every few minutes, which counts as traffic and stops it sleeping.
 *
 * It cannot wake a service that is already asleep (nothing is running to send the request), so pair
 * it with a free outside monitor (UptimeRobot or cron-job.org, every 5 minutes, on the same address).
 * @param {{url: string, everyMs?: number, fetchImpl?: typeof fetch}} opts
 * @returns {() => void} stop
 */
export function startKeepAwake({ url, everyMs = 4 * 60_000, fetchImpl = fetch }) {
  const target = `${url.replace(/\/+$/, '')}/api/health`;
  const ping = async () => {
    try {
      const res = await fetchImpl(target, { signal: AbortSignal.timeout(15_000) });
      logger.debug({ status: res.status }, 'Keep-awake ping');
    } catch (err) {
      logger.warn({ err: err.message }, 'Keep-awake ping failed');
    }
  };
  const timer = setInterval(ping, everyMs);
  timer.unref();
  logger.info({ target, everyMs }, 'Keep-awake ping started');
  return () => clearInterval(timer);
}
