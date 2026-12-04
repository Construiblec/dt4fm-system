export type LogMarkKind = 'pause' | 'resume' | 'restart';

export type LogMark = {
  kind: LogMarkKind;
  /** Posición en el texto: ordena las marcas de ambos formatos. */
  index: number;
  at: Date;
  /** Las horas legibles van sin segundos. */
  precision: 'second' | 'minute';
  /** Solo en las pausas. */
  reason: string | null;
};

const KINDS: Record<string, LogMarkKind> = {
  Pausado: 'pause',
  Reanudado: 'resume',
  Reiniciado: 'restart',
};

// `[Pausado: 2026-08-19 | 10:20]: motivo`; el reinicio añade `| 25min` dentro del corchete.
const CURRENT_MARK =
  /\[(Pausado|Reanudado|Reiniciado):\s*(\d{4})-(\d{2})-(\d{2})\s*\|\s*(\d{1,2}):(\d{2})[^\]]*\](?::[ \t]*([^\r\n]*))?/g;
// Formato anterior: `[Reanudado]: <ISO>`.
const LEGACY_MARK = /\[(Pausado|Reanudado)\]:[ \t]*(\S+)(?:[ \t]+([^\r\n]*))?/g;
// Las marcas se escriben y leen en hora de Ecuador (UTC-5 fijo, sin horario de verano).
const LOG_TIMEZONE = 'America/Guayaquil';
const LOG_UTC_OFFSET = '-05:00';
const ISO_START = /^\d{4}-\d{2}-\d{2}T/;

/**
 * Marcas de pausa, reanudación y reinicio de la bitácora, en orden de aparición.
 * La hora de las marcas va sin zona y se lee como hora de Guayaquil. Con
 * `utcCutoff`, las que leídas como UTC caen antes del corte se leen como UTC.
 */
export const parseLogMarks = (
  notes: string | null | undefined,
  utcCutoff?: Date | null,
): LogMark[] => {
  const text = notes ?? '';
  const marks: LogMark[] = [];
  const add = (mark: LogMark) => {
    if (!Number.isNaN(mark.at.getTime())) marks.push(mark);
  };

  for (const match of text.matchAll(CURRENT_MARK)) {
    const kind = KINDS[match[1]];
    const [year, month, day, hour, minute] = match.slice(2, 7).map(Number);
    const pad = (n: number) => String(n).padStart(2, '0');
    const local = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00`;
    const asUtc = new Date(`${local}Z`);
    const at =
      utcCutoff && asUtc < utcCutoff
        ? asUtc
        : new Date(`${local}${LOG_UTC_OFFSET}`);
    // Mes, día, hora o minuto imposibles se ignoran en vez de desbordarse a otra fecha.
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      hour > 23 ||
      minute > 59 ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      continue;
    }
    add({
      kind,
      index: match.index ?? 0,
      at,
      precision: 'minute',
      reason: kind === 'pause' ? match[7]?.trim() || null : null,
    });
  }

  for (const match of text.matchAll(LEGACY_MARK)) {
    const kind = KINDS[match[1]];
    // Una pausa antigua sin fecha lleva solo el motivo: no hay instante que dar.
    if (kind === 'pause' && !ISO_START.test(match[2])) continue;
    add({
      kind,
      index: match.index ?? 0,
      at: new Date(match[2]),
      precision: 'second',
      reason: kind === 'pause' ? match[3]?.trim() || null : null,
    });
  }

  return marks.sort((a, b) => a.index - b.index);
};

/** `2026-08-19 | 10:20`, en hora de Guayaquil. */
export const formatLogTimestamp = (isoDate: string): string => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: LOG_TIMEZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(new Date(isoDate))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} | ${parts.hour}:${parts.minute}`;
};

/** Corte opcional (ISO) de `CLEANING_LOG_TZ_CUTOFF`; `null` si falta o es inválido. */
export const parseUtcCutoff = (
  value: string | null | undefined,
): Date | null => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
