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
  /** Clase del activo (`Shower`, `WaterPump`…): un plan admite una sola. */
  _type?: string;
  Code?: string | null;
  Description?: string | null;
  Building?: number | null;
  _Floor_description?: string | null;
  CISubset?: number | null;
  DisposalDate?: string | null;
};

/** Sistema del edificio (`System` y sus subclases). */
export type SystemCard = {
  _id: number;
  _type?: string;
  Code?: string | null;
  Description?: string | null;
};

type RelationRow = {
  _type?: string;
  _sourceId?: number;
  _destinationId?: number;
};

type CardsResponse<T> = { data?: T[]; meta?: { total?: number } };

/** Actividad con la que arranca un `PreventiveMaint` creado por la API. */
const PM_OPENING_ACTIVITY = 'PM01-Opening';

/** Dominio 1:N que une un sistema con los activos que lo forman. */
const SYSTEM_ASSET_DOMAIN = 'SystemPlantAsset';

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

/** openMAINT para planificar preventivos, siempre con la sesión del usuario. */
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

  /** Activos vigentes del edificio, estén o no en un grupo. */
  findBuildingAssets(
    sessionId: string,
    buildingId: number,
  ): Promise<TargetCard[]> {
    return this.cards(sessionId, TARGET_CLASSES.asset, [
      equalsCondition('Building', buildingId),
      nullCondition('DisposalDate', true),
    ]);
  }

  findSystems(sessionId: string, buildingId: number): Promise<SystemCard[]> {
    return this.cards(sessionId, 'System', [
      equalsCondition('Building', buildingId),
    ]);
  }

  /**
   * Ids de los activos que forman el sistema. Las relaciones se piden por la
   * clase real de la tarjeta (`SistemaDeAgua`…): por `System` llegan vacías
   * (comprobado en el clon el 14/12).
   */
  async findSystemAssetIds(
    sessionId: string,
    system: SystemCard,
  ): Promise<number[]> {
    const systemId = system._id;
    const response = (await this.client.get(
      `/classes/${system._type ?? 'System'}/cards/${systemId}/relations`,
      sessionId,
    )) as CardsResponse<RelationRow>;
    if (!Array.isArray(response.data)) {
      throw new Error('openMAINT respondió sin listado');
    }
    return response.data
      .filter((row) => row._type === SYSTEM_ASSET_DOMAIN)
      .map((row) =>
        row._sourceId === systemId ? row._destinationId : row._sourceId,
      )
      .filter((id): id is number => typeof id === 'number');
  }

  /** Crea una tarjeta y devuelve su id. */
  async createCard(
    sessionId: string,
    className: string,
    body: Record<string, unknown>,
  ): Promise<number> {
    const response = (await this.client.post(
      `/classes/${className}/cards`,
      body,
      sessionId,
    )) as { data?: { _id?: number } };
    const id = response.data?._id;
    if (typeof id !== 'number') {
      throw new Error(`openMAINT no devolvió el id de la tarjeta ${className}`);
    }
    return id;
  }

  /**
   * Crea un preventivo en PM01 sin avanzarlo y devuelve su id. La API exige
   * `_type` y la actividad de apertura (comprobado en el clon el 14/12).
   */
  async createPreventive(
    sessionId: string,
    fields: Record<string, unknown>,
  ): Promise<number> {
    const response = (await this.client.post(
      `/processes/${PREVENTIVE_MAINT_PROCESS}/instances`,
      {
        _type: PREVENTIVE_MAINT_PROCESS,
        _activity: PM_OPENING_ACTIVITY,
        _advance: false,
        ...fields,
      },
      sessionId,
    )) as { data?: { _id?: number } };
    const id = response.data?._id;
    if (typeof id !== 'number') {
      throw new Error('openMAINT no devolvió el id del preventivo');
    }
    return id;
  }

  /** PUT parcial: openMAINT conserva los atributos que no llegan. */
  async updateCard(
    sessionId: string,
    className: string,
    id: number,
    body: Record<string, unknown>,
  ): Promise<void> {
    await this.client.put(`/classes/${className}/cards/${id}`, body, sessionId);
  }

  async deleteCard(
    sessionId: string,
    className: string,
    id: number,
  ): Promise<void> {
    await this.client.delete(`/classes/${className}/cards/${id}`, sessionId);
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
