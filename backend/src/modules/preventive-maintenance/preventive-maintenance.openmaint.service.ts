import { Injectable, Logger } from '@nestjs/common';
import FormData from 'form-data';
import {
  composeFilter,
  equalsCondition,
  instantRange,
  nullCondition,
  type FilterCondition,
  type InstantRange,
} from '../../common/integrations/maint-filter.util';
import { toImageDataUrl } from '../../common/utils/image-data-url.util';
import { OpenmaintClient } from '../../integrations/openmaint/openmaint.client';
import { TestDataVisibilityService } from '../../integrations/openmaint/test-data-visibility.service';
import {
  PREV_MAINT_TASK_CLASS,
  PREV_MAINT_TASKS_CLASS,
} from './constants/checklist.constants';
import {
  MAINTENANCE_MANUAL_CLASS,
  PM_STATUS_NAME_TO_ID,
  PmStatusId,
  PREV_MAINT_CONFIG_CLASS,
  PREVENTIVE_MAINT_PROCESS,
} from './constants/preventive-maint.constants';

/**
 * Instancia del proceso `PreventiveMaint` tal como la devuelve OpenMAINT.
 * Los atributos con prefijo `_` son las descripciones resueltas de las
 * referencias y lookups; el atributo sin prefijo es el ID numérico.
 */
export type PreventiveMaintCard = {
  _id: number;
  Number?: string | null;
  ShortDescr?: string | null;
  ProcessStatus?: number | null;
  _ProcessStatus_code?: string | null;
  _ProcessStatus_description?: string | null;
  _ProcessStatus_description_translation?: string | null;
  _FlowStatus_code?: string | null;
  Site?: number | null;
  _Site_description?: string | null;
  /** El atributo existe, pero en la instancia llega siempre nulo */
  Priority?: number | null;
  _Priority_description?: string | null;
  _Priority_description_translation?: string | null;
  Assignee?: number | null;
  _Assignee_description?: string | null;
  Team?: number | null;
  _Team_description?: string | null;
  /** Plan preventivo del que se generó la instancia */
  PrevMaintConfig?: number | null;
  _PrevMaintConfig_description?: string | null;
  /** Grupo de equipos o de espacios del plan */
  CISubset?: number | null;
  _CISubset_description?: string | null;
  CI?: number | null;
  _CI_description?: string | null;
  /** Activo o espacio de un preventivo individual; como mucho uno tiene valor */
  Asset?: number | null;
  _Asset_description?: string | null;
  Unit?: number | null;
  _Unit_description?: string | null;
  CommonArea?: number | null;
  _CommonArea_description?: string | null;
  OpeningDate?: string | null;
  ExpExecStartDate?: string | null;
  DueExecEndDate?: string | null;
  ExecStartDate?: string | null;
  ExecEndDate?: string | null;
  /** Motivo de la suspensión; solo tiene valor mientras el proceso está en PM04 */
  SuspensionReason?: number | null;
  _SuspensionReason_description?: string | null;
  _SuspensionReason_description_translation?: string | null;
  /** Bitácora en HTML. OpenMAINT la expone como `Register` y/o `_Register_html`. */
  Register?: string | null;
  _Register_html?: string | null;
  /** Presente solo si se pide `include_tasklist=true` */
  _tasklist?: PreventiveMaintTask[];
};

export type PreventiveMaintTask = {
  _id: string;
  _definition?: string;
  description?: string;
  writable?: boolean;
  performer?: string;
};

export type PreventiveMaintCardsResponse = {
  success?: boolean;
  data?: PreventiveMaintCard[];
  meta?: { total?: number };
};

export type PreventiveMaintCardResponse = {
  success?: boolean;
  data?: PreventiveMaintCard;
};

export type PreventiveMaintAttachment = {
  _id: string;
  name?: string;
  fileName?: string;
  /** Código de la categoría del DMS; la descripción viene ya traducida */
  category?: string;
  _category_description?: string;
  description?: string;
  author?: string;
  created?: string;
  modified?: string;
};

export type PreventiveMaintAttachmentsResponse = {
  success?: boolean;
  data?: PreventiveMaintAttachment[];
};

