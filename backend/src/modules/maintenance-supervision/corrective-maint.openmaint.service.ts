import { Injectable, Logger } from '@nestjs/common';
import FormData from 'form-data';
import type {
  DownloadedFile,
  RawOpenmaintAttachment,
} from '../../common/utils/openmaint-attachment.util';
import {
  composeFilter,
  equalsCondition,
  instantRange,
  nullCondition,
  type FilterCondition,
  type InstantRange,
} from '../../common/integrations/maint-filter.util';
import { OpenmaintClient } from '../../integrations/openmaint/openmaint.client';
import { TestDataVisibilityService } from '../../integrations/openmaint/test-data-visibility.service';
import {
  CM_DERIVED_ASSIGNED,
  CM_STATUS_IDS,
  CM_STATUS_NAME_TO_ID,
  CmStatusId,
  CORRECTIVE_MAINT_PROCESS,
} from './constants/corrective-maint.constants';

/**
 * Instancia del proceso `CorrectiveMaint` tal como la devuelve OpenMAINT.
 * Los atributos con prefijo `_` son las descripciones resueltas de las
 * referencias y lookups; el atributo sin prefijo es el ID numérico.
 */
export type CorrectiveMaintCard = {
  _id: number;
  Number?: string | null;
  ShortDescr?: string | null;
  ProcessStatus?: number | null;
  _ProcessStatus_code?: string | null;
  _ProcessStatus_description?: string | null;
  _ProcessStatus_description_translation?: string | null;
  _FlowStatus_code?: string | null;
  Priority?: number | null;
  _Priority_description?: string | null;
  _Priority_description_translation?: string | null;
  Site?: number | null;
  _Site_description?: string | null;
  Floor?: number | null;
  _Floor_description?: string | null;
  Unit?: number | null;
  _Unit_description?: string | null;
  CommonArea?: number | null;
  _CommonArea_description?: string | null;
  /** Equipo intervenido; opcional y escribible en CM02 */
  Asset?: number | null;
  _Asset_description?: string | null;
  Category?: number | null;
  _Category_description?: string | null;
  Subcategory?: number | null;
  _Subcategory_description?: string | null;
  Assignee?: number | null;
  _Assignee_description?: string | null;
  Team?: number | null;
  _Team_description?: string | null;
  Requester?: number | null;
  _Requester_description?: string | null;
  OpeningDate?: string | null;
  /** Fecha *prevista* de inicio; escribible solo en CM02 */
  ExpExecStartDate?: string | null;
  DueAssignEndDate?: string | null;
  ExecStartDate?: string | null;
  DueExecEndDate?: string | null;
  ExecEndDate?: string | null;
  ClosureDate?: string | null;
  /** Bitácora en HTML. OpenMAINT la expone como `Register` y/o `_Register_html`. */
  Register?: string | null;
  _Register_html?: string | null;
  /** Presente solo si se pide `include_tasklist=true` */
  _tasklist?: CorrectiveMaintTask[];
};

export type CorrectiveMaintTask = {
  _id: string;
  _definition?: string;
  description?: string;
  writable?: boolean;
  performer?: string;
};

export type CorrectiveMaintCardsResponse = {
  success?: boolean;
  data?: CorrectiveMaintCard[];
  meta?: { total?: number };
};

export type CorrectiveMaintCardResponse = {
  success?: boolean;
  data?: CorrectiveMaintCard;
};

export type CorrectiveAttachmentsResponse = {
  success?: boolean;
  data?: RawOpenmaintAttachment[];
};

export type UploadableFile = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
};

export type FindAllOptions = {
  limit: number;
  offset: number;
  /** Estados a incluir. Vacío o ausente = sin filtro por estado. */
  statusIds?: CmStatusId[];
  /**
   * `true` → solo los que ya tienen cesionario; `false` → solo los que no lo
   * tienen; `undefined` → sin filtrar.
   */
  assigned?: boolean;
  /** Incluye lo que cuelga de edificios de prueba; por defecto se oculta. */
  includeTestData?: boolean;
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
   * atributos pero NO avanza el flujo si falta alguno.
   */
  fields?: Record<string, unknown>;
};

export type SaveFieldsOptions = {
  activityId: string;
  fields: Record<string, unknown>;
};

/** Criterios de `count`. Sin ninguno cuenta todas las instancias. */
export type CountOptions = {
  includeTestData?: boolean;
  statusIds?: CmStatusId[];
  /** `false` → solo los que no tienen cesionario; `true` → solo los que sí. */
  assigned?: boolean;
};

