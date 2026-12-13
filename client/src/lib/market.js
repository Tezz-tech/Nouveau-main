/** Forex and gold are shut from about 22:00 UTC on Friday until 22:00 UTC on Sunday. */
export function marketsClosed(now = new Date()) {
  const day = now.getUTCDay();
  const hour = now.getUTCHours();
  return day === 6 || (day === 5 && hour >= 22) || (day === 0 && hour < 22);
}