/** Plan preventivo del que se generó la instancia. */
export type PrevMaintConfigCard = {
  _id: number;
  Code?: string | null;
  Description?: string | null;
  /** Manual de mantenimiento, del que cuelgan los PDFs del equipo */
  MaintManual?: number | null;
  _MaintManual_description?: string | null;
};

export type PrevMaintConfigResponse = {
  success?: boolean;
  data?: PrevMaintConfigCard;
};

export type UploadedFile = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
};

/**
 * Actividad del checklist tal como viaja dentro del campo `Data` (un string
 * JSON) de la tarjeta `PrevMaintTasks`.
 *
 * El índice de firma preserva las claves que OpenMAINT añade y que la app no
 * interpreta: al guardar hay que devolverlas intactas o el registro se rompe.
 */
export type ChecklistRawItem = {
  TaskDef: number;
  Type: number;
  ExecOrder: number;
  Outcome: string | number | null;
  ND: boolean;
  Modified: boolean;
  /** Equipo de la fila: un plan sobre un grupo repite cada actividad por equipo */
  CI?: number | null;
  _TaskDef_description?: string | null;
  _CI_description?: string | null;
  [key: string]: unknown;
};

export type ChecklistCard = {
  _id: number;
  MaintProcess?: number;
  /** Array de `ChecklistRawItem` serializado */
  Data?: string | null;
};

export type ChecklistCardsResponse = {
  success?: boolean;
  data?: ChecklistCard[];
};

export type TaskDefinitionResponse = {
  success?: boolean;
  data?: {
    _id: number;
    Type?: number | null;
    LookupType?: number | null;
    /** Nombre del lookup a consultar, p. ej. `COMMON - Currency` */
    _LookupType_description?: string | null;
  };
};

export type LookupValue = {
  _id: number;
  code?: string | null;
  description?: string | null;
  _description_translation?: string | null;
  active?: boolean;
};

export type LookupValuesResponse = {
  success?: boolean;
  data?: LookupValue[];
};

export type FindByAssigneeOptions = {
  limit: number;
  offset: number;
  /** Estados a incluir. Vacío o ausente = sin filtro por estado. */
  statusIds?: PmStatusId[];
};

export type FindByEquipmentOptions = FindByAssigneeOptions & {
  /** Atributo por el que enlaza el equipo: `Asset`, `Unit`, `CommonArea`, `CISubset` o `CI` */
  equipmentAttr: string;
  equipmentId: number;
  /** Suma los preventivos de este grupo que lo cubrían entero, sin activo ni espacio propio. */
  wholeGroupId?: number | null;
};

export type FindAllOptions = FindByAssigneeOptions & {
  /**
   * `true` → solo los que ya tienen cesionario; `false` → solo los que no lo
   * tienen; `undefined` → sin filtrar.
   */
  assigned?: boolean;
  /** Instante desde el que se acepta `ExpExecStartDate`, incluido. */
  from?: string;
  /** Instante hasta el que se acepta `ExpExecStartDate`, incluido. */
  to?: string;
  /** Incluye lo que cuelga de edificios de prueba; por defecto se oculta. */
  includeTestData?: boolean;
};

/** Criterios de `count`. Sin ninguno cuenta todas las instancias. */
export type PreventiveCountOptions = {
  includeTestData?: boolean;
  statusIds?: PmStatusId[];
  /** `false` → solo los que no tienen cesionario; `true` → solo los que sí. */
  assigned?: boolean;
};

export type AdvanceOptions = {
  /** `_id` de la tarea activa (`_tasklist[0]._id`) */
  activityId: string;
  /** ID (no código) del lookup `Process - Action` */
  action: number;
  outcome?: number;
  notes?: string | null;
  /**
   * Atributos obligatorios del paso. OpenMAINT responde 200 y guarda los
   * atributos pero NO avanza el flujo si falta alguno (p. ej. `ExecEndDate`
   * en PM03).
   */
  fields?: Record<string, unknown>;
};

export type SaveFieldsOptions = {
  /** `_id` de la tarea activa (`_tasklist[0]._id`) */
  activityId: string;
  fields: Record<string, unknown>;
};

