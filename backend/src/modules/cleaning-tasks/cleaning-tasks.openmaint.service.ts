import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { AxiosRequestConfig } from 'axios';
import { describeError } from '../../common/logging/describe-error.util';
import { OpenmaintClient } from '../../integrations/openmaint/openmaint.client';
import { TestDataVisibilityService } from '../../integrations/openmaint/test-data-visibility.service';
import { CleaningTasksSessionService } from './cleaning-tasks.session.service';
import {
  DMS_CATEGORY_IDS,
  DmsCategoryCode,
} from './constants/dms-category.constants';

type CleaningTaskCard = {
  _id: number;
  _type?: string;
  Code?: string;
  Description?: string;
  TaskNumber: string;
  phase: string | number;
  _phase_description?: string;
  GeneratedDate: string;
  PlannedStartTime?: string;
  PlannedEndTime?: string;
  ActualStartTime?: string;
  ActualEndTime?: string;
  ExecutionTime?: number;
  DelayTime?: number;
  Observations?: string;
  SupervisionObserv?: string;
  TeamObservations?: string;
  Notes?: string;
  HostawayReservation?: string;
  CheckoutDate?: string;
  Source?: string;
  _Source_description?: string;
  Unit?: number;
  _Unit_description?: string;
  Employee?: number;
  _Employee_description?: string;
  HostawayListingID?: string | null;
  CleaningChecklist?: number | null;
  _CleaningChecklist_description?: string | null;
};

export type EmployeeCard = {
  _id: number;
  _type?: string;
  Description?: string;
  Team?: number | null;
  _Team_description?: string | null;
};

export type UnitListingCard = {
  _id: number;
  HostawayListingID?: string | null;
};

type CleaningActivityCard = {
  _id: number;
  Code?: string;
  Description?: string;
  Detalle?: string;
  /**
   * Atributo de tipo `file`. CMDBuild guarda estos atributos como un adjunto
   * más de la tarjeta y deja acá el id del nodo en el DMS (Alfresco), así que
   * este valor ES el `{attachmentId}` de la URL de descarga. Viene vacío o nulo
   * mientras nadie suba un archivo.
   */
  Plantilla?: string | null;
  /** Metadatos aplanados del adjunto. Solo se usan para el log. */
  _Plantilla_FileName?: string | null;
  _Plantilla_Size?: number | null;
  /**
   * Lo pone este servicio, no openMAINT: `Plantilla` apunta a un documento
   * que ya no existe en el DMS y la tarjeta solo se pudo leer sin el archivo.
   */
  _plantillaRota?: boolean;
};

/**
 * Campos de una CleaningActivity que se pueden leer aunque el archivo de
 * `Plantilla` esté roto. `attrs` no devuelve `_id`, por eso va `Id`.
 */
const ACTIVITY_BASIC_ATTRS = 'Id,Code,Description,Detalle';

/** Orden «recién creadas primero» (`_id` descendente) para los listados de limpiezas. */
const NEWEST_FIRST = `&sort=${encodeURIComponent(
  JSON.stringify([{ property: '_id', direction: 'DESC' }]),
)}`;

/** Tope por llamada en las lecturas y escrituras automáticas. */
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_STRICT_ROWS = 500;

type BasicActivityRow = Omit<CleaningActivityCard, '_id'> & {
  _id?: number;
  Id?: number;
};

/** Tarjeta armada solo con los campos básicos: el equipo verá el `Detalle`. */
const toBrokenTemplateCard = (row: BasicActivityRow): CleaningActivityCard => ({
  _id: (row._id ?? row.Id) as number,
  Code: row.Code,
  Description: row.Description,
  Detalle: row.Detalle,
  Plantilla: null,
  _plantillaRota: true,
});

type CleaningActivityResponse = {
  success: boolean;
  data: CleaningActivityCard;
};

export type UnitCard = {
  _id: number;
  Code?: string;
  Description?: string;
  Name?: string;
  /** El edificio al que pertenece; hace falta para el texto de las notificaciones. */
  Building?: number | null;
  _Building_description?: string | null;
};

type UnitResponse = {
  success: boolean;
  data: UnitCard;
};

export type { CleaningActivityCard, CleaningTaskCard };

export type AttachmentCard = {
  _id: string;
  /** Los adjuntos de clase traen el nombre aquí; `fileName` llega vacío. */
  name?: string;
  fileName: string;
  category: string;
  _category_description?: string;
  description?: string | null;
  author?: string;
  modified?: string;
  created?: string;
};

type OpenmaintAttachmentsResponse = {
  success: boolean;
  data: AttachmentCard[];
  meta?: { total: number };
};

type OpenmaintCardsResponse = {
  success: boolean;
  data: CleaningTaskCard[];
  meta?: { total: number };
};

type OpenmaintCardResponse = {
  success: boolean;
  data: CleaningTaskCard;
};

@Injectable()
export class CleaningTasksOpenmaintService {
  private readonly logger = new Logger(CleaningTasksOpenmaintService.name);

