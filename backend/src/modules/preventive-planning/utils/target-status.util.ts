import {
  PM_OPEN_STATUS_IDS,
  PM_STATUS_IDS,
  type PmStatusId,
} from '../../preventive-maintenance/constants/preventive-maint.constants';
import type { PreventiveTargetType } from '../../preventive-maintenance/utils/preventive-target.util';
import type { LocalDate } from './local-date.util';

export type TargetStatus =
  | 'done'
  | 'in_progress'
  | 'not_executed'
  | 'pending'
  | 'overdue';

export const TARGET_STATUSES: TargetStatus[] = [
  'done',
  'in_progress',
  'not_executed',
  'pending',
  'overdue',
];

/** Lo que la regla necesita de cada preventivo del tramo. */
export type PeriodPreventive = {
  _id: number;
  ProcessStatus?: number | null;
  ExecEndDate?: string | null;
};

/**
 * Si un activo o espacio de la lista cuenta en un tramo: estuvo en ella algún
 * día del tramo. `null` = sin límite por ese lado.
 */
export const listedIn = (
  listed: { from: LocalDate | null; until: LocalDate | null },
  period: { start: LocalDate; end: LocalDate },
): boolean =>
  (!listed.from || listed.from <= period.end) &&
  (!listed.until || listed.until > period.start);

/** Los grupos de espacios se reconocen por código: sus Id cambian entre entornos. */
export const groupTargetType = (
  code: string | null | undefined,
): PreventiveTargetType => {
  if (code?.endsWith('-Units')) return 'unit';
  if (code?.endsWith('-CommonAreas')) return 'common_area';
  return 'asset';
};

const isOpen = (status?: number | null) =>
  status != null && PM_OPEN_STATUS_IDS.includes(status as PmStatusId);

/**
 * Estado de un activo o espacio en un tramo, con el preventivo que lo explica.
 * Un preventivo abierto sigue «en curso» aunque el tramo ya haya terminado.
 * `notExecuted` marca el «no ejecutado» que no sale de un preventivo abierto o
 * completado: la cancelación con motivo y el registro sin preventivo.
 */
export const targetStatus = <T extends PeriodPreventive>(
  preventives: T[],
  {
    periodEnded,
    notExecuted = false,
  }: { periodEnded: boolean; notExecuted?: boolean },
): { status: TargetStatus; preventive: T | null } => {
  const completed = preventives
    .filter((card) => card.ProcessStatus === PM_STATUS_IDS.COMPLETED)
    .sort((a, b) => (b.ExecEndDate ?? '').localeCompare(a.ExecEndDate ?? ''));
  if (completed.length > 0) {
    return { status: 'done', preventive: completed[0] };
  }

  const open = preventives.find((card) => isOpen(card.ProcessStatus));
  if (open) {
    return { status: 'in_progress', preventive: open };
  }

  if (notExecuted) {
    return { status: 'not_executed', preventive: null };
  }
  return { status: periodEnded ? 'overdue' : 'pending', preventive: null };
};

/** Cuántos activos o espacios hay en cada estado. */
export const countStatuses = (
  statuses: TargetStatus[],
): Record<TargetStatus, number> & { total: number } => {
  const counts = Object.fromEntries(
    TARGET_STATUSES.map((status) => [status, 0]),
  ) as Record<TargetStatus, number>;
  statuses.forEach((status) => counts[status]++);
  return { ...counts, total: statuses.length };
};
