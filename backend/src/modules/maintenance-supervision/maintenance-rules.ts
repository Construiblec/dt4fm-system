import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import type {
  MaintenanceEmployee,
  MaintenanceKind,
} from './maintenance-integration.types';

export type PlanField =
  | 'employeeId'
  | 'plannedStartTime'
  | 'teamId'
  | 'priority'
  | 'category'
  | 'otherDescription';

/**
 * Estados (nombre público) en que cada campo se escribe sin pasos previos.
 * Fuera de ellos la fuente acepta el guardado pero descarta el campo.
 */
const WRITABLE: Record<
  MaintenanceKind,
  Partial<Record<PlanField, readonly string[]>>
> = {
  preventive: {
    employeeId: ['Planning', 'Acceptance', 'Execution', 'Suspension'],
    plannedStartTime: ['Acceptance'],
  },
  corrective: {
    employeeId: ['Assignment', 'Assigned', 'Execution'],
    teamId: ['Assignment'],
    plannedStartTime: ['Assignment'],
    priority: ['Assignment'],
    category: ['Assignment'],
    otherDescription: ['Assignment'],
  },
};

export const writableStatuses = (
  kind: MaintenanceKind,
  field: PlanField,
): readonly string[] => WRITABLE[kind][field] ?? [];

export const canWrite = (
  kind: MaintenanceKind,
  field: PlanField,
  status: string | null,
): boolean => status !== null && writableStatuses(kind, field).includes(status);

/** Segundos: la fuente no conserva los milisegundos. `null` = sin fecha. */
export const toSeconds = (value: string | null | undefined): number | null => {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : Math.floor(time / 1000);
};

/** El destino debe existir y no ser proveedor ni cliente; tampoco se le quita la orden a uno. */
export const assertReassignable = (
  employees: readonly MaintenanceEmployee[],
  currentId: number | null | undefined,
  nextId: number,
  currentIsSupplier?: boolean,
): void => {
  const next = employees.find((employee) => employee.id === nextId);
  if (!next) {
    throw new BadRequestException('El técnico no existe');
  }
  if (next.isSupplier) {
    throw new ConflictException(
      'No se puede asignar a un proveedor por esta vía',
    );
  }

  if (currentId == null) return;
  const current = employees.find((employee) => employee.id === currentId);
  const supplier = current ? current.isSupplier : currentIsSupplier;
  if (supplier === undefined) {
    throw new BadGatewayException(
      'No se pudo comprobar quién atiende la orden: comprobar antes de repetir',
    );
  }
  if (supplier) {
    throw new ConflictException(
      'La orden la atiende un proveedor y no se puede reasignar',
    );
  }
};

/** El equipo debe estar en alguna ficha cargada o en los equipos configurados. */
export const assertKnownTeam = (
  teamId: number | undefined,
  employees: readonly Pick<MaintenanceEmployee, 'team'>[],
  configuredTeamIds: readonly number[] = [],
): void => {
  if (
    teamId !== undefined &&
    !configuredTeamIds.includes(teamId) &&
    !employees.some((employee) => employee.team?.id === teamId)
  ) {
    throw new BadRequestException('teamId no es un equipo existente');
  }
};

/** Lo que falta para asignar un correctivo, con los valores ya fusionados. */
export const missingForAssign = (merged: {
  plannedStartTime?: string | null;
  priority?: unknown;
  categoryId?: unknown;
  subcategoryId?: unknown;
}): string[] => {
  const missing: string[] = [];
  if (!merged.plannedStartTime) missing.push('plannedStartTime');
  if (merged.priority == null) missing.push('priority');
  if (merged.categoryId == null || merged.subcategoryId == null) {
    missing.push('categoryId');
  }
  return missing;
};
