import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  labelOrNull,
  requireList,
} from '../../common/integrations/upstream.util';
import type { OpenmaintService } from '../../integrations/openmaint/openmaint.service';
import { isExternalEmployeeType } from './constants/supervision-roles.constants';
import type { MaintenanceEmployee } from './maintenance-integration.types';

const TEAM_IDS_VARIABLE = 'OPENMAINT_MAINTENANCE_TEAM_IDS';

const logger = new Logger('MaintenanceEmployees');

/** Equipos de mantenimiento configurados (opcional): solo ordenan, no restringen. */
export const parseTeamIds = (config: ConfigService): number[] => {
  const raw = config.get<string>(TEAM_IDS_VARIABLE)?.trim() ?? '';
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const ids = parts.filter((id) => /^\d+$/.test(id) && Number(id) > 0);
  if (ids.length < parts.length) {
    logger.warn(`${TEAM_IDS_VARIABLE} tiene entradas inválidas; se ignoran`);
  }

  return [...new Set(ids.map(Number))];
};

/** Todos los empleados; `isSupplier` marca a proveedores y clientes (no asignables). */
export const loadMaintenanceEmployees = async (
  openmaint: OpenmaintService,
  sessionId: string,
  run: <T>(read: () => Promise<T>) => Promise<T> = (read) => read(),
): Promise<MaintenanceEmployee[]> => {
  const response = await run(() => openmaint.getEmployees(sessionId));

  // `limit=500` en la fuente: si hay más, la lista quedaría incompleta.
  const total = (response as { meta?: { total?: number } }).meta?.total;
  if (total !== undefined && total > requireList(response).length) {
    throw new Error('la fuente tiene más empleados de los leídos');
  }

  const employees = new Map(requireList(response).map((e) => [e._id, e]));
  return [...employees.values()].map((employee) => ({
    id: employee._id,
    name: employee.Description?.trim() || String(employee._id),
    team:
      employee.Team != null
        ? { id: employee.Team, name: labelOrNull(employee._Team_description) }
        : null,
    isSupplier: isExternalEmployeeType(employee._type),
  }));
};
