import { MAINTENANCE_SUPERVISOR_ROLES } from '../maintenance-supervision/constants/supervision-roles.constants';
import { SUPERVISOR_ROLES as CLEANING_SUPERVISOR_ROLES } from '../cleaning-tasks/constants/roles.constants';

/** Tipo estable que se persiste en `notifications.type`. */
export const NOTIFICATION_TYPES = {
  CORRECTIVE_OPENED: 'corrective.opened',
  CORRECTIVE_ASSIGNED: 'corrective.assigned',
  CORRECTIVE_COMPLETED: 'corrective.completed',
  PREVENTIVE_PLANNING_30D: 'preventive.planning-30d',
  PREVENTIVE_PLANNING_2D: 'preventive.planning-2d',
  PREVENTIVE_ASSIGNED: 'preventive.assigned',
  PREVENTIVE_SUSPENDED: 'preventive.suspended',
  PREVENTIVE_RESUMED: 'preventive.resumed',
  CLEANING_ASSIGNED: 'cleaning.assigned',
  CLEANING_DELAYED: 'cleaning.delayed',
  CLEANING_COMPLETED: 'cleaning.completed',
  CLEANING_REOPENED: 'cleaning.reopened',
  CLEANING_CORRECTIONS_ASSIGNED: 'cleaning.corrections-assigned',
  CLEANING_CORRECTIONS_FIXED: 'cleaning.corrections-fixed',
  CLEANING_PLAN_UPDATED: 'cleaning.plan-updated',
  MAINTENANCE_PLAN_UPDATED: 'maintenance.plan-updated',
} as const;

export { MAINTENANCE_SUPERVISOR_ROLES, CLEANING_SUPERVISOR_ROLES };

/**
 * Los listados no tienen ruta propia (son sub-tabs en memoria del dashboard),
 * así que el deep link los selecciona por query param.
 */
export const DEEP_LINKS = {
  correctiveDetail: (id: string | number) =>
    `/supervisor-mantenimiento/corrective/${id}`,
  preventiveDetail: (id: string | number) =>
    `/supervisor-mantenimiento/preventive/${id}`,
  /** Ficha de la limpieza para AsistenteSL y SuperUser (ambos entran a esta ruta). */
  cleaningDetail: (id: string | number) => `/asistente-sl/tasks/${id}`,
  /** Inicio de la supervisión de una limpieza (solo SupervisorLimpieza). */
  cleaningSupervisionStart: (taskId: string | number) =>
    `/supervision/tarea/${taskId}`,
  /** Resumen de una supervisión (solo SupervisorLimpieza). */
  cleaningSupervisionSummary: (supervisionId: string | number) =>
    `/supervision/${supervisionId}`,
  /** Vista del operario con las novedades que tiene que corregir. */
  cleaningCorrections: (supervisionId: string | number) =>
    `/cleaning-corrections/${supervisionId}`,
  /** Vista del operario: la tarea abre en su pantalla previa, sin arrancar el tiempo. */
  cleaningTaskAssignee: (id: string | number) =>
    `/cleaning-tasks/${id}/execute`,
  /** Vista del técnico, distinta de la del supervisor. */
  preventiveDetailAssignee: (id: string | number) =>
    `/preventive-maintenance/${id}`,
  correctiveList: '/dashboard?tab=maintenance&kind=corrective',
  preventiveList: '/dashboard?tab=maintenance&kind=preventive',
  cleaningList: '/dashboard?tab=cleaning',
};

export type PushMessage = {
  type: string;
  title: string;
  body: string;
  deepLink: string | null;
  entityKind: 'corrective' | 'preventive' | 'cleaning';
  entityId: string;
};

// Une los segmentos disponibles con " · ", descartando los vacíos.
export const LOCATION_SEPARATOR = ' · ';

const stripCodePrefix = (segment: string): string => {
  const index = segment.indexOf(' - ');

  if (index === -1) {
    return segment;
  }

  // Si detrás del código no queda nada, se conserva el segmento tal cual.
  return segment.slice(index + 3).trim() || segment;
};

export const joinLocation = (
  ...parts: (string | null | undefined)[]
): string => {
  const clean = parts
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .map(stripCodePrefix);

  return clean.length > 0
    ? clean.join(LOCATION_SEPARATOR)
    : 'ubicación no especificada';
};

// ─── Correctivos ──────────────────────────────────────────────────────────────

export const correctiveOpened = (input: {
  id: string | number;
  requesterName: string;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CORRECTIVE_OPENED,
  title: 'Nueva Incidencia Reportada',
  body: `${input.requesterName} ha reportado un problema en ${input.location}`,
  deepLink: DEEP_LINKS.correctiveDetail(input.id),
  entityKind: 'corrective',
  entityId: String(input.id),
});