/** Criterios de `search`, la lectura completa que usa la API de integraciones. */
export type PreventiveSearchOptions = {
  limit: number;
  offset: number;
  /** Nombre estable del estado. */
  status?: string;
  assigned?: boolean;
  employeeId?: number;
  teamId?: number;
  /** `Site` */
  buildingId?: number;
  /** `Asset` o `CI` */
  assetId?: number;
  /** `PrevMaintConfig` */
  planId?: number;
  /** Cada rango es `[desde, hasta)` en instantes ISO. */
  opened?: InstantRange;
  planned?: InstantRange;
  due?: InstantRange;
  started?: InstantRange;
  ended?: InstantRange;
};

const INSTANCES_PATH = `/processes/${PREVENTIVE_MAINT_PROCESS}/instances`;
const CORRECTIVE_INSTANCES_PATH = '/processes/CorrectiveMaint/instances';

/** Lo que hace falta de un correctivo para no duplicarlo. */
export type LinkedCorrectiveCard = {
  _id: number;
  Number?: string | null;
  ProcessStatus?: number | null;
  Asset?: number | null;
  Unit?: number | null;
  CommonArea?: number | null;
};

/**
 * Gateway hacia el proceso `PreventiveMaint` de OpenMAINT.
 *
 * Concentra aquí la construcción de rutas, filtros y tipos crudos para que
 * `PreventiveMaintenanceService` solo tenga que traducir al contrato público.
 */
@Injectable()
export class PreventiveMaintenanceOpenmaintService {
  private readonly logger = new Logger(
    PreventiveMaintenanceOpenmaintService.name,
  );

  constructor(
    private readonly client: OpenmaintClient,
    private readonly testData: TestDataVisibilityService,
  ) {}