/** Criterios de `search`, la lectura completa que usa la API de integraciones. */
export type CorrectiveSearchOptions = {
  limit: number;
  offset: number;
  /** Nombre estable del estado; `Assigned` y `Execution` se separan por `ExecStartDate`. */
  status?: string;
  assigned?: boolean;
  employeeId?: number;
  teamId?: number;
  /** `Site` */
  buildingId?: number;
  unitId?: number;
  priorityId?: number;
  categoryId?: number;
  subcategoryId?: number;
  /** Cada rango es `[desde, hasta)` en instantes ISO. */
  opened?: InstantRange;
  planned?: InstantRange;
  started?: InstantRange;
  ended?: InstantRange;
};

const INSTANCES_PATH = `/processes/${CORRECTIVE_MAINT_PROCESS}/instances`;

/**
 * Gateway hacia el proceso `CorrectiveMaint` de OpenMAINT.
 *
 * Existe porque el módulo de incidentes solo sabe crear (CM01) y cerrar (CM03):
 * no hay consultas con filtros compuestos ni paginación. Esta clase replica la
 * estructura de `PreventiveMaintenanceOpenmaintService`, incluidas sus dos
 * trampas ya documentadas de CMDBuild (ver `buildFilter` y `statusCondition`).
 */
@Injectable()
export class CorrectiveMaintOpenmaintService {
  private readonly logger = new Logger(CorrectiveMaintOpenmaintService.name);

  constructor(
    private readonly client: OpenmaintClient,
    private readonly testData: TestDataVisibilityService,
  ) {}

  /**
   * Todos los correctivos visibles para la sesión. A diferencia de
   * `getIncidentsByAssignee`, aquí **no** se filtra por `Assignee`: OpenMAINT
   * ya recorta el resultado según los permisos de grupo del usuario.
   */
  async findAll(
    sessionId: string,
    { limit, offset, statusIds, assigned, includeTestData }: FindAllOptions,
  ): Promise<CorrectiveMaintCardsResponse> {
    const hidden = await this.testData.siteExclusionConditions(
      'Site',
      includeTestData,
    );
    // Sin `onlyGridAttrs`: la tarjeta necesita planta, área, fin real y la nota
    // de reporte, que no están entre las columnas de la rejilla.
    const params = new URLSearchParams({
      include_tasklist: 'false',
      start: String(offset),
      limit: String(limit),
      sort: JSON.stringify([{ property: 'Sorting', direction: 'DESC' }]),
      filter: JSON.stringify(
        this.buildFilter([
          this.statusCondition(statusIds),
          this.assignedCondition(assigned),
          ...hidden,
        ]),
      ),
    });

    this.logger.log(
      'Consultando correctivos' +
        (statusIds?.length
          ? ` con ProcessStatus in [${statusIds.join(',')}]`
          : '') +
        (assigned === undefined ? '' : ` y assigned=${assigned}`),
    );

    return (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as CorrectiveMaintCardsResponse;
  }

  /**
   * Lectura filtrada con la tarjeta completa y el orden de `findAll`. Un estado
   * desconocido lanza error: nunca se convierte en «sin filtro».
   */
  async search(
    sessionId: string,
    options: CorrectiveSearchOptions,
  ): Promise<CorrectiveMaintCardsResponse> {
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

    this.logger.log('Consultando correctivos para la API de integraciones');

    return (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as CorrectiveMaintCardsResponse;
  }

  /**
   * Cuántos correctivos cumplen un criterio, sin traerse las tarjetas: pide
   * `limit=1` y se queda con `meta.total`.
   */
  async count(
    sessionId: string,
    { statusIds, assigned, includeTestData }: CountOptions = {},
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
    )) as CorrectiveMaintCardsResponse;

    return response.meta?.total ?? 0;
  }

  async findById(
    sessionId: string,
    id: number,
  ): Promise<CorrectiveMaintCardResponse> {
    return (await this.client.get(
      `${INSTANCES_PATH}/${id}`,
      sessionId,
    )) as CorrectiveMaintCardResponse;
  }

  /** Instancia junto a su tarea activa, necesaria para avanzar el flujo. */
  async findWithTasklist(
    sessionId: string,
    id: number,
  ): Promise<CorrectiveMaintCardResponse> {
    return (await this.client.get(
      `${INSTANCES_PATH}/${id}?include_tasklist=true`,
      sessionId,
    )) as CorrectiveMaintCardResponse;
  }