export const correctiveAssigned = (input: {
  id: string | number;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CORRECTIVE_ASSIGNED,
  title: 'Asignado: Mantenimiento Correctivo',
  body: `Realizar mantenimiento en ${input.location}`,
  deepLink: DEEP_LINKS.correctiveList,
  entityKind: 'corrective',
  entityId: String(input.id),
});

export const correctiveCompleted = (input: {
  id: string | number;
  assigneeName: string;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CORRECTIVE_COMPLETED,
  title: 'Completado: Mantenimiento Correctivo',
  body: `${input.assigneeName} ha terminado mantenimiento en ${input.location}`,
  deepLink: DEEP_LINKS.correctiveDetail(input.id),
  entityKind: 'corrective',
  entityId: String(input.id),
});

// ─── Preventivos ──────────────────────────────────────────────────────────────

export const preventivePlanning = (input: {
  id: string | number;
  planName: string;
  horizon: '30d' | '2d';
}): PushMessage => ({
  type:
    input.horizon === '30d'
      ? NOTIFICATION_TYPES.PREVENTIVE_PLANNING_30D
      : NOTIFICATION_TYPES.PREVENTIVE_PLANNING_2D,
  title: 'Asignar: Mantenimiento Preventivo',
  body:
    `Debes asignar un cesionario para ${input.planName} que comienza en ` +
    `${input.horizon === '30d' ? 'un mes' : 'dos días'}`,
  deepLink: DEEP_LINKS.preventiveDetail(input.id),
  entityKind: 'preventive',
  entityId: String(input.id),
});

export const preventiveAssigned = (input: {
  id: string | number;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.PREVENTIVE_ASSIGNED,
  title: 'Asignado: Mantenimiento Preventivo',
  body: `Realizar mantenimiento a ${input.location}`,
  deepLink: DEEP_LINKS.preventiveList,
  entityKind: 'preventive',
  entityId: String(input.id),
});

/** Varios preventivos de una misma ejecución: un solo aviso. */
export const preventivesAssigned = (input: {
  id: string | number;
  count: number;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.PREVENTIVE_ASSIGNED,
  title: 'Asignado: Mantenimiento Preventivo',
  body: `Tienes ${input.count} preventivos de ${input.location}`,
  deepLink: DEEP_LINKS.preventiveList,
  entityKind: 'preventive',
  entityId: String(input.id),
});

export const preventiveSuspended = (input: {
  id: string | number;
  assigneeName: string;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.PREVENTIVE_SUSPENDED,
  title: 'Suspendido: Mantenimiento Preventivo',
  body: `${input.assigneeName} ha suspendido mantenimiento a ${input.location}`,
  deepLink: DEEP_LINKS.preventiveDetail(input.id),
  entityKind: 'preventive',
  entityId: String(input.id),
});

/** Va al cesionario, así que enlaza a su vista y no a la del supervisor. */
export const preventiveResumed = (input: {
  id: string | number;
  supervisorName: string;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.PREVENTIVE_RESUMED,
  title: 'Reabierto: Mantenimiento Preventivo',
  body:
    `${input.supervisorName} ha reanudado la ejecución de mantenimiento a ` +
    `${input.location}`,
  deepLink: DEEP_LINKS.preventiveDetailAssignee(input.id),
  entityKind: 'preventive',
  entityId: String(input.id),
});

export type MaintenancePlanChange = 'removed' | 'rescheduled' | 'cancelled';

const PLAN_CHANGE_BODY: Record<MaintenancePlanChange, string> = {
  removed: 'Ya no tienes asignado el mantenimiento en',
  rescheduled: 'Cambió la fecha del mantenimiento en',
  cancelled: 'Se canceló el mantenimiento en',
};

/** Al técnico cuyo correctivo o preventivo cambia desde la API de integraciones. */
export const maintenancePlanUpdated = (input: {
  kind: 'corrective' | 'preventive';
  id: string | number;
  change: MaintenancePlanChange;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.MAINTENANCE_PLAN_UPDATED,
  title:
    input.kind === 'corrective'
      ? 'Plan actualizado: Mantenimiento Correctivo'
      : 'Plan actualizado: Mantenimiento Preventivo',
  body: `${PLAN_CHANGE_BODY[input.change]} ${input.location}`,
  deepLink:
    input.kind === 'corrective'
      ? DEEP_LINKS.correctiveList
      : DEEP_LINKS.preventiveList,
  entityKind: input.kind,
  entityId: String(input.id),
});

// ─── Limpieza ─────────────────────────────────────────────────────────────────