  constructor(
    private readonly client: OpenmaintClient,
    private readonly sessionService: CleaningTasksSessionService,
    private readonly testData: TestDataVisibilityService,
  ) {}

  private async session(): Promise<string> {
    return this.sessionService.getSessionId();
  }

  /**
   * Ejecuta una operación con retry automático si falla por sesión expirada
   */
  private async executeWithRetry<T>(
    operation: (sessionId: string) => Promise<T>,
    operationName: string,
  ): Promise<T> {
    try {
      const sessionId = await this.session();
      return await operation(sessionId);
    } catch (error) {
      // Si es error 401, refrescar sesión y reintentar UNA vez
      if (error.response?.status === 401 || error.status === 401) {
        this.logger.warn(
          `401 en ${operationName}: se renueva la sesión de servicio y se reintenta`,
        );

        // Forzar refresco de sesión
        await this.sessionService.refreshSession();

        // Reintentar operación
        const newSessionId = await this.session();
        return await operation(newSessionId);
      }

      // Si no es 401, lanzar error original
      throw error;
    }
  }

  async getCleaningTasks(date?: string): Promise<OpenmaintCardsResponse> {
    return this.executeWithRetry(async (sessionId) => {
      let path = '/classes/CleaningTask/cards?limit=100';

      if (date) {
        const filter = {
          attribute: {
            simple: {
              attribute: 'GeneratedDate',
              operator: 'equal',
              value: date,
            },
          },
        };
        path += `&filter=${encodeURIComponent(JSON.stringify(filter))}`;
      }

      return (await this.client.get(path, sessionId)) as OpenmaintCardsResponse;
    }, 'getCleaningTasks').catch((error) => {
      this.logger.error(
        `Error al obtener tareas de limpieza — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al obtener tareas de limpieza de OpenMAINT',
      );
    });
  }

  /** Con `config.timeout`, sin respuesta no se sabe si se creó: ver `cause`. */
  async createCleaningTask(
    body: Record<string, unknown>,
    config?: AxiosRequestConfig,
  ): Promise<OpenmaintCardResponse> {
    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.post(
        '/classes/CleaningTask/cards',
        body,
        sessionId,
        config,
      )) as OpenmaintCardResponse;
    }, 'createCleaningTask').catch((error) => {
      this.logger.error(`Error al crear tarea — ${describeError(error)}`);
      throw new InternalServerErrorException(
        `Error al crear tarea de limpieza en OpenMAINT: ${error.message}`,
        { cause: error },
      );
    });
  }

  async updateCleaningTask(
    taskId: number,
    body: Record<string, unknown>,
  ): Promise<OpenmaintCardResponse> {
    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.put(
        `/classes/CleaningTask/cards/${taskId}`,
        body,
        sessionId,
        { timeout: REQUEST_TIMEOUT_MS },
      )) as OpenmaintCardResponse;
    }, 'updateCleaningTask').catch((error) => {
      this.logger.error(`Error al actualizar tarea — ${describeError(error)}`);
      throw new InternalServerErrorException(
        'Error al actualizar tarea de limpieza en OpenMAINT',
      );
    });
  }

  /**
   * Obtiene tareas de limpieza asignadas a un empleado usando el session token
   * del usuario autenticado (no la sesión interna del sistema).
   */
  async getTasksByEmployee(
    employeeId: number,
    _sessionToken: string,
    limit: number,
    offset: number,
    /** 'newest': las recién creadas primero, para que el límite no deje fuera las de hoy. */
    sort?: 'newest',
  ): Promise<OpenmaintCardsResponse> {
    const filter = {
      attribute: {
        simple: {
          attribute: 'Employee',
          operator: 'equal',
          value: [employeeId],
        },
      },
    };

    const path = `/classes/CleaningTask/cards?filter=${encodeURIComponent(
      JSON.stringify(filter),
    )}&limit=${limit}&start=${offset}${sort === 'newest' ? NEWEST_FIRST : ''}`;

    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.get(path, sessionId)) as OpenmaintCardsResponse;
    }, 'getTasksByEmployee').catch((error) => {
      this.logger.error(
        `Error al obtener tareas del empleado — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al obtener tareas de limpieza de OpenMAINT',
      );
    });
  }

