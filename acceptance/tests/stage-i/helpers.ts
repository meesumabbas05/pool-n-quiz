/** Stage I helpers: Asia/Karachi calendar dates (UTC+5, no daylight saving) for DoB tests. */

const KARACHI_OFFSET_MS = 5 * 3_600_000;

/** 'YYYY-MM-DD' of the given instant in Asia/Karachi. */
export function karachiDate(ms: number = Date.now()): string {
  return new Date(ms + KARACHI_OFFSET_MS).toISOString().slice(0, 10);
}

/** A 'YYYY-MM-DD' date shifted by whole days (calendar arithmetic in UTC, no time zone involved). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Run `fn(today)` with today's Asia/Karachi date. If the Karachi date changes while it runs
 * (a call made across midnight), it runs again, so a result never depends on the time of day.
 */
export async function withKarachiToday<T>(fn: (today: string) => Promise<T>, tries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    const before = karachiDate();
    const out = await fn(before);
    if (karachiDate() === before || i >= tries - 1) return out;
  }
}