export const cleaningAssigned = (input: {
  id: string | number;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CLEANING_ASSIGNED,
  title: 'Asignada: Limpieza',
  body: `Realizar limpieza en ${input.location}`,
  deepLink: DEEP_LINKS.cleaningList,
  entityKind: 'cleaning',
  entityId: String(input.id),
});

export type CleaningPlanCounts = {
  assigned: number;
  rescheduled: number;
  removed: number;
  cancelled: number;
};

/** Resumen para un operario: no hay una sola limpieza, así que agrupa por él. */
export const cleaningPlanUpdated = (input: {
  cleaningEmployeeId: number;
  counts: CleaningPlanCounts;
}): PushMessage => {
  const { assigned, rescheduled, removed, cancelled } = input.counts;
  const parts: [number, string][] = [
    [assigned, 'asignada'],
    [rescheduled, 'reprogramada'],
    [removed, 'retirada'],
    [cancelled, 'cancelada'],
  ];

  return {
    type: NOTIFICATION_TYPES.CLEANING_PLAN_UPDATED,
    title: 'Plan actualizado: Limpieza',
    body: parts
      .filter(([count]) => count > 0)
      .map(([count, word]) => `${count} ${word}${count === 1 ? '' : 's'}`)
      .join(', '),
    deepLink: DEEP_LINKS.cleaningList,
    entityKind: 'cleaning',
    entityId: `plan-${input.cleaningEmployeeId}`,
  };
};

export const cleaningDelayed = (input: {
  id: string | number;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CLEANING_DELAYED,
  title: 'Retraso: Limpieza',
  body: `Tienes una limpieza por realizar en ${input.location}`,
  deepLink: DEEP_LINKS.cleaningList,
  entityKind: 'cleaning',
  entityId: String(input.id),
});

/**
 * `toSupervisionPanel` decide a dónde abre: SupervisorLimpieza va al inicio de
 * la supervisión; AsistenteSL y SuperUser, que no tienen ese panel, a la ficha.
 */
export const cleaningCompleted = (input: {
  id: string | number;
  employeeName: string;
  location: string;
  toSupervisionPanel?: boolean;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CLEANING_COMPLETED,
  title: 'Completada: Limpieza',
  body: `${input.employeeName} ha terminado una limpieza en ${input.location}`,
  deepLink: input.toSupervisionPanel
    ? DEEP_LINKS.cleaningSupervisionStart(input.id)
    : DEEP_LINKS.cleaningDetail(input.id),
  entityKind: 'cleaning',
  entityId: String(input.id),
});

/** Va al operario elegido como Corrector. `id` es la limpieza (entityKind cleaning). */
export const cleaningCorrectionsAssigned = (input: {
  id: string | number;
  supervisionId: string | number;
  location: string;
  findingsCount: number;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CLEANING_CORRECTIONS_ASSIGNED,
  title: 'Correcciones: Limpieza',
  body:
    input.findingsCount === 1
      ? `Tienes 1 corrección en ${input.location}`
      : `Tienes ${input.findingsCount} correcciones en ${input.location}`,
  deepLink: DEEP_LINKS.cleaningCorrections(input.supervisionId),
  entityKind: 'cleaning',
  entityId: String(input.id),
});

/** Va a SupervisorLimpieza cuando el Corrector pulsa «Resuelto». */
export const cleaningCorrectionsFixed = (input: {
  id: string | number;
  supervisionId: string | number;
  employeeName: string;
  location: string;
}): PushMessage => ({
  type: NOTIFICATION_TYPES.CLEANING_CORRECTIONS_FIXED,
  title: 'Corregida: Limpieza',
  body: `${input.employeeName} marcó como resueltas las correcciones en ${input.location}`,
  deepLink: DEEP_LINKS.cleaningSupervisionSummary(input.supervisionId),
  entityKind: 'cleaning',
  entityId: String(input.id),
});

/** Tope del motivo en el aviso: el sistema operativo corta los cuerpos largos. */
const MAX_REASON_LENGTH = 100;

const shorten = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** Va al operario, así que abre la tarea en su vista y no la del supervisor. */
export const cleaningReopened = (input: {
  id: string | number;
  location: string;
  reason?: string | null;
}): PushMessage => {
  const reason = input.reason?.trim();

  return {
    type: NOTIFICATION_TYPES.CLEANING_REOPENED,
    title: 'Reabierta: Limpieza',
    body:
      `Supervisión reabrió tu limpieza en ${input.location}` +
      (reason ? `: «${shorten(reason, MAX_REASON_LENGTH)}»` : ''),
    deepLink: DEEP_LINKS.cleaningTaskAssignee(input.id),
    entityKind: 'cleaning',
    entityId: String(input.id),
  };
};
