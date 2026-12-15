import { BUSINESS_TIMEZONE } from '../../push-notifications/scheduler/scheduler.constants';

/** Fecha de calendario en la zona del negocio, `YYYY-MM-DD`. */
export type LocalDate = string;

const DAY_MS = 86_400_000;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

const toUtcMs = (date: LocalDate): number => {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
};

const fromUtcMs = (ms: number): LocalDate =>
  new Date(ms).toISOString().slice(0, 10);

export const isLocalDate = (value: unknown): value is LocalDate =>
  typeof value === 'string' &&
  LOCAL_DATE.test(value) &&
  fromUtcMs(toUtcMs(value)) === value;

/** Fecha local de un instante; `null` si no es válido. */
export const toLocalDate = (
  instant: string | Date | null | undefined,
  timeZone = BUSINESS_TIMEZONE,
): LocalDate | null => {
  if (!instant) return null;
  const date = typeof instant === 'string' ? new Date(instant) : instant;
  if (Number.isNaN(date.getTime())) return null;
  // 'en-CA' formatea como YYYY-MM-DD.
  return date.toLocaleDateString('en-CA', { timeZone });
};

export const addDays = (date: LocalDate, days: number): LocalDate =>
  fromUtcMs(toUtcMs(date) + days * DAY_MS);

/** Suma meses; si el día no existe en el mes de llegada, queda en su último día. */
export const addMonths = (date: LocalDate, months: number): LocalDate => {
  const [year, month, day] = date.split('-').map(Number);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total - targetYear * 12;
  const lastDay = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0),
  ).getUTCDate();
  return fromUtcMs(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)));
};

/** Días de `from` a `to`; negativo si `to` es anterior. */
export const daysBetween = (from: LocalDate, to: LocalDate): number =>
  Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
