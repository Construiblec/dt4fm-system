import { Injectable } from '@nestjs/common';
import {
  composeFilter,
  equalsCondition,
  nullCondition,
  type FilterCondition,
} from '../../common/integrations/maint-filter.util';
import { upstreamStatus } from '../../common/integrations/upstream.util';
import { OpenmaintClient } from '../../integrations/openmaint/openmaint.client';
import {
  PREV_MAINT_CONFIG_CLASS,
  PREV_MAINT_DEF_CLASS,
  PREVENTIVE_MAINT_PROCESS,
} from '../preventive-maintenance/constants/preventive-maint.constants';
import { PREV_MAINT_TASK_CLASS } from '../preventive-maintenance/constants/checklist.constants';
import type { PreventiveMaintCard } from '../preventive-maintenance/preventive-maintenance.openmaint.service';
import type { PreventiveTargetType } from '../preventive-maintenance/utils/preventive-target.util';

/** Grupo de equipos o de espacios (`CISubset`). */
export type GroupCard = {
  _id: number;
  Code?: string | null;
  Description?: string | null;
  Site?: number | null;
  _Site_description?: string | null;
  _CIType_code?: string | null;
};

/** Cabecera del checklist. */
export type ChecklistDefCard = {
  _id: number;
  Description?: string | null;
};

/** Actividad del checklist. */
export type ActivityCard = {
  _id: number;
  Description?: string | null;
  PrevMaintDef?: number | null;
  ExecOrder?: number | null;
  Type?: number | null;
  LookupType?: number | null;
  _LookupType_description?: string | null;
};

/** Plan (`PrevMaintConfig`). */
export type PlanCard = {
  _id: number;
  Code?: string | null;
  Name?: string | null;
  Active?: boolean | null;
  ModifyAction?: number | null;
  Site?: number | null;
  _Site_description?: string | null;
  CISubset?: number | null;
  _CISubset_code?: string | null;
  _CISubset_description?: string | null;
  PrevMaintDef?: number | null;
  _PrevMaintDef_description?: string | null;
  Team?: number | null;
  _Team_description?: string | null;
  Frequency?: number | null;
  FrequencyUM?: number | null;
  FirstDueExecDate?: string | null;
  EndValidityDate?: string | null;
};

/** Activo, unidad o área común que atiende un plan. */
export type TargetCard = {
  _id: number;
  Code?: string | null;
  Description?: string | null;
  Building?: number | null;
  _Floor_description?: string | null;
  CISubset?: number | null;
  DisposalDate?: string | null;
};

type CardsResponse<T> = { data?: T[]; meta?: { total?: number } };

const PAGE_SIZE = 500;
/** Tope de seguridad por si un filtro falla y la clase se recorre entera. */
const MAX_PAGES = 20;

/** openMAINT responde 400 —no 404— si la tarjeta no existe o la sesión no puede verla. */
const isCardNotFound = (error: unknown): boolean => {
  const status = upstreamStatus(error);
  if (status === 404) return true;
  const data = (error as { response?: { data?: unknown } } | null)?.response
    ?.data;
  const message = (data as { messages?: { message?: string }[] } | undefined)
    ?.messages?.[0]?.message;
  return status === 400 && !!message?.includes('card not existing');
};

const TARGET_CLASSES: Record<PreventiveTargetType, string> = {
  asset: 'Asset',
  unit: 'Unit',
  common_area: 'CommonAreas',
};

/** Lecturas de openMAINT para planificar preventivos, siempre con la sesión del usuario. */
@Injectable()
export class PreventivePlanningOpenmaintService {
  constructor(private readonly client: OpenmaintClient) {}

  findGroups(sessionId: string, siteId: number): Promise<GroupCard[]> {
    return this.cards(sessionId, 'CISubset', [equalsCondition('Site', siteId)]);
  }

  findChecklists(sessionId: string): Promise<ChecklistDefCard[]> {
    return this.cards(sessionId, PREV_MAINT_DEF_CLASS, []);
  }

