import { stripDraftObservations } from './team-observations.util';
import { parseLogMarks } from './team-log-marks.util';

export type CleaningEventType =
  | 'start'
  | 'pause'
  | 'resume'
  | 'restart'
  | 'end';

export type RawCleaningEvent = {
  type: CleaningEventType;
  /** ISO UTC. */
  at: string;
  precision: 'second' | 'minute';
  reason: string | null;
};

const ENDED_PHASES = ['Completed', 'Reviewed'];

const validIso = (value: string | null | undefined): string | null => {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

/**
 * Eventos de ejecución de una limpieza, derivados de lo ya guardado: el inicio
 * sale solo de `ActualStartTime`; pausas, reanudaciones y reinicios, de la
 * bitácora (sin el borrador); el fin, de `ActualEndTime` si terminó.
 * Salen en orden lógico (start, marcas por su lugar en la bitácora, end), con
 * `at` creciente aunque las marcas solo tengan precisión de minuto.
 */
export const extractCleaningEvents = (
  card: {
    ActualStartTime?: string | null;
    ActualEndTime?: string | null;
    TeamObservations?: string | null;
  },
  phase: string,
  utcCutoff?: Date | null,
): RawCleaningEvent[] => {
  const events: RawCleaningEvent[] = [];

  const start = validIso(card.ActualStartTime);
  if (start) {
    events.push({
      type: 'start',
      at: start,
      precision: 'second',
      reason: null,
    });
  }

  for (const mark of parseLogMarks(
    stripDraftObservations(card.TeamObservations),
    utcCutoff,
  )) {
    events.push({
      type: mark.kind,
      at: mark.at.toISOString(),
      precision: mark.precision,
      reason: mark.reason,
    });
  }

  const end = validIso(card.ActualEndTime);
  if (end && ENDED_PHASES.includes(phase)) {
    events.push({ type: 'end', at: end, precision: 'second', reason: null });
  }

  // Una marca de minuto (15:00) no puede quedar antes del evento previo de la
  // misma limpieza (15:00:07): se sube a su hora, sin cambiar la precisión.
  let previous = 0;
  return events.map((event) => {
    const time = Math.max(Date.parse(event.at), previous);
    previous = time;
    return { ...event, at: new Date(time).toISOString() };
  });
};