  /**
   * Obtiene el detalle de una tarea usando el session token del usuario.
   */
  async getTaskById(
    taskId: number,
    sessionToken: string,
  ): Promise<OpenmaintCardResponse> {
    try {
      return (await this.client.get(
        `/classes/CleaningTask/cards/${taskId}`,
        sessionToken,
      )) as OpenmaintCardResponse;
    } catch (error) {
      this.logger.error(
        `Error al obtener tarea ${taskId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        `Error al obtener tarea ${taskId} de OpenMAINT`,
      );
    }
  }

  /**
   * Igual que `getTaskById` pero con la sesión interna. La asignación
   * (`PUT /cleaning-tasks/:id`) no recibe sesión de usuario y aun así necesita
   * releer la tarea para armar el texto de la notificación.
   */
  async getTaskByIdWithSession(taskId: number): Promise<OpenmaintCardResponse> {
    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.get(
        `/classes/CleaningTask/cards/${taskId}`,
        sessionId,
      )) as OpenmaintCardResponse;
    }, 'getTaskByIdWithSession');
  }

  /**
   * Obtiene la CleaningActivity (checklist/plantilla) asociada a una tarea.
   * Usa la sesión interna del sistema con executeWithRetry porque la actividad
   * es datos de referencia, no datos del usuario.
   */
  async getCleaningActivity(
    activityId: number,
  ): Promise<CleaningActivityResponse> {
    try {
      return await this.executeWithRetry(async (sessionId) => {
        return (await this.client.get(
          `/classes/CleaningActivity/cards/${activityId}`,
          sessionId,
        )) as CleaningActivityResponse;
      }, 'getCleaningActivity');
    } catch (error) {
      // Si el archivo de `Plantilla` ya no existe en el DMS, openMAINT no puede
      // armar la tarjeta y responde 500. Se lee sin el archivo para que el
      // checklist siga funcionando con su `Detalle`.
      const basic = await this.findBasicActivity(activityId).catch(() => null);
      if (basic) {
        this.logger.warn(
          `CleaningActivity ${activityId}: no se pudo leer completa (${describeError(error)}); ` +
            'se usa sin el archivo de Plantilla, que probablemente ya no existe en el DMS.',
        );
        return { success: true, data: basic };
      }

      this.logger.error(
        `Error al obtener CleaningActivity ${activityId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        `Error al obtener CleaningActivity ${activityId} de OpenMAINT`,
      );
    }
  }

  /** La tarjeta sin el archivo, filtrada por `Id` (el GET de una sola ignora `attrs`). */
  private async findBasicActivity(
    activityId: number,
  ): Promise<CleaningActivityCard | null> {
    const filter = encodeURIComponent(
      JSON.stringify({
        attribute: {
          simple: { attribute: 'Id', operator: 'equal', value: [activityId] },
        },
      }),
    );
    const response = await this.executeWithRetry(
      async (sessionId) =>
        (await this.client.get(
          `/classes/CleaningActivity/cards?limit=1&attrs=${ACTIVITY_BASIC_ATTRS}&filter=${filter}`,
          sessionId,
        )) as { data?: BasicActivityRow[] },
      'findBasicActivity',
    );
    const row = response?.data?.[0];
    return row ? toBrokenTemplateCard({ ...row, _id: activityId }) : null;
  }

  /**
   * Bytes del CSV colgado del atributo `Plantilla` de una CleaningActivity.
   *
   * Un atributo de tipo `file` no tiene endpoint propio: CMDBuild lo materializa
   * como un adjunto de la tarjeta, y el valor del atributo es el id de ese
   * adjunto. Por eso se descarga por la misma ruta que cualquier otro adjunto,
   * la misma que ya usan los manuales de equipos.
   *
   * Usa la sesión interna por el mismo motivo que `getCleaningActivity`: la
   * plantilla es dato de referencia, no dato del usuario.
   */
  async downloadActivityTemplate(
    activityId: number,
    attachmentId: string,
  ): Promise<{ data: Buffer; contentType: string; fileName: string }> {
    return this.executeWithRetry(
      (sessionId) =>
        this.client.getBuffer(
          `/classes/CleaningActivity/cards/${activityId}/attachments/${encodeURIComponent(
            attachmentId,
          )}/download`,
          sessionId,
        ),
      'downloadActivityTemplate',
    );
  }

  /**
   * Obtiene el detalle de una Unit usando el session token del usuario.
   */
  async getUnitById(
    unitId: number,
    _sessionToken: string,
  ): Promise<UnitResponse> {
    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.get(
        `/classes/Unit/cards/${unitId}`,
        sessionId,
      )) as UnitResponse;
    }, 'getUnitById').catch((error) => {
      this.logger.error(
        `Error al obtener Unit ${unitId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        `Error al obtener Unit ${unitId} de OpenMAINT`,
      );
    });
  }

  /** Como `getUnitById`, pero el error sale sin envolver: distingue inexistente de fallo. */
  async getUnitByIdWithSession(unitId: number): Promise<UnitResponse> {
    return this.executeWithRetry(
      (sessionId) =>
        this.client.get(`/classes/Unit/cards/${unitId}`, sessionId, {
          timeout: REQUEST_TIMEOUT_MS,
        }) as Promise<UnitResponse>,
      'getUnitByIdWithSession',
    );
  }

  /**
   * Actualiza una tarea usando el session token del usuario (no la sesión interna).
   */
  async updateTaskWithSession(
    taskId: number,
    body: Record<string, unknown>,
    sessionToken: string,
  ): Promise<OpenmaintCardResponse> {
    try {
      return (await this.client.put(
        `/classes/CleaningTask/cards/${taskId}`,
        body,
        sessionToken,
      )) as OpenmaintCardResponse;
    } catch (error) {
      this.logger.error(
        `Error al actualizar tarea ${taskId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        `Error al actualizar tarea ${taskId} en OpenMAINT`,
      );
    }
  }

  /**
   * Lista los attachments de una tarea.
   */
  async getAttachments(
    taskId: number,
    sessionToken: string,
  ): Promise<OpenmaintAttachmentsResponse> {
    try {
      return (await this.client.get(
        `/classes/CleaningTask/cards/${taskId}/attachments`,
        sessionToken,
      )) as OpenmaintAttachmentsResponse;
    } catch (error) {
      this.logger.error(
        `Error al obtener attachments de tarea ${taskId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al obtener attachments de OpenMAINT',
      );
    }
  }

  /** Adjuntos de una tarea con la sesión interna; el error sale sin envolver. */
  async getAttachmentsWithSession(
    taskId: number,
  ): Promise<OpenmaintAttachmentsResponse> {
    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.get(
        `/classes/CleaningTask/cards/${taskId}/attachments`,
        sessionId,
      )) as OpenmaintAttachmentsResponse;
    }, 'getAttachmentsWithSession');
  }

  /**
   * Borra un attachment de una tarea.
   */
  async deleteAttachment(
    taskId: number,
    attachmentId: string,
    sessionToken: string,
  ): Promise<any> {
    try {
      return await this.client.delete(
        `/classes/CleaningTask/cards/${taskId}/attachments/${attachmentId}`,
        sessionToken,
      );
    } catch (error) {
      this.logger.error(
        `Error al borrar attachment ${attachmentId} de tarea ${taskId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al borrar archivo en OpenMAINT',
      );
    }
  }

  /**
   * Sube un attachment a una tarea.
   * OpenMAINT espera multipart/form-data con los campos "attachment" (JSON) y "file" (binario).
   * La categoría se convierte de código legible ("Photo") al ID numérico de DMS (390625).
   * La descripción es lo que distingue la evidencia de supervisión de la del operario.
   */
  async uploadAttachment(
    taskId: number,
    fileBuffer: Buffer,
    fileName: string,
    mimeType: string,
    categoryCode: DmsCategoryCode,
    sessionToken: string,
    description?: string,
  ): Promise<{ data?: AttachmentCard } | undefined> {
    const categoryId = DMS_CATEGORY_IDS[categoryCode];

    const formData = new globalThis.FormData();

    formData.append(
      'attachment',
      JSON.stringify({
        category: categoryId.toString(),
        fileName,
        ...(description ? { description } : {}),
      }),
    );

    formData.append(
      'file',
      new Blob([new Uint8Array(fileBuffer)], { type: mimeType }),
      fileName,
    );

    try {
      return (await this.client.postFormData(
        `/classes/CleaningTask/cards/${taskId}/attachments`,
        formData,
        sessionToken,
      )) as { data?: AttachmentCard } | undefined;
    } catch (error) {
      this.logger.error(
        `Error al subir attachment a tarea ${taskId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al subir archivo a OpenMAINT',
      );
    }
  }

  /**
   * Obtiene todas las tareas de limpieza (sin filtro de empleado).
   * Soporta filtros opcionales: phase, date (GeneratedDate), el rango de
   * `ActualEndTime` [endedFrom, endedTo), el de `PlannedStartTime`
   * [plannedFrom, plannedTo), employeeId y unitId.
   * Usa la sesión interna del sistema con executeWithRetry.
   */
  async getAllTasks(
    options: {
      limit?: number;
      offset?: number;
      phase?: string;
      date?: string;
      /** Terminaron desde este instante, incluido (ISO). */
      endedFrom?: string;
      /** Terminaron antes de este instante, excluido (ISO). */
      endedTo?: string;
      /** Planificadas desde este instante, incluido (ISO). */
      plannedFrom?: string;
      /** Planificadas antes de este instante, excluido (ISO). */
      plannedTo?: string;
      /** Empezaron antes de este instante, excluido (ISO). */
      startedTo?: string;
      /** Empezaron desde este instante, incluido (ISO). */
      startedFrom?: string;
      /** `true` = sin fin real (no terminadas o reabiertas). */
      unfinished?: boolean;
      /** Nombre de una fase que se deja fuera. */
      excludePhase?: string;
      employeeId?: number;
      unitId?: number;
      checkoutDate?: string;
      /** `false` = sin operario. */
      assigned?: boolean;
      /** 'newest': las recién creadas primero (por id descendente). */
      sort?: 'newest';
      /** Deja fuera las limpieza de unidades de edificios de prueba. */
      hideTestData?: boolean;
    } = {},
  ): Promise<OpenmaintCardsResponse> {
    return this.executeWithRetry(async (sessionId) => {
      const {
        limit = 50,
        offset = 0,
        phase,
        date,
        endedFrom,
        endedTo,
        plannedFrom,
        plannedTo,
        startedTo,
        startedFrom,
        unfinished,
        excludePhase,
        employeeId,
        unitId,
        checkoutDate,
        assigned,
        sort,
        hideTestData,
      } = options;

      const conditions: any[] = [];
      if (hideTestData) {
        conditions.push(...(await this.testData.unitExclusionConditions()));
      }

      if (phase) {
        conditions.push({
          simple: {
            attribute: 'phase',
            operator: 'equal',
            value: phase,
          },
        });
      }

      if (date) {
        conditions.push({
          simple: {
            attribute: 'GeneratedDate',
            operator: 'equal',
            value: date,
          },
        });
      }

      // Rango [endedFrom, endedTo) sobre ActualEndTime. `greater` y `less` son
      // estrictos y `greaterOrEqual` no existe (500): por eso el inicio se corre
      // 1 ms (como `plannedStartRange` en preventivos) para que sea inclusivo,
      // y el fin se deja tal cual para que sea excluido. Reabrir limpia
      // ActualEndTime: las reabiertas quedan fuera hasta que vuelvan a terminar.
      if (endedFrom) {
        conditions.push({
          simple: {
            attribute: 'ActualEndTime',
            operator: 'greater',
            value: [new Date(new Date(endedFrom).getTime() - 1).toISOString()],
          },
        });
      }

      if (endedTo) {
        conditions.push({
          simple: {
            attribute: 'ActualEndTime',
            operator: 'less',
            value: [new Date(endedTo).toISOString()],
          },
        });
      }

      // Mismo patrón que el rango de ActualEndTime.
      if (plannedFrom) {
        conditions.push({
          simple: {
            attribute: 'PlannedStartTime',
            operator: 'greater',
            value: [
              new Date(new Date(plannedFrom).getTime() - 1).toISOString(),
            ],
          },
        });
      }

      if (plannedTo) {
        conditions.push({
          simple: {
            attribute: 'PlannedStartTime',
            operator: 'less',
            value: [new Date(plannedTo).toISOString()],
          },
        });
      }

      if (startedTo) {
        conditions.push({
          simple: {
            attribute: 'ActualStartTime',
            operator: 'less',
            value: [new Date(startedTo).toISOString()],
          },
        });
      }

      if (startedFrom) {
        conditions.push({
          simple: {
            attribute: 'ActualStartTime',
            operator: 'greater',
            value: [
              new Date(new Date(startedFrom).getTime() - 1).toISOString(),
            ],
          },
        });
      }

      if (excludePhase) {
        conditions.push({
          simple: {
            attribute: 'phase',
            operator: 'notequal',
            value: excludePhase,
          },
        });
      }

      if (unfinished) {
        conditions.push({
          simple: { attribute: 'ActualEndTime', operator: 'isnull' },
        });
      }

      if (employeeId) {
        conditions.push({
          simple: {
            attribute: 'Employee',
            operator: 'equal',
            value: [employeeId],
          },
        });
      }

      if (checkoutDate) {
        conditions.push({
          simple: {
            attribute: 'CheckoutDate',
            operator: 'equal',
            value: checkoutDate,
          },
        });
      }

      if (assigned !== undefined) {
        conditions.push({
          simple: {
            attribute: 'Employee',
            operator: assigned ? 'isnotnull' : 'isnull',
          },
        });
      }

      if (unitId) {
        conditions.push({
          simple: {
            attribute: 'Unit',
            operator: 'equal',
            value: [unitId],
          },
        });
      }

      let filterParam = '';
      if (conditions.length > 0) {
        // El `and` va dentro de `attribute`: `{and: [{attribute}, …]}` da 500.
        const attribute =
          conditions.length === 1 ? conditions[0] : { and: conditions };
        filterParam = `&filter=${encodeURIComponent(
          JSON.stringify({ attribute }),
        )}`;
      }

      const sortParam = sort === 'newest' ? NEWEST_FIRST : '';
      const path = `/classes/CleaningTask/cards?limit=${limit}&start=${offset}${sortParam}${filterParam}`;
      const response = (await this.client.get(
        path,
        sessionId,
      )) as OpenmaintCardsResponse;
      if (!hideTestData || !Array.isArray(response?.data)) return response;
      // Con muchas unidades de prueba no caben en el filtro: se quitan de la página.
      return {
        ...response,
        data: await this.testData.filterCards(response.data, false, (task) => ({
          unitId: task.Unit,
        })),
      };
    }, 'getAllTasks').catch((error) => {
      this.logger.error(
        `Error al obtener todas las tareas — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al obtener tareas de limpieza de OpenMAINT',
      );
    });
  }

  /**
   * Tarjetas que vienen de Hostaway (tienen reserva), las más recientes primero.
   * Es lo que necesita la vista previa de sincronización para cruzar cada
   * checkout con su limpieza, sin depender de la fecha de checkout guardada
   * (que es justo la que puede haber cambiado).
   */
  async getHostawayTasks(limit = 500): Promise<OpenmaintCardsResponse> {
    return this.executeWithRetry(async (sessionId) => {
      const filter = {
        attribute: {
          simple: { attribute: 'HostawayReservation', operator: 'isnotnull' },
        },
      };
      const sort = [{ property: '_id', direction: 'DESC' }];
      const path = `/classes/CleaningTask/cards?limit=${limit}&filter=${encodeURIComponent(
        JSON.stringify(filter),
      )}&sort=${encodeURIComponent(JSON.stringify(sort))}`;
      return (await this.client.get(path, sessionId)) as OpenmaintCardsResponse;
    }, 'getHostawayTasks').catch((error) => {
      this.logger.error(
        `Error al obtener tareas de Hostaway — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al obtener tareas de limpieza de OpenMAINT',
      );
    });
  }

  /**
   * Empleados que pueden ser `Employee` de una limpieza: la clase `Employee`
   * completa (internos y externos), porque la referencia en openMAINT la
   * admite. Con `teamId`, solo los de ese equipo. Sesión interna: es dato de
   * referencia.
   */
  async listEmployees(teamId?: number): Promise<{ data: EmployeeCard[] }> {
    return this.executeWithRetry(async (sessionId) => {
      const filter = teamId
        ? `&filter=${encodeURIComponent(
            JSON.stringify({
              attribute: {
                simple: {
                  attribute: 'Team',
                  operator: 'equal',
                  value: [String(teamId)],
                },
              },
            }),
          )}`
        : '';
      return (await this.client.get(
        `/classes/Employee/cards?limit=500${filter}`,
        sessionId,
      )) as { data: EmployeeCard[] };
    }, 'listEmployees').catch((error) => {
      this.logger.error(`Error al listar empleados — ${describeError(error)}`);
      throw new InternalServerErrorException(
        'Error al consultar los empleados en OpenMAINT',
      );
    });
  }

  /**
   * Unidades que tienen `HostawayListingID`. Con eso se sabe, para cada
   * listing, si openMAINT va a poder vincular la unidad: ninguna (sin unidad),
   * una (vínculo) o varias (ambiguo).
   */
  async listUnitsWithListing(): Promise<{ data: UnitListingCard[] }> {
    return this.executeWithRetry(async (sessionId) => {
      const filter = {
        attribute: {
          simple: { attribute: 'HostawayListingID', operator: 'isnotnull' },
        },
      };
      return (await this.client.get(
        `/classes/Unit/cards?limit=500&filter=${encodeURIComponent(JSON.stringify(filter))}`,
        sessionId,
      )) as { data: UnitListingCard[] };
    }, 'listUnitsWithListing').catch((error) => {
      this.logger.warn(
        `No se pudieron leer los listings de las unidades: ${describeError(error)}`,
      );
      return { data: [] as UnitListingCard[] };
    });
  }

  async listCleaningActivities(): Promise<{ data: CleaningActivityCard[] }> {
    try {
      return await this.executeWithRetry(async (sessionId) => {
        return (await this.client.get(
          '/classes/CleaningActivity/cards?limit=200',
          sessionId,
        )) as { data: CleaningActivityCard[] };
      }, 'listCleaningActivities');
    } catch (error) {
      this.logger.warn(
        `No se pudo listar los checklists completos (${describeError(error)}); ` +
          'se arman uno por uno para aislar el que tenga el archivo de Plantilla roto.',
      );
    }

    // Una sola tarjeta con el archivo perdido hace fallar la lista entera. Se
    // piden los campos básicos (siempre legibles) y luego cada tarjeta por
    // separado: la rota queda sin archivo y las demás, completas.
    try {
      const basic = await this.executeWithRetry(
        async (sessionId) =>
          (await this.client.get(
            `/classes/CleaningActivity/cards?limit=200&attrs=${ACTIVITY_BASIC_ATTRS}`,
            sessionId,
          )) as { data?: BasicActivityRow[] },
        'listCleaningActivitiesBasic',
      );
      const rows = basic?.data ?? [];
      const data: CleaningActivityCard[] = [];
      for (let i = 0; i < rows.length; i += 5) {
        data.push(
          ...(await Promise.all(
            rows.slice(i, i + 5).map(async (row) => {
              const id = (row._id ?? row.Id) as number;
              try {
                return (
                  await this.executeWithRetry(
                    async (sessionId) =>
                      (await this.client.get(
                        `/classes/CleaningActivity/cards/${id}`,
                        sessionId,
                      )) as CleaningActivityResponse,
                    'getCleaningActivity',
                  )
                ).data;
              } catch {
                this.logger.warn(
                  `CleaningActivity ${id}: archivo de Plantilla ilegible; se lista sin él.`,
                );
                return toBrokenTemplateCard({ ...row, _id: id });
              }
            }),
          )),
        );
      }
      return { data };
    } catch (error) {
      this.logger.error(`Error al listar checklists — ${describeError(error)}`);
      throw new InternalServerErrorException(
        'Error al consultar los checklists en OpenMAINT',
      );
    }
  }

  async createCleaningActivity(
    body: Record<string, unknown>,
  ): Promise<CleaningActivityResponse> {
    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.post(
        '/classes/CleaningActivity/cards',
        body,
        sessionId,
      )) as CleaningActivityResponse;
    }, 'createCleaningActivity').catch((error) => {
      this.logger.error(`Error al crear checklist — ${describeError(error)}`);
      throw new InternalServerErrorException(
        'Error al crear el checklist en OpenMAINT',
      );
    });
  }

  async updateCleaningActivity(
    activityId: number,
    body: Record<string, unknown>,
  ): Promise<CleaningActivityResponse> {
    return this.executeWithRetry(async (sessionId) => {
      return (await this.client.put(
        `/classes/CleaningActivity/cards/${activityId}`,
        body,
        sessionId,
      )) as CleaningActivityResponse;
    }, 'updateCleaningActivity').catch((error) => {
      this.logger.error(
        `Error al editar checklist ${activityId}: ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al guardar el checklist en OpenMAINT',
      );
    });
  }

  /**
   * Borra los adjuntos sueltos de un checklist que se llaman igual que el
   * archivo por subir. Quedan así cuando una subida anterior falló a medias
   * (el adjunto entró pero nunca se enlazó a `Plantilla`) y OpenMAINT rechaza
   * un segundo archivo con el mismo nombre. Best-effort: nunca propaga.
   */
  async removeStaleActivityAttachments(
    activityId: number,
    fileName: string,
  ): Promise<void> {
    try {
      const listed = (await this.executeWithRetry(
        (sessionId) =>
          this.client.get(
            `/classes/CleaningActivity/cards/${activityId}/attachments`,
            sessionId,
          ),
        'listActivityAttachments',
      )) as { data?: Array<{ _id: string; name?: string }> } | undefined;

      for (const attachment of listed?.data ?? []) {
        if (attachment.name?.toLowerCase() !== fileName.toLowerCase()) continue;
        await this.executeWithRetry(
          (sessionId) =>
            this.client.delete(
              `/classes/CleaningActivity/cards/${activityId}/attachments/${encodeURIComponent(attachment._id)}`,
              sessionId,
            ),
          'removeStaleActivityAttachment',
        );
      }
    } catch (error) {
      this.logger.warn(
        `No se pudieron limpiar adjuntos sueltos del checklist ${activityId}: ${describeError(error)}`,
      );
    }
  }

  /**
   * Sube el archivo CSV de un checklist y devuelve el id del adjunto.
   *
   * Verificado contra la instancia (2026-10-12): subir el adjunto NO enlaza el
   * atributo `Plantilla`; hay que guardar después ese id en la tarjeta
   * (`PUT { Plantilla: id }`). Y el adjunto ya enlazado no se puede borrar ni
   * reemplazar por el nombre ("file name conflict" / 500): se quita poniendo
   * `Plantilla: null` en la tarjeta, que se lleva el archivo consigo.
   */
  async uploadActivityTemplate(
    activityId: number,
    file: { buffer: Buffer; originalname: string; mimetype: string },
  ): Promise<string> {
    const formData = new globalThis.FormData();
    formData.append(
      'attachment',
      JSON.stringify({ fileName: file.originalname }),
    );
    formData.append(
      'file',
      new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
      file.originalname,
    );

    const response = await this.executeWithRetry(async (sessionId) => {
      return (await this.client.postFormData(
        `/classes/CleaningActivity/cards/${activityId}/attachments`,
        formData,
        sessionId,
      )) as { data?: { _id?: string } } | undefined;
    }, 'uploadActivityTemplate').catch((error) => {
      this.logger.error(
        `Error al subir la plantilla del checklist ${activityId}: ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al subir el archivo de la plantilla a OpenMAINT',
      );
    });

    const attachmentId = response?.data?._id;
    if (!attachmentId) {
      throw new InternalServerErrorException(
        'OpenMAINT no devolvió el id del archivo de la plantilla',
      );
    }
    return attachmentId;
  }

  /**
   * Descarga el binario de un attachment desde OpenMAINT y lo retorna como stream.
   */
  async downloadAttachment(
    taskId: number,
    attachmentId: string,
    sessionToken: string,
  ): Promise<{ data: Buffer; contentType: string; fileName: string }> {
    const path = `/classes/CleaningTask/cards/${taskId}/attachments/${attachmentId}/download`;
    try {
      const response = await this.client.getBuffer(path, sessionToken);
      return response;
    } catch (error) {
      this.logger.error(
        `Error al descargar attachment ${attachmentId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'Error al descargar el archivo desde OpenMAINT',
      );
    }
  }

  /** Binario de un adjunto con la sesión interna; el error sale sin envolver. */
  async downloadAttachmentWithSession(
    taskId: number,
    attachmentId: string,
    config?: AxiosRequestConfig,
  ): Promise<{ data: Buffer; contentType: string; fileName: string }> {
    return this.executeWithRetry(
      (sessionId) =>
        this.client.getBuffer(
          `/classes/CleaningTask/cards/${taskId}/attachments/${encodeURIComponent(attachmentId)}/download`,
          sessionId,
          config,
        ),
      'downloadAttachmentWithSession',
    );
  }

  async taskExistsByReservationId(reservationId: string): Promise<boolean> {
    try {
      return await this.executeWithRetry(async (sessionId) => {
        const filter = {
          attribute: {
            simple: {
              attribute: 'HostawayReservation',
              operator: 'equal',
              value: reservationId,
            },
          },
        };

        const path = `/classes/CleaningTask/cards?filter=${encodeURIComponent(JSON.stringify(filter))}&limit=1`;
        const response = (await this.client.get(path, sessionId, {
          timeout: REQUEST_TIMEOUT_MS,
        })) as OpenmaintCardsResponse;

        if (!Array.isArray(response?.data)) {
          throw new Error('la fuente respondió sin listado de limpiezas');
        }
        return response.data.length > 0;
      }, 'taskExistsByReservationId');
    } catch (error) {
      this.logger.error(
        `Error al verificar duplicados — ${describeError(error)}`,
      );
      // Nunca `false`: se daría por inexistente y se duplicaría la limpieza.
      throw new InternalServerErrorException(
        'No se pudo comprobar si la limpieza ya existe',
      );
    }
  }

  /** Todas las limpiezas de una reserva, también las canceladas. Lanza si no se puede leer. */
  async findTasksByReservation(
    reservationId: string,
  ): Promise<CleaningTaskCard[]> {
    return this.listTasksOrThrow(
      {
        simple: {
          attribute: 'HostawayReservation',
          operator: 'equal',
          value: reservationId,
        },
      },
      'findTasksByReservation',
    );
  }

  /** Limpiezas de Hostaway con esa fecha de salida (YYYY-MM-DD). Lanza si no se puede leer. */
  async findHostawayTasksByCheckout(date: string): Promise<CleaningTaskCard[]> {
    return this.listTasksOrThrow(
      {
        and: [
          {
            simple: {
              attribute: 'CheckoutDate',
              operator: 'equal',
              value: date,
            },
          },
          {
            simple: { attribute: 'HostawayReservation', operator: 'isnotnull' },
          },
        ],
      },
      'findHostawayTasksByCheckout',
    );
  }

  /** A diferencia de `listUnitsWithListing`, un fallo no pasa por «sin unidades». */
  async listUnitsWithListingOrThrow(): Promise<UnitListingCard[]> {
    const filter = {
      attribute: {
        simple: { attribute: 'HostawayListingID', operator: 'isnotnull' },
      },
    };
    const response = await this.executeWithRetry(
      (sessionId) =>
        this.client.get(
          `/classes/Unit/cards?limit=${MAX_STRICT_ROWS}&filter=${encodeURIComponent(JSON.stringify(filter))}`,
          sessionId,
          { timeout: REQUEST_TIMEOUT_MS },
        ) as Promise<{ data?: UnitListingCard[] }>,
      'listUnitsWithListingOrThrow',
    );
    if (!Array.isArray(response?.data)) {
      throw new Error('la fuente respondió sin listado de unidades');
    }
    // Cortado, una unidad ambigua pasaría por única.
    if (response.data.length >= MAX_STRICT_ROWS) {
      throw new Error('el listado de unidades superó el tope');
    }
    return response.data;
  }

  /** Checklists sin descargar sus plantillas. `attrs` no devuelve `_id`: por eso `Id`. */
  async listChecklistOptions(): Promise<
    Array<{ id: number; code: string | null; description: string | null }>
  > {
    const response = await this.executeWithRetry(
      (sessionId) =>
        this.client.get(
          '/classes/CleaningActivity/cards?limit=200&attrs=Id,Code,Description',
          sessionId,
          { timeout: REQUEST_TIMEOUT_MS },
        ) as Promise<{ data?: BasicActivityRow[] }>,
      'listChecklistOptions',
    );
    if (!Array.isArray(response?.data)) {
      throw new Error('la fuente respondió sin listado de checklists');
    }
    return response.data.map((row) => ({
      id: Number(row._id ?? row.Id),
      code: row.Code ?? null,
      description: row.Description ?? null,
    }));
  }

  private async listTasksOrThrow(
    attribute: Record<string, unknown>,
    operation: string,
  ): Promise<CleaningTaskCard[]> {
    const response = await this.executeWithRetry(
      (sessionId) =>
        this.client.get(
          `/classes/CleaningTask/cards?limit=${MAX_STRICT_ROWS}&filter=${encodeURIComponent(
            JSON.stringify({ attribute }),
          )}${NEWEST_FIRST}`,
          sessionId,
          { timeout: REQUEST_TIMEOUT_MS },
        ) as Promise<{ data?: CleaningTaskCard[] }>,
      operation,
    );
    if (!Array.isArray(response?.data)) {
      throw new Error('la fuente respondió sin listado de limpiezas');
    }
    // Un listado cortado haría pasar por inexistente lo que quedó fuera.
    if (response.data.length >= MAX_STRICT_ROWS) {
      throw new Error('el listado de limpiezas superó el tope');
    }
    return response.data;
  }
}
