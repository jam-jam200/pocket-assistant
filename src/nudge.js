// When an item should next be brought up.
import { local, toUTC, addDays } from './time.js';
export const PACE = { gentle: [3, 7, 14], steady: [1, 3, 7], daily: [1, 1, 1] };
export const DEFAULTS = { tz: 'UTC', time: '09:00', pace: 'steady', brief: '07:30' };
export const nudgeAt = (from, step, s) => toUTC(addDays(local(from, s.tz).date, PACE[s.pace][Math.min(step, 2)]), s.time, s.tz);
const tomorrow = (now, s) => toUTC(addDays(local(now, s.tz).date, 1), s.time, s.tz);
/** First reminder for a new or re-dated item. A task saved for a past time still comes back tomorrow. */
export function firstNext(item, now, s) {
  if (item.done) return null;
  if (item.at == null) return nudgeAt(now, item.step || 0, s);
  if (item.at > now) return item.at;
  return item.kind === 'task' ? tomorrow(now, s) : null;
}
/** What happens once a reminder has gone out and nobody has answered yet. */
export function afterFire(item, now, s) {
  if (item.at == null) return { step: item.step + 1, next: nudgeAt(now, item.step + 1, s) };
  return { step: item.step, next: item.kind === 'task' ? tomorrow(now, s) : null };
}
