// Relative dates are worked out here, in code. Language models are bad at date arithmetic,
// so the agent sends words like "today", "today-30d" or "startOfMonth" and we turn them
// into real dates. Weeks start on Monday (ISO, as in DACH).

import { InputError } from "../odata.js";

const DAY = 86_400_000;

function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export const DATE_WORDS =
  "YYYY-MM-DD, today, yesterday, tomorrow, today+7d, today-30d, today+2w, today-3m, startOfWeek, endOfWeek, startOfMonth, endOfMonth, startOfQuarter, endOfQuarter, startOfYear, endOfYear, startOfLastMonth, endOfLastMonth, startOfLastYear, endOfLastYear";

/** Resolve a date expression to YYYY-MM-DD. `now` is injectable for tests. */
export function resolveDate(input: string, now: Date = new Date()): string {
  const v = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(`${v}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || iso(d) !== v) throw new InputError(`"${input}" is not a real date.`);
    return v;
  }
  const today = utcDay(now);
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const dow = (today.getUTCDay() + 6) % 7; // Monday = 0
  const q = Math.floor(m / 3) * 3;
  const fixed: Record<string, Date> = {
    today,
    yesterday: new Date(today.getTime() - DAY),
    tomorrow: new Date(today.getTime() + DAY),
    startofweek: new Date(today.getTime() - dow * DAY),
    endofweek: new Date(today.getTime() + (6 - dow) * DAY),
    startofmonth: new Date(Date.UTC(y, m, 1)),
    endofmonth: new Date(Date.UTC(y, m + 1, 0)),
    startofquarter: new Date(Date.UTC(y, q, 1)),
    endofquarter: new Date(Date.UTC(y, q + 3, 0)),
    startofyear: new Date(Date.UTC(y, 0, 1)),
    endofyear: new Date(Date.UTC(y, 11, 31)),
    startoflastmonth: new Date(Date.UTC(y, m - 1, 1)),
    endoflastmonth: new Date(Date.UTC(y, m, 0)),
    startoflastyear: new Date(Date.UTC(y - 1, 0, 1)),
    endoflastyear: new Date(Date.UTC(y - 1, 11, 31)),
  };
  const key = v.toLowerCase().replace(/[\s_]/g, "");
  if (fixed[key]) return iso(fixed[key]);
  const rel = /^today([+-])(\d{1,4})([dwmy])$/.exec(key);
  if (rel) {
    const n = Number(rel[2]) * (rel[1] === "-" ? -1 : 1);
    const unit = rel[3];
    if (unit === "d") return iso(new Date(today.getTime() + n * DAY));
    if (unit === "w") return iso(new Date(today.getTime() + n * 7 * DAY));
    if (unit === "m") return iso(new Date(Date.UTC(y, m + n, Math.min(today.getUTCDate(), new Date(Date.UTC(y, m + n + 1, 0)).getUTCDate()))));
    return iso(new Date(Date.UTC(y + n, m, today.getUTCDate())));
  }
  throw new InputError(`Date "${input}" is not understood. Use one of: ${DATE_WORDS}.`);
}