  findChecklist(
    sessionId: string,
    id: number,
  ): Promise<ChecklistDefCard | null> {
    return this.card(sessionId, PREV_MAINT_DEF_CLASS, id);
  }

  /** Actividades de un checklist o, sin `checklistId`, de todos. */
  findActivities(
    sessionId: string,
    checklistId?: number,
  ): Promise<ActivityCard[]> {
    return this.cards(
      sessionId,
      PREV_MAINT_TASK_CLASS,
      checklistId === undefined
        ? []
        : [equalsCondition('PrevMaintDef', checklistId)],
    );
  }

  findPlans(sessionId: string, siteId?: number): Promise<PlanCard[]> {
    return this.cards(
      sessionId,
      PREV_MAINT_CONFIG_CLASS,
      siteId === undefined ? [] : [equalsCondition('Site', siteId)],
    );
  }

  findPlan(sessionId: string, id: number): Promise<PlanCard | null> {
    return this.card(sessionId, PREV_MAINT_CONFIG_CLASS, id);
  }

  /** Activos vigentes del grupo: sin fecha de baja. */
  findGroupAssets(sessionId: string, groupId: number): Promise<TargetCard[]> {
    return this.cards(sessionId, TARGET_CLASSES.asset, [
      equalsCondition('CISubset', groupId),
      nullCondition('DisposalDate', true),
    ]);
  }

  findSpaces(
    sessionId: string,
    type: 'unit' | 'common_area',
    buildingId: number,
  ): Promise<TargetCard[]> {
    return this.cards(sessionId, TARGET_CLASSES[type], [
      equalsCondition('Building', buildingId),
    ]);
  }

  findTarget(
    sessionId: string,
    type: PreventiveTargetType,
    id: number,
  ): Promise<TargetCard | null> {
    return this.card(sessionId, TARGET_CLASSES[type], id);
  }

  /** Todos los preventivos generados desde el plan, en cualquier estado. */
  findPlanPreventives(
    sessionId: string,
    planId: number,
  ): Promise<PreventiveMaintCard[]> {
    return this.paged(
      sessionId,
      `/processes/${PREVENTIVE_MAINT_PROCESS}/instances`,
      [equalsCondition('PrevMaintConfig', planId)],
      { onlyGridAttrs: 'true' },
    );
  }

  private async card<T>(
    sessionId: string,
    className: string,
    id: number,
  ): Promise<T | null> {
    try {
      const response = (await this.client.get(
        `/classes/${className}/cards/${id}`,
        sessionId,
      )) as { data?: T };
      return response.data ?? null;
    } catch (error) {
      if (isCardNotFound(error)) return null;
      throw error;
    }
  }

  private cards<T>(
    sessionId: string,
    className: string,
    conditions: FilterCondition[],
  ): Promise<T[]> {
    return this.paged(sessionId, `/classes/${className}/cards`, conditions);
  }

  private async paged<T>(
    sessionId: string,
    path: string,
    conditions: FilterCondition[],
    extra: Record<string, string> = {},
  ): Promise<T[]> {
    const filter = composeFilter(conditions);
    const rows: T[] = [];

    for (let page = 0; page < MAX_PAGES; page++) {
      const params = new URLSearchParams({
        ...extra,
        start: String(rows.length),
        limit: String(PAGE_SIZE),
        ...(conditions.length ? { filter: JSON.stringify(filter) } : {}),
      });
      const response = (await this.client.get(
        `${path}?${params.toString()}`,
        sessionId,
      )) as CardsResponse<T>;

      if (!Array.isArray(response.data)) {
        throw new Error('openMAINT respondió sin listado');
      }
      rows.push(...response.data);

      const total = response.meta?.total;
      if (
        response.data.length < PAGE_SIZE ||
        total === undefined ||
        rows.length >= total
      ) {
        break;
      }
    }

    return rows;
  }
}
