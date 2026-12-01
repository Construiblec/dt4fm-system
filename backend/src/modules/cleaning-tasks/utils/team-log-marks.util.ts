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
const ISO_START = /^\d{4}-\d{2}-\d{2}T/;

/**
 * Marcas de pausa, reanudación y reinicio de la bitácora, en orden de aparición.
 * La hora de las marcas se escribió sin zona, con la del servidor de la app: se
 * interpreta en la zona del servidor que lee, que se supone la misma.
 */
export const parseLogMarks = (notes: string | null | undefined): LogMark[] => {
  const text = notes ?? '';
  const marks: LogMark[] = [];
  const add = (mark: LogMark) => {
    if (!Number.isNaN(mark.at.getTime())) marks.push(mark);
  };

  for (const match of text.matchAll(CURRENT_MARK)) {
    const kind = KINDS[match[1]];
    const [year, month, day, hour, minute] = match.slice(2, 7).map(Number);
    const at = new Date(year, month - 1, day, hour, minute);
    // Mes, día, hora o minuto imposibles se ignoran en vez de desbordarse a otra fecha.
    if (
      hour > 23 ||
      minute > 59 ||
      at.getMonth() !== month - 1 ||
      at.getDate() !== day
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
