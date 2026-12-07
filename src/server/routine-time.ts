import type { RoutineSchedule } from '../shared/routines.js';
const formatters = new Map<string, Intl.DateTimeFormat>();
function parts(instant: number, zone: string) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, f);
  }
  const values = Object.fromEntries(
    f.formatToParts(instant).map((p) => [p.type, p.value]),
  );
  return {
    year: +values.year,
    month: +values.month,
    day: +values.day,
    hour: +values.hour,
    minute: +values.minute,
  };
}
export function localDate(now: number, zone: string) {
  const p = parts(now, zone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
function wallInstant(date: string, time: string, zone: string): number | null {
  const [y, m, d] = date.split('-').map(Number),
    [h, min] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min);
  const offsets = new Set<number>();
  for (const delta of [-48, -24, 0, 24, 48]) {
    const instant = wall + delta * 3600000,
      p = parts(instant, zone);
    offsets.add(
      Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - instant,
    );
  }
  const matches = [...offsets]
    .map((offset) => wall - offset)
    .filter((instant) => {
      const p = parts(instant, zone);
      return (
        p.year === y &&
        p.month === m &&
        p.day === d &&
        p.hour === h &&
        p.minute === min
      );
    })
    .sort((a, b) => a - b);
  return matches[0] ?? null;
}
/** DST gap: first valid minute on the same civil day. Fold: first occurrence only. */
export function scheduledInstant(
  date: string,
  time: string,
  zone: string,
): number | null {
  const exact = wallInstant(date, time, zone);
  if (exact !== null) return exact;
  const [h, m] = time.split(':').map(Number);
  for (let step = 1; step <= 180 && h * 60 + m + step < 1440; step++) {
    const minute = h * 60 + m + step;
    const instant = wallInstant(
      date,
      `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
      zone,
    );
    if (instant !== null) return instant;
  }
  return null;
}
export function nextRoutineRun(
  schedule: RoutineSchedule,
  zone: string,
  after: number,
): number | null {
  if (schedule.kind === 'once') {
    const instant = scheduledInstant(schedule.startDate, schedule.time, zone);
    return instant !== null && instant > after ? instant : null;
  }
  const anchor = Date.parse(schedule.startDate + 'T00:00:00Z'),
    today = Date.parse(localDate(after, zone) + 'T00:00:00Z');
  for (let i = 0; i < 3660; i++) {
    const day = Math.max(anchor, today) + i * 86400000,
      d = new Date(day),
      elapsed = Math.round((day - anchor) / 86400000);
    if (
      (schedule.kind === 'interval' || schedule.kind === 'custom') &&
      elapsed % schedule.everyDays !== 0
    )
      continue;
    if (
      (schedule.kind === 'weekly' || schedule.kind === 'custom') &&
      schedule.weekdays.length &&
      !schedule.weekdays.includes(d.getUTCDay())
    )
      continue;
    const instant = scheduledInstant(
      d.toISOString().slice(0, 10),
      schedule.time,
      zone,
    );
    if (instant !== null && instant > after) return instant;
  }
  throw new Error('No upcoming schedule occurrence.');
}
