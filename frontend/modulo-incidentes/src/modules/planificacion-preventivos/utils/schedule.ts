import type { FrequencyUnit } from "../types";

/**
 * Calendario de un plan a partir de lo que pide el formulario. Es la misma
 * cuenta que `plan-periods.util.ts` del backend, que el API no expone.
 */

const DAY_MS = 86_400_000;

const toUtcMs = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
};

const fromUtcMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && fromUtcMs(toUtcMs(value)) === value;

export const addDays = (date: string, days: number) =>
  fromUtcMs(toUtcMs(date) + days * DAY_MS);

/** Si el día no existe en el mes de llegada, queda en su último día. */
export const addMonths = (date: string, months: number) => {
  const [year, month, day] = date.split("-").map(Number);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total - targetYear * 12;
  const lastDay = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0),
  ).getUTCDate();
  return fromUtcMs(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)));
};

const daysBetween = (from: string, to: string) =>
  Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);

const wholeMonths = (start: string, end: string): number | null => {
  if (Number(start.slice(8, 10)) > 28) return null;
  const next = addDays(end, 1);
  const months =
    (Number(next.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(next.slice(5, 7)) -
    Number(start.slice(5, 7));
  return months > 0 && addMonths(start, months) === next ? months : null;
};

export type Schedule = {
  every: number;
  unit: FrequencyUnit;
  /** Fin del primer tramo. */
  firstDueDate: string;
  endDate: string | null;
};

/**
 * «N veces entre dos fechas», ambas incluidas: en meses si el rango son meses
 * enteros y la división es exacta; si no, en días. Lanza con el motivo.
 */
export const fromOccurrences = (
  start: string,
  end: string,
  times: number,
): Schedule => {
  if (!isDate(start) || !isDate(end) || end < start) {
    throw new RangeError("El rango de fechas no es válido");
  }
  if (!Number.isInteger(times) || times < 1) {
    throw new RangeError(
      "El número de veces debe ser un entero mayor que cero",
    );
  }

  const months = wholeMonths(start, end);
  if (months !== null && months % times === 0) {
    const every = months / times;
    return {
      every,
      unit: "months",
      firstDueDate: addDays(addMonths(start, every), -1),
      endDate: end,
    };
  }

  const totalDays = daysBetween(start, end) + 1;
  const every = Math.floor(totalDays / times);
  if (every < 1 || totalDays % times >= every) {
    throw new RangeError("No caben tantas veces en tramos iguales de días");
  }
  if (every > 366) {
    throw new RangeError("Cada tramo puede durar como mucho 366 días");
  }
  return {
    every,
    unit: "days",
    firstDueDate: addDays(start, every - 1),
    endDate: end,
  };
};

/** «Cada N unidades desde una fecha», sin fin. */
export const fromInterval = (
  start: string,
  every: number,
  unit: FrequencyUnit,
): Schedule => {
  if (!isDate(start)) throw new RangeError("La fecha de inicio no es válida");
  if (!Number.isInteger(every) || every < 1 || every > 366) {
    throw new RangeError("La frecuencia debe ser un entero entre 1 y 366");
  }
  const firstDueDate =
    unit === "months" || unit === "years"
      ? addDays(addMonths(start, unit === "years" ? every * 12 : every), -1)
      : addDays(start, (unit === "weeks" ? every * 7 : every) - 1);
  return { every, unit, firstDueDate, endDate: null };
};
