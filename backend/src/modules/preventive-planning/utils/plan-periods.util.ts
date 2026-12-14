import { FREQUENCY_UNIT_IDS } from '../../preventive-maintenance/constants/preventive-maint.constants';
import {
  addDays,
  addMonths,
  daysBetween,
  isLocalDate,
  type LocalDate,
  toLocalDate,
} from './local-date.util';

export type FrequencyUnit = 'days' | 'weeks' | 'months' | 'years';

export const FREQUENCY_UNIT_BY_ID: Record<number, FrequencyUnit> = {
  [FREQUENCY_UNIT_IDS.DAYS]: 'days',
  [FREQUENCY_UNIT_IDS.WEEKS]: 'weeks',
  [FREQUENCY_UNIT_IDS.MONTHS]: 'months',
  [FREQUENCY_UNIT_IDS.YEARS]: 'years',
};

/** Calendario de un plan, en fechas locales. */
export type PlanSchedule = {
  /** Fin del primer tramo (`FirstDueExecDate`). */
  firstDue: LocalDate;
  /** Fin del último tramo (`EndValidityDate`); `null` si el plan no tiene fin. */
  endValidity: LocalDate | null;
  frequency: number;
  unit: FrequencyUnit;
};

/** Un tramo del plan; incluye sus dos fechas. */
export type PlanPeriod = { index: number; start: LocalDate; end: LocalDate };

/** Campos de `PrevMaintConfig` que definen sus tramos. */
export type PlanScheduleFields = {
  FirstDueExecDate?: string | null;
  EndValidityDate?: string | null;
  Frequency?: number | null;
  FrequencyUM?: number | null;
};

/** Tope de tramos por plan: uno diario de cinco años cabe. */
export const MAX_PERIODS = 2000;

const isPositiveInteger = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1;

/**
 * Fin del tramo `index` (0 = el primero; -1 = la víspera del primero). Los
 * meses se cuentan desde el día siguiente al primer fin, para que un fin de
 * mes siga cayendo en fin de mes.
 */
const periodEnd = (schedule: PlanSchedule, index: number): LocalDate => {
  const { firstDue, frequency, unit } = schedule;
  if (unit === 'months' || unit === 'years') {
    const months = unit === 'years' ? frequency * 12 : frequency;
    return addDays(addMonths(addDays(firstDue, 1), index * months), -1);
  }
  const days = unit === 'weeks' ? frequency * 7 : frequency;
  return addDays(firstDue, index * days);
};

/**
 * Tramos del plan. El primero termina en `firstDue` y empieza un intervalo
 * antes; cada uno dura `frequency` × `unit` y el último se alarga hasta
 * `endValidity`. Sin `endValidity`, llegan hasta el tramo que contiene `until`.
 */
export const buildPeriods = (
  schedule: PlanSchedule,
  until?: LocalDate,
): PlanPeriod[] => {
  if (!isPositiveInteger(schedule.frequency)) {
    throw new RangeError('La frecuencia debe ser un entero mayor que cero');
  }
  const last = schedule.endValidity;
  if (last === null && until === undefined) {
    throw new RangeError('Un plan sin fecha de fin necesita un límite');
  }
  if (last !== null && schedule.firstDue > last) {
    return [];
  }

  const periods: PlanPeriod[] = [];
  let start = addDays(periodEnd(schedule, -1), 1);

  for (let index = 0; ; index++) {
    const end = periodEnd(schedule, index);
    const done = last !== null ? end > last : start > (until as LocalDate);
    if (done) break;
    if (index === MAX_PERIODS) {
      throw new RangeError(`El plan pasa de ${MAX_PERIODS} tramos`);
    }
    periods.push({ index, start, end });
    start = addDays(end, 1);
  }

  if (last !== null) {
    periods[periods.length - 1].end = last;
  }
  return periods;
};

/** Calendario de una configuración de openMAINT; `null` si le falta algo para calcular tramos. */
export const scheduleFromConfig = (
  card: PlanScheduleFields,
): PlanSchedule | null => {
  const firstDue = toLocalDate(card.FirstDueExecDate);
  const unit =
    card.FrequencyUM == null
      ? undefined
      : FREQUENCY_UNIT_BY_ID[card.FrequencyUM];

  if (!firstDue || !unit || !isPositiveInteger(card.Frequency)) {
    return null;
  }
  return {
    firstDue,
    endValidity: toLocalDate(card.EndValidityDate),
    frequency: card.Frequency,
    unit,
  };
};

/** Meses enteros del rango, o `null`. Desde un día 29 a 31 los fines de mes no cuadran. */
const wholeMonths = (start: LocalDate, end: LocalDate): number | null => {
  if (Number(start.slice(8, 10)) > 28) return null;
  const next = addDays(end, 1);
  const months =
    (Number(next.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(next.slice(5, 7)) -
    Number(start.slice(5, 7));
  return months > 0 && addMonths(start, months) === next ? months : null;
};

/**
 * Convierte «N veces entre dos fechas» (ambas incluidas) en el calendario del
 * plan: en meses si el rango son meses enteros y la división es exacta; si
 * no, en días, y el último tramo se queda con los días sobrantes.
 */
export const scheduleFromOccurrences = (
  start: LocalDate,
  end: LocalDate,
  times: number,
): PlanSchedule & { endValidity: LocalDate; unit: 'months' | 'days' } => {
  if (!isLocalDate(start) || !isLocalDate(end) || end < start) {
    throw new RangeError('El rango de fechas no es válido');
  }
  if (!isPositiveInteger(times)) {
    throw new RangeError(
      'El número de veces debe ser un entero mayor que cero',
    );
  }

  const months = wholeMonths(start, end);
  if (months !== null && months % times === 0) {
    const frequency = months / times;
    return {
      firstDue: addDays(addMonths(start, frequency), -1),
      endValidity: end,
      frequency,
      unit: 'months',
    };
  }

  const totalDays = daysBetween(start, end) + 1;
  const frequency = Math.floor(totalDays / times);
  // Si sobran tantos días como dura un tramo, saldrían más tramos de los pedidos.
  if (frequency < 1 || totalDays % times >= frequency) {
    throw new RangeError('No caben tantas veces en tramos iguales de días');
  }
  return {
    firstDue: addDays(start, frequency - 1),
    endValidity: end,
    frequency,
    unit: 'days',
  };
};

/** Tramo que contiene la fecha, o `null` si cae fuera del plan. */
export const periodContaining = (
  periods: PlanPeriod[],
  date: LocalDate,
): PlanPeriod | null =>
  periods.find((period) => period.start <= date && date <= period.end) ?? null;

/**
 * Tramo de un preventivo: aquel cuyo fin es la fecha local de su
 * `DueExecEndDate`. La hora puede variar entre preventivos del mismo tramo.
 */
export const periodOfDue = (
  periods: PlanPeriod[],
  dueExecEndDate: string | null | undefined,
): PlanPeriod | null => {
  const date = toLocalDate(dueExecEndDate);
  return date === null
    ? null
    : (periods.find((period) => period.end === date) ?? null);
};
