// Wall-clock maths in the user's time zone. Times are stored as UTC milliseconds.
const fmts = {};
const fmt = tz => fmts[tz] ??= new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function validTz(tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return typeof tz === 'string' && tz.length > 0; } catch { return false; } }
export function local(ms, tz) {
  const p = Object.fromEntries(fmt(tz).formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, sec: +p.second };
}
const offset = (ms, tz) => { const l = local(ms, tz); return Date.parse(`${l.date}T${l.time}:${String(l.sec).padStart(2, '0')}Z`) - Math.floor(ms / 1000) * 1000; };
export function toUTC(date, time, tz) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(wall)) throw new Error('That is not a valid date and time.');
  const guess = wall - offset(wall, tz);
  return wall - offset(guess, tz);
}
export const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const hm = (ms, tz) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '');