  /** Ejecuta una acción del flujo de trabajo sobre la tarea activa. */
  async advance(
    sessionId: string,
    id: number,
    { activityId, action, outcome, notes, fields }: AdvanceOptions,
  ): Promise<unknown> {
    const body: Record<string, unknown> = {
      _id: id,
      _type: CORRECTIVE_MAINT_PROCESS,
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
        _type: CORRECTIVE_MAINT_PROCESS,
        _activity: activityId,
        _advance: false,
        ...fields,
      },
      sessionId,
    );
  }

  /** Correctivos sobre un mismo equipo, del más reciente al más antiguo. */
  async findByAsset(
    sessionId: string,
    assetId: number,
    { limit, statusIds }: { limit: number; statusIds?: CmStatusId[] },
  ): Promise<CorrectiveMaintCardsResponse> {
    const params = new URLSearchParams({
      include_tasklist: 'false',
      start: '0',
      limit: String(limit),
      sort: JSON.stringify([{ property: 'Sorting', direction: 'DESC' }]),
      filter: JSON.stringify(
        this.buildFilter([
          this.equals('Asset', assetId),
          this.statusCondition(statusIds),
        ]),
      ),
    });

    return (await this.client.get(
      `${INSTANCES_PATH}?${params.toString()}`,
      sessionId,
    )) as CorrectiveMaintCardsResponse;
  }

  async findAttachments(
    sessionId: string,
    id: number,
  ): Promise<CorrectiveAttachmentsResponse> {
    return (await this.client.get(
      `${INSTANCES_PATH}/${id}/attachments`,
      sessionId,
    )) as CorrectiveAttachmentsResponse;
  }

  async downloadAttachment(
    sessionId: string,
    id: number,
    attachmentId: string,
  ): Promise<DownloadedFile> {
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
    file: UploadableFile,
  ): Promise<unknown> {
    const formData = new FormData();

    formData.append('file', file.buffer, {
      filename: file.originalname,
      contentType: file.mimetype,
    });
    formData.append(
      'attachment',
      JSON.stringify({ fileName: file.originalname, majorVersion: true }),
    );

    return this.client.post(
      `${INSTANCES_PATH}/${id}/attachments`,
      formData,
      sessionId,
      { headers: formData.getHeaders() },
    );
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

  private buildSearchFilter(
    options: CorrectiveSearchOptions,
    hidden: FilterCondition[] = [],
  ) {
    const optional = (attribute: string, value?: number) =>
      value === undefined ? null : this.equals(attribute, value);

    return composeFilter([
      ...this.derivedStatusConditions(options.status),
      // Con `employeeId` el `assigned` sobra: ya implica cesionario.
      options.employeeId === undefined
        ? this.assignedCondition(options.assigned)
        : null,
      optional('Assignee', options.employeeId),
      optional('Team', options.teamId),
      optional('Site', options.buildingId),
      ...hidden,
      optional('Unit', options.unitId),
      optional('Priority', options.priorityId),
      optional('Category', options.categoryId),
      optional('Subcategory', options.subcategoryId),
      instantRange('OpeningDate', options.opened),
      instantRange('ExpExecStartDate', options.planned),
      instantRange('ExecStartDate', options.started),
      instantRange('ExecEndDate', options.ended),
    ]);
  }

  /** `Assigned` y `Execution` son el mismo estado de OpenMAINT con y sin inicio real. */
  private derivedStatusConditions(status?: string): FilterCondition[] {
    if (status === undefined) return [];

    if (status === CM_DERIVED_ASSIGNED || status === 'Execution') {
      return [
        this.equals('ProcessStatus', CM_STATUS_IDS.EXECUTION),
        nullCondition('ExecStartDate', status === CM_DERIVED_ASSIGNED),
      ];
    }

    if (!Object.hasOwn(CM_STATUS_NAME_TO_ID, status)) {
      throw new Error(`Estado de correctivo desconocido: ${status}`);
    }

    return [this.equals('ProcessStatus', CM_STATUS_NAME_TO_ID[status])];
  }

  /**
   * `equal` con varios valores no funciona como `IN`: hay que componer un `or`.
   */
  private statusCondition(statusIds?: CmStatusId[]): FilterCondition | null {
    if (!statusIds?.length) {
      return null;
    }

    const conditions = statusIds.map((statusId) =>
      this.equals('ProcessStatus', statusId),
    );

    return conditions.length === 1 ? conditions[0] : { or: conditions };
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