  /** Mantenimientos preventivos asignados a un empleado (`Assignee`). */
  async findByAssignee(
    sessionId: string,
    employeeId: number,
    { limit, offset, statusIds }: FindByAssigneeOptions,
  ): Promise<PreventiveMaintCardsResponse> {
    const params = new URLSearchParams({
      include_tasklist: 'false',
      onlyGridAttrs: 'true',
      start: String(offset),
      limit: String(limit),
      sort: JSON.stringify([{ property: 'Sorting', direction: 'DESC' }]),
      filter: JSON.stringify(this.buildAssigneeFilter(employeeId, statusIds)),
    });

    this.logger.log(
      `Consultando mantenimientos preventivos de Assignee=${employeeId}` +
        (statusIds?.length
          ? ` con ProcessStatus in [${statusIds.join(',')}]`
          : ''),
    );

    return (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as PreventiveMaintCardsResponse;
  }

  /**
   * Todos los preventivos visibles para la sesión, sin filtrar por `Assignee`.
   * Lo usa el panel del supervisor de mantenimiento: OpenMAINT ya recorta el
   * resultado según los permisos de grupo del usuario.
   */
  async findAll(
    sessionId: string,
    {
      limit,
      offset,
      statusIds,
      assigned,
      from,
      to,
      includeTestData,
    }: FindAllOptions,
  ): Promise<PreventiveMaintCardsResponse> {
    const hidden = await this.testData.siteExclusionConditions(
      'Site',
      includeTestData,
    );
    const params = new URLSearchParams({
      include_tasklist: 'false',
      onlyGridAttrs: 'true',
      start: String(offset),
      limit: String(limit),
      sort: JSON.stringify([{ property: 'Sorting', direction: 'DESC' }]),
      filter: JSON.stringify(
        this.buildFilter([
          this.statusCondition(statusIds),
          this.assignedCondition(assigned),
          this.plannedStartRange(from, to),
          ...hidden,
        ]),
      ),
    });

    this.logger.log(
      'Consultando todos los mantenimientos preventivos' +
        (statusIds?.length
          ? ` con ProcessStatus in [${statusIds.join(',')}]`
          : '') +
        (assigned === undefined ? '' : ` y assigned=${assigned}`) +
        (from || to
          ? ` y ExpExecStartDate en [${from ?? '—'}, ${to ?? '—'}]`
          : ''),
    );

    return (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as PreventiveMaintCardsResponse;
  }

  /**
   * Lectura filtrada con la tarjeta completa y el orden de `findAll`. Un estado
   * desconocido lanza error: nunca se convierte en «sin filtro».
   */
  async search(
    sessionId: string,
    options: PreventiveSearchOptions,
  ): Promise<PreventiveMaintCardsResponse> {
    const { limit, offset } = options;
    // La API de integraciones no tiene usuario: siempre oculta lo de prueba.
    const hidden = await this.testData.siteExclusionConditions('Site');
    const params = new URLSearchParams({
      include_tasklist: 'false',
      start: String(offset),
      limit: String(limit),
      sort: JSON.stringify([{ property: 'Sorting', direction: 'DESC' }]),
      filter: JSON.stringify(this.buildSearchFilter(options, hidden)),
    });

    this.logger.log('Consultando preventivos para la API de integraciones');

    return (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as PreventiveMaintCardsResponse;
  }

  /**
   * Cuántos preventivos cumplen un criterio, sin traerse las tarjetas: pide
   * `limit=1` y se queda con `meta.total`. Espejo de `count` en el gateway
   * correctivo.
   */
  async count(
    sessionId: string,
    { statusIds, assigned, includeTestData }: PreventiveCountOptions = {},
  ): Promise<number> {
    const hidden = await this.testData.siteExclusionConditions(
      'Site',
      includeTestData,
    );
    const params = new URLSearchParams({
      include_tasklist: 'false',
      onlyGridAttrs: 'true',
      start: '0',
      limit: '1',
      filter: JSON.stringify(
        this.buildFilter([
          this.statusCondition(statusIds),
          this.assignedCondition(assigned),
          ...hidden,
        ]),
      ),
    });

    const response = (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as PreventiveMaintCardsResponse;

    return response.meta?.total ?? 0;
  }

  /** Mantenimientos preventivos ejecutados sobre un mismo equipo. */
  async findByEquipment(
    sessionId: string,
    {
      equipmentAttr,
      equipmentId,
      wholeGroupId,
      limit,
      offset,
      statusIds,
    }: FindByEquipmentOptions,
  ): Promise<PreventiveMaintCardsResponse> {
    const equipment = this.equals(equipmentAttr, equipmentId);
    const params = new URLSearchParams({
      include_tasklist: 'false',
      onlyGridAttrs: 'true',
      start: String(offset),
      limit: String(limit),
      sort: JSON.stringify([{ property: 'Sorting', direction: 'DESC' }]),
      filter: JSON.stringify(
        this.buildFilter([
          wholeGroupId == null
            ? equipment
            : { or: [equipment, this.wholeGroupCondition(wholeGroupId)] },
          this.statusCondition(statusIds),
        ]),
      ),
    });

    this.logger.log(
      `Consultando historial de preventivos con ${equipmentAttr}=${equipmentId}` +
        (wholeGroupId == null ? '' : ` o el grupo ${wholeGroupId} entero`),
    );

    return (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as PreventiveMaintCardsResponse;
  }

  async findById(
    sessionId: string,
    id: number,
  ): Promise<PreventiveMaintCardResponse> {
    return (await this.client.get(
      `${INSTANCES_PATH}/${id}`,
      sessionId,
    )) as PreventiveMaintCardResponse;
  }

  /** Correctivos abiertos desde un preventivo (`ParentProc`), en cualquier estado. */
  async findCorrectivesOf(
    sessionId: string,
    preventiveId: number,
  ): Promise<LinkedCorrectiveCard[]> {
    const params = new URLSearchParams({
      limit: '100',
      filter: JSON.stringify(
        composeFilter([equalsCondition('ParentProc', preventiveId)]),
      ),
    });
    const response = (await this.client.get(
      `${CORRECTIVE_INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as { data?: LinkedCorrectiveCard[] };
    return response.data ?? [];
  }

  async findCorrective(
    sessionId: string,
    id: number,
  ): Promise<LinkedCorrectiveCard | null> {
    const response = (await this.client.get(
      `${CORRECTIVE_INSTANCES_PATH}/${id}`,
      sessionId,
    )) as { data?: LinkedCorrectiveCard };
    return response.data ?? null;
  }

  /** Instancia junto a su tarea activa, necesaria para avanzar el flujo. */
  async findWithTasklist(
    sessionId: string,
    id: number,
  ): Promise<PreventiveMaintCardResponse> {
    return (await this.client.get(
      `${INSTANCES_PATH}/${id}?include_tasklist=true`,
      sessionId,
    )) as PreventiveMaintCardResponse;
  }

  /** Ejecuta una acción del flujo de trabajo sobre la tarea activa. */
  async advance(
    sessionId: string,
    id: number,
    { activityId, action, outcome, notes, fields }: AdvanceOptions,
  ): Promise<unknown> {
    const body: Record<string, unknown> = {
      _id: id,
      _type: PREVENTIVE_MAINT_PROCESS,
      _activity: activityId,
      _advance: true,
      Action: action,
      ...fields,
    };

    if (outcome !== undefined) {
      body.Outcome = outcome;
    }

    if (notes !== undefined) {
      body.ProcessNotes = notes;
    }

    return this.client.put(`${INSTANCES_PATH}/${id}`, body, sessionId);
  }

  /**
   * Guarda atributos del paso actual sin avanzar el flujo (el botón «Guardar»
   * de OpenMAINT). Ignora en silencio los que el paso no declare escribibles.
   */
  async saveFields(
    sessionId: string,
    id: number,
    { activityId, fields }: SaveFieldsOptions,
  ): Promise<unknown> {
    return this.client.put(
      `${INSTANCES_PATH}/${id}`,
      {
        _id: id,
        _type: PREVENTIVE_MAINT_PROCESS,
        _activity: activityId,
        _advance: false,
        ...fields,
      },
      sessionId,
    );
  }

  async findAttachments(
    sessionId: string,
    id: number,
  ): Promise<PreventiveMaintAttachmentsResponse> {
    return (await this.client.get(
      `${INSTANCES_PATH}/${id}/attachments`,
      sessionId,
    )) as PreventiveMaintAttachmentsResponse;
  }

  /**
   * La imagen **original** del adjunto, como data URL. No se usa `/preview`:
   * openMAINT la reduce a 100 px de ancho y en pantalla se veía borrosa.
   */
  async findAttachmentImage(
    sessionId: string,
    id: number,
    attachmentId: string,
  ): Promise<string> {
    const { data, contentType, fileName } = await this.client.getBuffer(
      `${INSTANCES_PATH}/${id}/attachments/${attachmentId}/download`,
      sessionId,
    );

    return toImageDataUrl(data, contentType, fileName);
  }

  /** Binario de un adjunto, para reenviarlo al navegador. */
  async downloadAttachment(
    sessionId: string,
    id: number,
    attachmentId: string,
  ): Promise<{ data: Buffer; contentType: string; fileName: string }> {
    return this.client.getBuffer(
      `${INSTANCES_PATH}/${id}/attachments/${attachmentId}/download`,
      sessionId,
    );
  }

  async deleteAttachment(
    sessionId: string,
    id: number,
    attachmentId: string,
  ): Promise<unknown> {
    return this.client.delete(
      `${INSTANCES_PATH}/${id}/attachments/${attachmentId}`,
      sessionId,
    );
  }

  async uploadAttachment(
    sessionId: string,
    id: number,
    file: UploadedFile,
    description?: string,
  ): Promise<unknown> {
    const formData = new FormData();

    formData.append('file', file.buffer, {
      filename: file.originalname,
      contentType: file.mimetype,
    });
    formData.append(
      'attachment',
      JSON.stringify({
        fileName: file.originalname,
        majorVersion: true,
        ...(description ? { description } : {}),
      }),
    );

    return this.client.post(
      `${INSTANCES_PATH}/${id}/attachments`,
      formData,
      sessionId,
      { headers: formData.getHeaders() },
    );
  }

  // ── Manual de mantenimiento (documentación del equipo) ─────────────────────

  /** Plan preventivo, que es quien enlaza con el manual del equipo. */
  async findMaintenanceConfig(
    sessionId: string,
    configId: number,
  ): Promise<PrevMaintConfigResponse> {
    return (await this.client.get(
      `/classes/${PREV_MAINT_CONFIG_CLASS}/cards/${configId}`,
      sessionId,
    )) as PrevMaintConfigResponse;
  }

  /** PDFs colgados de la tarjeta del manual. */
  async findManualAttachments(
    sessionId: string,
    manualId: number,
  ): Promise<PreventiveMaintAttachmentsResponse> {
    return (await this.client.get(
      `/classes/${MAINTENANCE_MANUAL_CLASS}/cards/${manualId}/attachments`,
      sessionId,
    )) as PreventiveMaintAttachmentsResponse;
  }

  async downloadManualAttachment(
    sessionId: string,
    manualId: number,
    attachmentId: string,
  ): Promise<{ data: Buffer; contentType: string; fileName: string }> {
    return this.client.getBuffer(
      `/classes/${MAINTENANCE_MANUAL_CLASS}/cards/${manualId}/attachments/${attachmentId}/download`,
      sessionId,
    );
  }

  // ── Checklist (clase PrevMaintTasks) ───────────────────────────────────────

  /**
   * Tarjeta de checklist asociada a una instancia del proceso.
   *
   * Ojo: el atributo de enlace se llama `MaintProcess`, no `PreventiveMaint`;
   * filtrar por este último devuelve un 500 de CMDBuild.
   */
  async findChecklistCard(
    sessionId: string,
    processId: number,
  ): Promise<ChecklistCardsResponse> {
    const params = new URLSearchParams({
      limit: '1',
      filter: JSON.stringify({
        attribute: {
          simple: {
            attribute: 'MaintProcess',
            operator: 'equal',
            value: [String(processId)],
          },
        },
      }),
    });

    return (await this.client.get(
      `/classes/${PREV_MAINT_TASKS_CLASS}/cards?${params.toString()}`,
      sessionId,
    )) as ChecklistCardsResponse;
  }

  /** Sobrescribe el array de actividades serializado en `Data`. */
  async updateChecklistCard(
    sessionId: string,
    cardId: number,
    items: ChecklistRawItem[],
  ): Promise<unknown> {
    return this.client.put(
      `/classes/${PREV_MAINT_TASKS_CLASS}/cards/${cardId}`,
      {
        _id: cardId,
        _type: PREV_MAINT_TASKS_CLASS,
        Data: JSON.stringify(items),
      },
      sessionId,
    );
  }

  /** Definición de una actividad, necesaria para saber su `LookupType`. */
  async findTaskDefinition(
    sessionId: string,
    taskDefId: number,
  ): Promise<TaskDefinitionResponse> {
    return (await this.client.get(
      `/classes/${PREV_MAINT_TASK_CLASS}/cards/${taskDefId}`,
      sessionId,
    )) as TaskDefinitionResponse;
  }

  /** Valores de un lookup, para poblar las opciones de un desplegable. */
  async findLookupValues(
    sessionId: string,
    lookupName: string,
  ): Promise<LookupValuesResponse> {
    return (await this.client.get(
      `/lookup_types/${encodeURIComponent(lookupName)}/values?limit=500`,
      sessionId,
    )) as LookupValuesResponse;
  }

  private buildAssigneeFilter(employeeId: number, statusIds?: PmStatusId[]) {
    return this.buildFilter([
      this.equals('Assignee', employeeId),
      this.statusCondition(statusIds),
    ]);
  }

  /**
   * Compone el filtro de OpenMAINT descartando las condiciones vacías.
   *
   * Importante: en los endpoints de procesos el `and`/`or` va *dentro* de
   * `attribute` (`{attribute:{and:[{simple}, {or:[...]}]}}`). La forma inversa
   * (`{and:[{attribute}]}`) devuelve un error 500 de CMDBuild.
   */
  private buildFilter(conditions: (FilterCondition | null)[]) {
    const present = conditions.filter(
      (condition): condition is FilterCondition => condition !== null,
    );

    // Sin condiciones no se manda `attribute`: un `{and:[]}` vacío hace que
    // CMDBuild devuelva 500.
    if (present.length === 0) {
      return {};
    }

    return {
      attribute: present.length === 1 ? present[0] : { and: present },
    };
  }

  private equals(attribute: string, value: number): FilterCondition {
    return equalsCondition(attribute, value);
  }

  /** Preventivos del grupo sin activo ni espacio propio: los de un plan sobre todo el grupo. */
  private wholeGroupCondition(groupId: number): FilterCondition {
    return {
      and: [
        this.equals('CISubset', groupId),
        nullCondition('Asset', true),
        nullCondition('Unit', true),
        nullCondition('CommonArea', true),
      ],
    };
  }

  private buildSearchFilter(
    options: PreventiveSearchOptions,
    hidden: FilterCondition[] = [],
  ) {
    const optional = (attribute: string, value?: number) =>
      value === undefined ? null : this.equals(attribute, value);

    let status: FilterCondition | null = null;
    if (options.status !== undefined) {
      if (!Object.hasOwn(PM_STATUS_NAME_TO_ID, options.status)) {
        throw new Error(`Estado de preventivo desconocido: ${options.status}`);
      }
      status = this.equals(
        'ProcessStatus',
        PM_STATUS_NAME_TO_ID[options.status],
      );
    }

    return composeFilter([
      status,
      // Con `employeeId` el `assigned` sobra: ya implica cesionario.
      options.employeeId === undefined
        ? this.assignedCondition(options.assigned)
        : null,
      optional('Assignee', options.employeeId),
      optional('Team', options.teamId),
      optional('Site', options.buildingId),
      ...hidden,
      options.assetId === undefined
        ? null
        : {
            or: [
              this.equals('Asset', options.assetId),
              this.equals('CI', options.assetId),
            ],
          },
      optional('PrevMaintConfig', options.planId),
      instantRange('OpeningDate', options.opened),
      instantRange('ExpExecStartDate', options.planned),
      instantRange('DueExecEndDate', options.due),
      instantRange('ExecStartDate', options.started),
      instantRange('ExecEndDate', options.ended),
    ]);
  }

  /**
   * `equal` con varios valores no funciona como `IN`: hay que componer un `or`.
   */
  private statusCondition(statusIds?: PmStatusId[]): FilterCondition | null {
    if (!statusIds?.length) {
      return null;
    }

    const conditions = statusIds.map((statusId) =>
      this.equals('ProcessStatus', statusId),
    );

    return conditions.length === 1 ? conditions[0] : { or: conditions };
  }

  /**
   * Rango de `ExpExecStartDate`, **inclusivo en los dos extremos**.
   *
   * Dos trampas comprobadas contra el clon (2026-08-24):
   *
   * - `between` es **exclusivo** en ambos lados: con la misma fecha en los dos
   *   campos devuelve 0 resultados, que es justo lo que hace un usuario al
   *   filtrar «solo este día». Por eso no se usa.
   * - `greater` y `less` sí funcionan, pero son estrictos y comparan la **marca
   *   de tiempo completa**, no el día. `greaterOrEqual` y `lessOrEqual` no
   *   existen: devuelven 500.
   *
   * De ahí el desplazamiento de un milisegundo a cada lado: convierte los
   * estrictos en inclusivos. Verificado contra el recuento a mano de las 433
   * tarjetas con fecha, incluidos los rangos de un solo día y los abiertos.
   */
  private plannedStartRange(
    from?: string,
    to?: string,
  ): FilterCondition | null {
    const conditions: FilterCondition[] = [];

    if (from) {
      conditions.push({
        simple: {
          attribute: 'ExpExecStartDate',
          operator: 'greater',
          value: [new Date(new Date(from).getTime() - 1).toISOString()],
        },
      });
    }

    if (to) {
      conditions.push({
        simple: {
          attribute: 'ExpExecStartDate',
          operator: 'less',
          value: [new Date(new Date(to).getTime() + 1).toISOString()],
        },
      });
    }

    if (conditions.length === 0) {
      return null;
    }

    return conditions.length === 1 ? conditions[0] : { and: conditions };
  }

  /** Con o sin cesionario, para aislar los que esperan asignación. */
  private assignedCondition(assigned?: boolean): FilterCondition | null {
    if (assigned === undefined) {
      return null;
    }

    return {
      simple: {
        attribute: 'Assignee',
        operator: assigned ? 'isnotnull' : 'isnull',
      },
    };
  }
}
