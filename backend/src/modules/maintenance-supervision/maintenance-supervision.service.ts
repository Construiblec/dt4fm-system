import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  extractRegisterLog,
  extractReportNotes,
  RegisterLogEntry,
} from '../../common/utils/openmaint-register.util';
import { describeError } from '../../common/logging/describe-error.util';
import {
  CorrectiveReporter,
  resolveReporter,
} from '../../common/utils/corrective-reporter.util';
import { OpenmaintService } from '../../integrations/openmaint/openmaint.service';
import {
  TeamArea,
  TestDataVisibilityService,
} from '../../integrations/openmaint/test-data-visibility.service';
import { CLEANING_CATEGORY_CODE } from '../cleaning-tasks/constants/supervision.constants';
import {
  correctiveTitle,
  MaintCategoryCatalogService,
  toCategoryRefs,
} from '../../integrations/openmaint/maint-category-catalog.service';
import {
  PM_ACTIONS,
  PM_OPEN_STATUS_IDS,
  PM_STATUS_CODE_TO_NAME,
  PM_STATUS_IDS,
  PM_STATUS_NAME_TO_ID,
  PmStatusId,
} from '../preventive-maintenance/constants/preventive-maint.constants';
import {
  PreventiveMaintCard,
  PreventiveMaintenanceOpenmaintService,
} from '../preventive-maintenance/preventive-maintenance.openmaint.service';
import {
  ChecklistNote,
  PreventiveChecklistService,
  resolveChecklistValue,
} from '../preventive-maintenance/preventive-checklist.service';
import {
  CM_ACTIONS,
  CM_ASSIGNEE_WRITABLE_STATUS,
  CM_OPEN_STATUS_IDS,
  CM_PENDING_REVIEW_STATUS,
  CM_PLANNED_START_WRITABLE_STATUS,
  CM_PRIORITY_CODES,
  CM_PRIORITY_CODE_TO_ID,
  CM_STATUS_IDS,
  CM_STATUS_NAME_TO_ID,
  CM_TEAM_WRITABLE_STATUS,
  CmStatusId,
  resolveCorrectiveStatus,
} from './constants/corrective-maint.constants';
import { EquipmentOpenmaintService } from '../corrective-maintenance/equipment.openmaint.service';
import {
  preventiveEquipment,
  preventiveEquipmentName,
} from '../preventive-maintenance/utils/preventive-target.util';
import { PushDispatchService } from '../push-notifications/push-dispatch.service';
import { isExternalEmployeeType } from './constants/supervision-roles.constants';
import { assertKnownTeam } from './maintenance-rules';
import {
  CorrectiveMaintCard,
  CorrectiveMaintOpenmaintService,
} from './corrective-maint.openmaint.service';
import { AssignAssigneeDto } from './dto/assign-assignee.dto';
import { ListMaintenancesQueryDto } from './dto/list-maintenances-query.dto';
import { RejectMaintenanceDto } from './dto/reject-maintenance.dto';
import { ReviewMaintenanceDto } from './dto/review-maintenance.dto';

/** Contrato público común a correctivos y preventivos. */
export type SupervisedMaintenance = {
  id: number;
  kind: 'corrective' | 'preventive';
  number: string | null;
  subject: string | null;
  /** Nombre estable del estado, independiente del idioma de la sesión */
  statusCode: string | null;
  /** Etiqueta ya traducida por OpenMAINT */
  status: string | null;
  isClosed: boolean;
  site: string | null;
  /** Planta. Solo correctivos */
  floor?: string | null;
  /** Unidad o área común. Solo correctivos */
  area?: string | null;
  /** Quien reportó; huésped, visitante e IoT con su nombre real. Solo correctivos */
  reporter?: CorrectiveReporter | null;
  /** Equipo intervenido; en preventivos, el grupo de equipos si el plan lo tiene */
  asset?: { id: number; name: string } | null;
  /** Plan del que se generó. Solo preventivos */
  plan?: { id: number; name: string } | null;
  /** Solo correctivos; la subcategoría es también el título (`subject`). */
  category?: { id: number; name: string } | null;
  subcategory?: { id: number; name: string; isOther: boolean } | null;
  assignee: { id: number; name: string } | null;
  team: { id: number; name: string } | null;
  /**
   * Solo la traen los correctivos. El atributo existe en `PreventiveMaint`
   * pero está siempre nulo en la instancia, así que ahí llega `null`.
   */
  priority: { code: string; label: string } | null;
  openingDate: string | null;
  /** `ExpExecStartDate`: cuándo se planificó empezar */
  plannedStart: string | null;
  /**
   * `DueExecEndDate`. Solo lo traen los preventivos: en correctivos está
   * siempre nulo, así que la UI no debe pintar una fila vacía.
   */
  dueDate: string | null;
  /** Sigue abierto y ya pasó su fecha límite */
  isOverdue: boolean;
  execStartDate: string | null;
  execEndDate: string | null;
  /**
   * Motivo por el que está suspendido. Solo lo traen los preventivos, y solo
   * mientras lo están: OpenMAINT lo limpia al reanudar.
   */
  suspensionReason?: string | null;
  /**
   * Lo que escribió quien reportó la novedad: la nota del primer paso de la
   * bitácora. Solo correctivos.
   */
  reportNotes?: string | null;
  /** Notas de la bitácora en orden cronológico; en correctivos, sin el reporte. */
  log?: RegisterLogEntry[];
  /** Lista de operación en solo lectura. Solo en el detalle de un preventivo; `null` si no se pudo leer */
  checklist?: SupervisedChecklistItem[] | null;
};

export type SupervisedChecklistItem = {
  order: number;
  label: string;
  /** Ya legible: en los desplegables, la etiqueta de la opción */
  value: string | number | null;
  isResolved: boolean;
  equipment: string | null;
  /** Equipo de la fila: un plan sobre un grupo repite cada actividad por equipo */
  ci: number | null;
  notApplicable: boolean;
  notes: ChecklistNote[];
};

export type Assignee = {
  id: number;
  name: string;
  team: { id: number; name: string } | null;
  /** Un proveedor pertenece a un solo equipo: sus trabajos no se reasignan */
  isSupplier: boolean;
};

/** Foto de evidencia ya resuelta a base64, lista para pintar. */
export type MaintenanceEvidence = {
  id: string;
  name: string | null;
  uploadDate: string | null;
  /** `data:image/...;base64,…`, listo para un `<img src>` */
  dataUrl: string;
};

/** `teamCode` decide el área; no sale en la respuesta. */
type EmployeeRow = Assignee & { teamCode: string | null };

const areaOfCategory = (code?: string): TeamArea =>
  code === CLEANING_CATEGORY_CODE ? 'cleaning' : 'maintenance';

const areaPick = (employee: EmployeeRow) => ({
  id: employee.id,
  teamId: employee.team?.id,
  teamCode: employee.teamCode,
});

type Kind = 'corrective' | 'preventive';

/** Forma mínima común a los adjuntos de ambos procesos. */
type RawAttachment = {
  _id: string;
  name?: string | null;
  fileName?: string | null;
  created?: string | null;
  modified?: string | null;
};

const IMAGE_FILE = /\.(png|jpe?g|webp|heic|heif)$/i;

@Injectable()
export class MaintenanceSupervisionService {
  private readonly logger = new Logger(MaintenanceSupervisionService.name);

  constructor(
    private readonly corrective: CorrectiveMaintOpenmaintService,
    private readonly preventive: PreventiveMaintenanceOpenmaintService,
    private readonly openmaint: OpenmaintService,
    private readonly pushDispatch: PushDispatchService,
    private readonly equipment: EquipmentOpenmaintService,
    private readonly categories: MaintCategoryCatalogService,
    private readonly testData: TestDataVisibilityService,
    private readonly checklist: PreventiveChecklistService,
  ) {}

  // ── Listados ───────────────────────────────────────────────────────────────

  async listCorrective(sessionId: string, query: ListMaintenancesQueryDto) {
    const limit = query.limit ?? 10;
    const offset = query.offset ?? 0;
    const statusIds = query.status
      ? [this.resolveCorrectiveStatus(query.status)]
      : query.hideClosed
        ? CM_OPEN_STATUS_IDS
        : undefined;
    const includeTestData = await this.testData.canSeeTestData(sessionId);

    const response = await this.call(
      () =>
        this.corrective.findAll(sessionId, {
          limit,
          offset,
          statusIds,
          assigned: query.assigned,
          includeTestData,
        }),
      'Error al consultar mantenimientos correctivos en OpenMAINT',
    );

    const cards = response.data ?? [];

    const [pendingReview, unassigned] = await Promise.all([
      this.countPendingReview(sessionId, includeTestData),
      this.countUnassigned('corrective', sessionId, includeTestData),
    ]);

    return {
      success: true,
      data: cards.map((card) => this.toCorrective(card)),
      meta: {
        total: response.meta?.total ?? cards.length,
        limit,
        offset,
        pendingReview,
        unassigned,
      },
    };
  }

  /**
   * `from`/`to` filtran por **inicio previsto** (`ExpExecStartDate`), que es la
   * fecha con la que se planifica la carga de trabajo. Es el único listado con
   * rango de fechas: el correctivo nace de una incidencia y no se programa.
   */
  async listPreventive(sessionId: string, query: ListMaintenancesQueryDto) {
    const limit = query.limit ?? 10;
    const offset = query.offset ?? 0;
    const statusIds = query.status
      ? [this.resolvePreventiveStatus(query.status)]
      : query.hideClosed
        ? PM_OPEN_STATUS_IDS
        : undefined;

    if (query.from && query.to && new Date(query.from) > new Date(query.to)) {
      throw new BadRequestException(
        'La fecha de inicio no puede ser posterior a la de fin',
      );
    }

    const includeTestData = await this.testData.canSeeTestData(sessionId);

    const response = await this.call(
      () =>
        this.preventive.findAll(sessionId, {
          limit,
          offset,
          statusIds,
          assigned: query.assigned,
          from: query.from,
          to: query.to,
          includeTestData,
        }),
      'Error al consultar mantenimientos preventivos en OpenMAINT',
    );

    const cards = response.data ?? [];

    return {
      success: true,
      data: cards.map((card) => this.toPreventive(card)),
      meta: {
        total: response.meta?.total ?? cards.length,
        limit,
        offset,
        // El preventivo no tiene paso de revisión: `PM03-Advance` cierra
        // directo y un proceso cerrado ya no admite acciones.
        pendingReview: null,
        unassigned: await this.countUnassigned(
          'preventive',
          sessionId,
          includeTestData,
        ),
      },
    };
  }

  /**
   * Detalle de un mantenimiento, en solo lectura.
   *
   * Existe en vez de reutilizar `GET /preventive-maintenance/:id` porque la
   * página del técnico llama a `POST /:id/start` al montar, y eso **avanza el
   * flujo**: el supervisor no puede provocar esa transición solo por abrir un
   * detalle.
   */
  async getDetail(sessionId: string, kind: Kind, id: number) {
    if (kind === 'corrective') {
      const card = await this.fetchCorrective(sessionId, id);
      await this.assertVisible(sessionId, card.Site);
      return { success: true, data: this.toCorrective(card) };
    }

    const card = await this.fetchPreventive(sessionId, id);
    await this.assertVisible(sessionId, card.Site);
    return {
      success: true,
      data: {
        ...this.toPreventive(card),
        checklist: await this.readChecklist(sessionId, id),
      },
    };
  }

  /** La lista de operación es complementaria: si falla, el detalle sale sin ella. */
  private async readChecklist(
    sessionId: string,
    id: number,
  ): Promise<SupervisedChecklistItem[] | null> {
    try {
      const items = await this.checklist.getChecklist(sessionId, id);

      return items.map((item) => ({
        order: item.order,
        label: item.label,
        value: resolveChecklistValue(item).value,
        isResolved: item.isResolved,
        equipment: item.equipment,
        ci: item.ci,
        notApplicable: item.notApplicable,
        notes: item.notes,
      }));
    } catch (error) {
      this.logger.warn(
        `No se pudo leer el checklist del preventivo ${id} — ${describeError(error)}`,
      );
      return null;
    }
  }

  /**
   * Fotos de evidencia de un mantenimiento, en solo lectura.
   *
   * OpenMAINT ofrece una vista previa en base64 por adjunto, así que se
   * devuelven ya resueltas: el navegador las pinta sin necesidad de un endpoint
   * de descarga y sin que la sesión de OpenMAINT salga del backend.
   *
   * Se filtran por extensión de imagen y se descartan los adjuntos que no
   * ofrezcan vista previa (un PDF, por ejemplo, no la tiene). Si listar los
   * adjuntos falla se devuelve vacío en vez de propagar el error: la evidencia
   * es complementaria y no debe tumbar la pantalla de detalle.
   */
  async getEvidence(sessionId: string, kind: Kind, id: number) {
    // Valida de paso que el mantenimiento exista y sea visible para la sesión
    const card =
      kind === 'corrective'
        ? await this.fetchCorrective(sessionId, id)
        : await this.fetchPreventive(sessionId, id);
    await this.assertVisible(sessionId, card.Site);

    const attachments = await this.listImageAttachments(sessionId, kind, id);

    const images = await Promise.allSettled(
      attachments.map((attachment) =>
        kind === 'corrective'
          ? this.openmaint.getAttachmentImage(id, attachment._id, sessionId)
          : this.preventive.findAttachmentImage(sessionId, id, attachment._id),
      ),
    );

    const data = attachments.reduce<MaintenanceEvidence[]>(
      (accumulator, attachment, index) => {
        const result = images[index];

        // Una foto que no se pudo descargar no tumba la galería.
        if (result.status !== 'fulfilled') {
          return accumulator;
        }

        accumulator.push({
          id: attachment._id,
          name: attachment.name ?? attachment.fileName ?? null,
          uploadDate: attachment.created ?? attachment.modified ?? null,
          dataUrl: result.value,
        });

        return accumulator;
      },
      [],
    );

    return { success: true, data, meta: { total: data.length } };
  }

  private async listImageAttachments(
    sessionId: string,
    kind: Kind,
    id: number,
  ): Promise<RawAttachment[]> {
    try {
      const response =
        kind === 'corrective'
          ? await this.openmaint.getIncidentAttachments(id, sessionId)
          : await this.preventive.findAttachments(sessionId, id);

      const all = (response as { data?: RawAttachment[] }).data ?? [];

      return all.filter((attachment) =>
        IMAGE_FILE.test(attachment.name ?? attachment.fileName ?? ''),
      );
    } catch (error) {
      this.logger.warn(
        `No se pudieron listar los adjuntos del ${kind} ${id}: ` +
          `${(error as Error)?.message ?? ''}`,
      );

      return [];
    }
  }

  /**
   * Candidatos a cesionario: personal de la empresa del área que atiende la
   * categoría (sin ella, mantenimiento). Los equipos se derivan de aquí porque
   * el rol no tiene permiso de lectura sobre `Team`.
   */
  async listAssignees(
    sessionId: string,
    teamId?: number,
    categoryId?: number,
  ): Promise<{
    success: boolean;
    data: Assignee[];
    /** `supplierIds`: la lista no los trae y la UI debe saber si atienden la orden. */
    meta: { total: number; supplierIds: number[] };
  }> {
    const category =
      categoryId === undefined
        ? undefined
        : (await this.categories.list()).find((c) => c.id === categoryId);
    const all = await this.fetchEmployees(sessionId, teamId);
    const inArea = await this.testData.filterByArea(
      all.filter((employee) => !employee.isSupplier),
      areaOfCategory(category?.code),
      await this.testData.canSeeTestData(sessionId),
      areaPick,
    );
    const data = inArea.map(({ id, name, team, isSupplier }) => ({
      id,
      name,
      team,
      isSupplier,
    }));

    const supplierIds = all.filter((e) => e.isSupplier).map((e) => e.id);

    return {
      success: true,
      data,
      meta: { total: data.length, supplierIds },
    };
  }

  /** Todas las fichas, con proveedores y clientes marcados como `isSupplier`. */
  private async fetchEmployees(
    sessionId: string,
    teamId?: number,
  ): Promise<EmployeeRow[]> {
    const response = await this.call(
      () => this.openmaint.getEmployees(sessionId, teamId),
      'Error al consultar empleados en OpenMAINT',
    );

    const includeTestData = await this.testData.canSeeTestData(sessionId);
    const visible = await this.testData.filterCards(
      response.data ?? [],
      includeTestData,
      (employee) => ({ employeeId: employee._id, teamId: employee.Team }),
    );

    return visible.map((employee) => ({
      id: employee._id,
      name: employee.Description ?? String(employee._id),
      team:
        employee.Team != null
          ? {
              id: employee.Team,
              name: employee._Team_description ?? String(employee.Team),
            }
          : null,
      teamCode: employee._Team_code ?? null,
      isSupplier: isExternalEmployeeType(employee._type),
    }));
  }

  /** Equipos del edificio del correctivo, para elegir el intervenido al asignar. */
  async searchCorrectiveAssets(sessionId: string, id: number, query?: string) {
    const card = await this.fetchCorrective(sessionId, id);
    await this.assertVisible(sessionId, card.Site);

    const assets = await this.call(
      () =>
        this.equipment.search(sessionId, {
          query,
          buildingId: card.Site ?? null,
          // Sin texto se trae el edificio entero para filtrar en el cliente
          limit: query?.trim() ? 30 : 300,
        }),
      'Error al buscar equipos en OpenMAINT',
    );

    const data = assets.map((asset) => ({
      id: asset._id,
      code: asset.Code ?? null,
      description: asset.Description ?? null,
      place: asset._Floor_description ?? null,
    }));

    return { success: true, data, meta: { total: data.length } };
  }

  // ── Asignación ─────────────────────────────────────────────────────────────

  /**
   * Asigna cesionario y equipo a un correctivo (`CM02-Advance`).
   *
   * Ojo con el efecto colateral: este avance deja la instancia en
   * `CM-Execution` y OpenMAINT rellena `ExecStartDate` con la fecha prevista,
   * de modo que el trabajo figuraría como iniciado antes de que el técnico lo
   * arranque. Por eso se vacía a continuación — ver `clearAutoFilledExecStart`,
   * que es lo que hace viable el estado derivado «Assigned» de `toCorrective`.
   *
   * **El inicio previsto es obligatorio.** Vale que venga en el DTO o que ya
   * esté en la tarjeta, pero alguno tiene que haber: `ExpExecStartDate` solo es
   * escribible en CM02, así que si el correctivo sale de aquí sin fecha se
   * queda sin planificar para siempre. Ver `CM_PLANNED_START_WRITABLE_STATUS`.
   */
  async assignCorrective(
    sessionId: string,
    id: number,
    dto: AssignAssigneeDto,
  ) {
    const card = await this.fetchCorrectiveWithTask(sessionId, id);

    this.assertStatusIn(
      card.ProcessStatus,
      [CM_STATUS_IDS.ASSIGNMENT],
      'El correctivo no está en el paso de asignación',
    );

    const { assignee: nextAssignee, employees } = await this.findAssignable(
      sessionId,
      dto.assigneeId,
    );
    assertKnownTeam(dto.teamId, employees);
    this.assertNotSupplierAssigned(employees, card.Assignee);

    if (!dto.plannedStart && !card.ExpExecStartDate) {
      throw new BadRequestException(
        'Hay que fijar el inicio previsto antes de asignar el correctivo: ' +
          'después de asignar, OpenMAINT bloquea el campo',
      );
    }

    // Al crear ya no se pide prioridad: la decide el supervisor aquí.
    if (!dto.priority && card.Priority == null) {
      throw new BadRequestException(
        'Hay que fijar la prioridad antes de asignar el correctivo',
      );
    }

    // Los reportes del portal del huésped llegan sin categoría: se elige aquí.
    const categoryId = dto.categoryId ?? card.Category;
    const subcategoryId = dto.subcategoryId ?? card.Subcategory;

    if (!categoryId || !subcategoryId) {
      throw new BadRequestException(
        'Hay que elegir la categoría y la subcategoría antes de asignar el correctivo',
      );
    }

    const { category, subcategory } = await this.categories.resolve(
      categoryId,
      subcategoryId,
    );
    await this.assertInArea(
      sessionId,
      nextAssignee,
      areaOfCategory(category.code),
    );

    // Con «Otro» sin texto nuevo se conserva el título que ya tenía.
    const title = correctiveTitle(
      subcategory,
      dto.shortDescription ?? (subcategory.isOther ? card.ShortDescr : null),
    );

    const fields: Record<string, unknown> = {
      Assignee: dto.assigneeId,
      Category: category.id,
      Subcategory: subcategory.id,
      ShortDescr: title,
    };

    if (dto.priority) {
      fields.Priority = CM_PRIORITY_CODE_TO_ID[dto.priority];
    }

    const team = this.teamToWrite(dto.teamId, nextAssignee);
    if (team !== undefined) fields.Team = team;

    if (dto.plannedStart) {
      fields.ExpExecStartDate = dto.plannedStart;
    }

    if (dto.assetId !== undefined) {
      fields.Asset = dto.assetId;
    }

    await this.call(
      () =>
        this.corrective.advance(sessionId, id, {
          activityId: this.requireActivityId(card._tasklist, id),
          action: CM_ACTIONS.ASSIGN,
          notes: dto.notes?.trim() || null,
          fields,
        }),
      'Error al asignar el correctivo en OpenMAINT',
    );

    const updated = await this.assertCorrectiveReached(
      sessionId,
      id,
      CM_STATUS_IDS.EXECUTION,
      'OpenMAINT aceptó la petición pero no aplicó la asignación del correctivo',
    );

    // Push al cesionario. Fire-and-forget: no debe afectar a la asignación.
    void this.pushDispatch.notifyCorrectiveAssigned({
      id,
      assigneeId: dto.assigneeId,
      unitName: updated._Unit_description,
      floorName: updated._Floor_description,
      buildingName: updated._Site_description,
    });

    const assigned = await this.clearAutoFilledExecStart(
      sessionId,
      id,
      updated,
    );

    if (dto.priority && assigned.Priority !== fields.Priority) {
      this.logger.warn(
        `OpenMAINT no guardó la prioridad ${dto.priority} del correctivo ${id} al asignar`,
      );
    }

    if (
      assigned.Subcategory !== subcategory.id ||
      assigned.ShortDescr !== title
    ) {
      this.logger.warn(
        `OpenMAINT no guardó la categoría o el título del correctivo ${id} al asignar`,
      );
    }

    return { success: true, data: this.toCorrective(assigned) };
  }

  /**
   * Vacía el `ExecStartDate` que OpenMAINT rellena por su cuenta al entrar en
   * Ejecución, copiando la fecha prevista.
   *
   * Sin esto el trabajo aparece iniciado desde el instante en que se asigna: el
   * estado derivado «Assigned» no se activaría nunca y el técnico vería una hora
   * de inicio que no puso. El inicio real lo sella él al empezar.
   *
   * Es best-effort a propósito. La asignación ya se aplicó, así que un fallo
   * aquí no debe reportarse como asignación fallida; solo se pierde el matiz de
   * «Assigned» y el correctivo se muestra como «Execution», que es como estaba
   * antes de este arreglo.
   */
  private async clearAutoFilledExecStart(
    sessionId: string,
    id: number,
    assigned: CorrectiveMaintCard,
  ): Promise<CorrectiveMaintCard> {
    return this.restoreExecStart(sessionId, id, assigned, null);
  }

  /**
   * Deja `ExecStartDate` como estaba antes de una acción que vuelve a entrar en
   * Ejecución, porque OpenMAINT lo rellena por su cuenta al hacerlo.
   */
  private async restoreExecStart(
    sessionId: string,
    id: number,
    assigned: CorrectiveMaintCard,
    previous: string | null,
  ): Promise<CorrectiveMaintCard> {
    const current = assigned.ExecStartDate ?? null;
    const unchanged =
      current === previous ||
      (current !== null &&
        previous !== null &&
        new Date(current).getTime() === new Date(previous).getTime());

    if (unchanged) {
      return assigned;
    }

    try {
      const withTask = await this.corrective.findWithTasklist(sessionId, id);
      const activityId = withTask.data?._tasklist?.[0]?._id;

      if (!activityId) {
        return assigned;
      }

      await this.corrective.saveFields(sessionId, id, {
        activityId,
        fields: { ExecStartDate: previous },
      });

      return (await this.corrective.findById(sessionId, id)).data ?? assigned;
    } catch (error) {
      this.logger.warn(
        `No se pudo restablecer ExecStartDate del correctivo ${id}: el estado ` +
          `«Assigned»/«Execution» puede no coincidir. ${(error as Error)?.message ?? ''}`,
      );

      return assigned;
    }
  }

  /** Rechaza y cierra un correctivo sin ejecutarlo (`CM02-Reject`). */
  async rejectCorrective(
    sessionId: string,
    id: number,
    dto: RejectMaintenanceDto,
  ) {
    const card = await this.fetchCorrectiveWithTask(sessionId, id);

    this.assertStatusIn(
      card.ProcessStatus,
      [CM_STATUS_IDS.ASSIGNMENT],
      'Solo se puede rechazar un correctivo que está en asignación',
    );

    await this.call(
      () =>
        this.corrective.advance(sessionId, id, {
          activityId: this.requireActivityId(card._tasklist, id),
          action: CM_ACTIONS.REJECT_AND_CLOSE,
          notes: dto.notes,
        }),
      'Error al rechazar el correctivo en OpenMAINT',
    );

    const updated = await this.assertCorrectiveReached(
      sessionId,
      id,
      CM_STATUS_IDS.CANCELED,
      'OpenMAINT aceptó la petición pero no cerró el correctivo',
    );

    return { success: true, data: this.toCorrective(updated) };
  }

  /**
   * Asigna cesionario a un preventivo (`PM01-Advance`).
   *
   * `Team` **no es escribible en ningún paso** de `PreventiveMaint`, así que
   * `dto.teamId` se ignora deliberadamente: el equipo sale del plan.
   */
  async assignPreventive(
    sessionId: string,
    id: number,
    dto: AssignAssigneeDto,
  ) {
    const card = await this.fetchPreventiveWithTask(sessionId, id);

    this.assertStatusIn(
      card.ProcessStatus,
      [PM_STATUS_IDS.PLANNING],
      'El preventivo no está en planificación',
    );

    const { assignee } = await this.findAssignable(sessionId, dto.assigneeId);
    await this.assertInArea(sessionId, assignee, 'maintenance');

    if (dto.teamId !== undefined) {
      this.logger.warn(
        `Se ignora teamId=${dto.teamId} en el preventivo ${id}: Team no es ` +
          'escribible en PreventiveMaint',
      );
    }

    await this.call(
      () =>
        this.preventive.advance(sessionId, id, {
          activityId: this.requireActivityId(card._tasklist, id),
          action: PM_ACTIONS.ASSIGN,
          notes: dto.notes ?? null,
          fields: { Assignee: dto.assigneeId },
        }),
      'Error al asignar el preventivo en OpenMAINT',
    );

    const updated = await this.assertPreventiveReached(
      sessionId,
      id,
      PM_STATUS_IDS.ACCEPTANCE,
      'OpenMAINT aceptó la petición pero no aplicó la asignación del preventivo',
    );

    void this.pushDispatch.notifyPreventiveAssigned({
      id,
      assigneeId: dto.assigneeId,
      assetName: preventiveEquipmentName(updated),
      buildingName: updated._Site_description,
    });

    return { success: true, data: this.toPreventive(updated) };
  }

  /**
   * Devuelve a ejecución un preventivo suspendido (`PM04-Advance`).
   *
   * El paso `PM04-Suspension` solo ofrece dos acciones —«Resume execution» y
   * «Change assignee»—, así que reanudar es la única forma de sacarlo de ahí.
   * Hasta ahora había que hacerlo desde la interfaz de openMAINT.
   *
   * **El motivo de suspensión lo limpia openMAINT solo**: no hay que enviar
   * `SuspensionReason: null`. Verificado en el clon (2026-08-24) sobre
   * `PM.2026.0331`, que volvió a `PM-Execution` con la actividad `PM03`.
   *
   * Las actividades marcadas «N.D.» durante la suspensión no se tocan aquí: se
   * limpian cuando el técnico abre el mantenimiento, porque `openMaintenance`
   * llama a `clearNotDone` en cuanto la ficha está en ejecución.
   */
  async resumePreventive(sessionId: string, id: number) {
    const card = await this.fetchPreventiveWithTask(sessionId, id);

    this.assertStatusIn(
      card.ProcessStatus,
      [PM_STATUS_IDS.SUSPENSION],
      'Solo se puede reanudar un preventivo suspendido',
    );

    await this.call(
      () =>
        this.preventive.advance(sessionId, id, {
          activityId: this.requireActivityId(card._tasklist, id),
          action: PM_ACTIONS.RESUME,
        }),
      'Error al reanudar el preventivo en OpenMAINT',
    );

    const updated = await this.assertPreventiveReached(
      sessionId,
      id,
      PM_STATUS_IDS.EXECUTION,
      'OpenMAINT aceptó la petición pero no reanudó el preventivo',
    );

    // Push al cesionario. Fire-and-forget: no debe afectar a la reanudación.
    void this.notifyPreventiveResumed(sessionId, id, updated);

    return { success: true, data: this.toPreventive(updated) };
  }

  /**
   * El nombre del supervisor sale de la sesión: los endpoints de supervisión
   * solo reciben sessionId y rol, nunca la identidad del usuario.
   * Best-effort: nunca propaga.
   */
  private async notifyPreventiveResumed(
    sessionId: string,
    id: number,
    card: PreventiveMaintCard,
  ): Promise<void> {
    if (!card.Assignee) return;

    const session = await this.openmaint
      .getSession(sessionId)
      .catch(() => null);

    await this.pushDispatch.notifyPreventiveResumed({
      id,
      assigneeId: card.Assignee,
      supervisorName: session?.userDescription ?? session?.username,
      assetName: preventiveEquipmentName(card),
      buildingName: card._Site_description,
    });
  }

  /**
   * Cambia el cesionario sin mover el flujo.
   *
   * En la mayoría de los pasos basta un `saveFields`. La excepción es un
   * preventivo **suspendido**, donde se usa `PM04-Return` porque el flujo
   * declara esa acción para exactamente esto (ver más abajo).
   *
   * **El equipo se puede cambiar en algunos pasos.** En correctivo `Team` es
   * escribible en `CM02-Assignment` y `CM07-Management`, no en
   * `CM03-Execution` (ver `CM_TEAM_WRITABLE_STATUS`); en preventivo no lo es en
   * ninguno. Cuando el paso no lo admite se ignora y se registra en el log, en
   * vez de fallar: OpenMAINT lo descartaría en silencio de todos modos.
   */
  async updateAssignee(
    sessionId: string,
    kind: Kind,
    id: number,
    assigneeId: number,
    teamId?: number,
    notes?: string,
  ) {
    const { assignee: nextAssignee, employees } = await this.findAssignable(
      sessionId,
      assigneeId,
    );
    assertKnownTeam(teamId, employees);

    if (kind === 'corrective') {
      const card = await this.fetchCorrectiveWithTask(sessionId, id);

      this.assertStatusIn(
        card.ProcessStatus,
        CM_ASSIGNEE_WRITABLE_STATUS,
        'El correctivo está en un paso que no permite cambiar el cesionario',
      );

      const puedeCambiarEquipo =
        card.ProcessStatus != null &&
        CM_TEAM_WRITABLE_STATUS.includes(card.ProcessStatus as CmStatusId);

      if (teamId !== undefined && !puedeCambiarEquipo) {
        this.logger.warn(
          `Se ignora teamId=${teamId} en el correctivo ${id}: Team no es ` +
            `escribible en ${card._ProcessStatus_code}`,
        );
      }

      const nuevoEquipo = puedeCambiarEquipo
        ? this.teamToWrite(teamId, nextAssignee)
        : undefined;

      this.assertNotSupplierAssigned(employees, card.Assignee);
      const category = card.Category
        ? (await this.categories.list()).find((c) => c.id === card.Category)
        : undefined;
      await this.assertInArea(
        sessionId,
        nextAssignee,
        areaOfCategory(category?.code),
      );

      const fields: Record<string, unknown> = { Assignee: assigneeId };

      if (nuevoEquipo !== undefined) {
        fields.Team = nuevoEquipo;
      }

      const note = notes?.trim();

      // Con nota se usa `CM03-Return`, la acción del flujo para cambiar de
      // persona sin salir de Ejecución: un guardado no deja nada en la bitácora.
      if (note && card.ProcessStatus === CM_STATUS_IDS.EXECUTION) {
        await this.call(
          () =>
            this.corrective.advance(sessionId, id, {
              activityId: this.requireActivityId(card._tasklist, id),
              action: CM_ACTIONS.CHANGE_ASSIGNEE,
              notes: note,
              fields,
            }),
          'Error al reasignar el correctivo en OpenMAINT',
        );

        const returned = await this.assertCorrectiveReached(
          sessionId,
          id,
          CM_STATUS_IDS.EXECUTION,
          'OpenMAINT aceptó la petición pero no aplicó la reasignación del correctivo',
        );

        // Volver a entrar en Ejecución no debe tocar el inicio que ya había.
        const kept = await this.restoreExecStart(
          sessionId,
          id,
          returned,
          card.ExecStartDate ?? null,
        );

        return { success: true, data: this.toCorrective(kept) };
      }

      await this.call(
        () =>
          this.corrective.saveFields(sessionId, id, {
            activityId: this.requireActivityId(card._tasklist, id),
            fields,
          }),
        'Error al reasignar el correctivo en OpenMAINT',
      );

      const updated = await this.fetchCorrective(sessionId, id);
      return { success: true, data: this.toCorrective(updated) };
    }

    if (teamId !== undefined) {
      this.logger.warn(
        `Se ignora teamId=${teamId} en el preventivo ${id}: Team no es ` +
          'escribible en PreventiveMaint',
      );
    }

    const card = await this.fetchPreventiveWithTask(sessionId, id);

    if ((card._FlowStatus_code ?? '').startsWith('closed')) {
      throw new ConflictException(
        'El preventivo está cerrado y ya no admite cambios',
      );
    }

    this.assertNotSupplierAssigned(employees, card.Assignee);
    await this.assertInArea(sessionId, nextAssignee, 'maintenance');

    const activityId = this.requireActivityId(card._tasklist, id);

    /**
     * Estando suspendido se usa la acción del propio flujo, `PM04-Return`
     * («Change assignee»), en vez de escribir el campo a pelo.
     *
     * `PM04-Suspension` declara exactamente dos salidas —reanudar y cambiar
     * cesionario— y esta es la segunda. Un `saveFields` también cambia el
     * campo, pero pasa de largo del flujo: la bitácora del proceso no registra
     * que hubo una reasignación. Reanudar sigue siendo una acción aparte.
     *
     * Pese al nombre, `PM04-Return` **no mueve el proceso**: vuelve a entrar en
     * `PM04` conservando estado y motivo de suspensión. Comprobado en el clon
     * (2026-08-24); la nota que decía que las acciones `*-Return` obligaban a
     * avanzar era falsa.
     */
    if (card.ProcessStatus === PM_STATUS_IDS.SUSPENSION) {
      await this.call(
        () =>
          this.preventive.advance(sessionId, id, {
            activityId,
            action: PM_ACTIONS.CHANGE_ASSIGNEE,
            fields: { Assignee: assigneeId },
          }),
        'Error al reasignar el preventivo suspendido en OpenMAINT',
      );

      // OpenMAINT responde 200 aunque no aplique nada, así que se comprueba
      // que siga suspendido en vez de dar por bueno el avance.
      const resuspendido = await this.assertPreventiveReached(
        sessionId,
        id,
        PM_STATUS_IDS.SUSPENSION,
        'OpenMAINT aceptó la petición pero sacó el preventivo de suspensión',
      );

      return { success: true, data: this.toPreventive(resuspendido) };
    }

    await this.call(
      () =>
        this.preventive.saveFields(sessionId, id, {
          activityId,
          fields: { Assignee: assigneeId },
        }),
      'Error al reasignar el preventivo en OpenMAINT',
    );

    const updated = await this.fetchPreventive(sessionId, id);
    return { success: true, data: this.toPreventive(updated) };
  }

  // ── Revisión de cierre ─────────────────────────────────────────────────────

  /**
   * Aprueba o devuelve un correctivo que espera revisión en `CM05-Accounting`.
   *
   * No existe equivalente en preventivos: `PM03-Advance` cierra el proceso, y
   * un proceso `closed.completed` tiene su tarea en `writable: false` con
   * `performer: "nobody"` — no se puede ni aprobar ni reabrir.
   */
  async reviewCorrective(
    sessionId: string,
    id: number,
    dto: ReviewMaintenanceDto,
  ) {
    if (!dto.approved && !dto.notes?.trim()) {
      throw new BadRequestException(
        'El motivo es obligatorio al rechazar el cierre',
      );
    }

    const card = await this.fetchCorrectiveWithTask(sessionId, id);

    this.assertStatusIn(
      card.ProcessStatus,
      [CM_PENDING_REVIEW_STATUS],
      'El correctivo no está pendiente de revisión',
    );

    await this.call(
      () =>
        this.corrective.advance(sessionId, id, {
          activityId: this.requireActivityId(card._tasklist, id),
          action: dto.approved
            ? CM_ACTIONS.APPROVE
            : CM_ACTIONS.BACK_TO_ASSIGNMENT,
          notes: dto.notes?.trim() || null,
        }),
      'Error al registrar la revisión en OpenMAINT',
    );

    // Al rechazar sabemos exactamente dónde debe quedar; al aprobar el flujo
    // puede seguir a control o al cierre según la configuración, así que solo
    // comprobamos que se haya movido de Accounting.
    const updated = await this.fetchCorrective(sessionId, id);

    if (updated.ProcessStatus === CM_PENDING_REVIEW_STATUS) {
      this.logger.error(
        `OpenMAINT aceptó la revisión de ${updated.Number ?? id} pero sigue en ` +
          `${updated._ProcessStatus_code}`,
      );
      throw new BadGatewayException(
        'OpenMAINT aceptó la petición pero no aplicó la revisión',
      );
    }

    return { success: true, data: this.toCorrective(updated) };
  }

  // ── Fecha prevista de inicio ───────────────────────────────────────────────

  /** `ExpExecStartDate` solo es escribible en CM02 (correctivo) y PM02 (preventivo). */
  async updatePlannedStart(
    sessionId: string,
    kind: Kind,
    id: number,
    plannedStart: string,
  ) {
    if (kind === 'corrective') {
      const card = await this.fetchCorrectiveWithTask(sessionId, id);

      this.assertStatusIn(
        card.ProcessStatus,
        CM_PLANNED_START_WRITABLE_STATUS,
        'La fecha prevista solo se puede fijar mientras el correctivo está en asignación',
      );

      await this.call(
        () =>
          this.corrective.saveFields(sessionId, id, {
            activityId: this.requireActivityId(card._tasklist, id),
            fields: { ExpExecStartDate: plannedStart },
          }),
        'Error al guardar la fecha prevista en OpenMAINT',
      );

      return {
        success: true,
        data: this.toCorrective(await this.fetchCorrective(sessionId, id)),
      };
    }

    const card = await this.fetchPreventiveWithTask(sessionId, id);

    this.assertStatusIn(
      card.ProcessStatus,
      [PM_STATUS_IDS.ACCEPTANCE],
      'La fecha prevista solo se puede fijar mientras el preventivo está en asignación',
    );

    await this.call(
      () =>
        this.preventive.saveFields(sessionId, id, {
          activityId: this.requireActivityId(card._tasklist, id),
          fields: { ExpExecStartDate: plannedStart },
        }),
      'Error al guardar la fecha prevista en OpenMAINT',
    );

    return {
      success: true,
      data: this.toPreventive(await this.fetchPreventive(sessionId, id)),
    };
  }

  // ── Mapeo al contrato público ──────────────────────────────────────────────

  private toCorrective(card: CorrectiveMaintCard): SupervisedMaintenance {
    const isClosed = (card._FlowStatus_code ?? '').startsWith('closed');
    const dueDate = card.DueExecEndDate ?? null;
    const register = card.Register ?? card._Register_html ?? null;
    const reportNotes = extractReportNotes(register);

    return {
      id: card._id,
      kind: 'corrective',
      number: card.Number ?? null,
      subject: card.ShortDescr ?? null,
      statusCode: resolveCorrectiveStatus(
        card._ProcessStatus_code,
        card.ExecStartDate,
      ),
      status:
        card._ProcessStatus_description_translation ??
        card._ProcessStatus_description ??
        null,
      isClosed,
      site: card._Site_description ?? null,
      floor: card._Floor_description ?? null,
      area: card._Unit_description ?? card._CommonArea_description ?? null,
      reporter: resolveReporter(reportNotes, card._Requester_description),
      asset: this.toRef(card.Asset, card._Asset_description),
      ...toCategoryRefs(card),
      assignee: this.toRef(card.Assignee, card._Assignee_description),
      team: this.toRef(card.Team, card._Team_description),
      priority: this.toPriority(card),
      openingDate: card.OpeningDate ?? null,
      plannedStart: card.ExpExecStartDate ?? null,
      dueDate,
      isOverdue: this.isOverdue(dueDate, isClosed),
      execStartDate: card.ExecStartDate ?? null,
      execEndDate: card.ExecEndDate ?? null,
      reportNotes,
      log: extractRegisterLog(register, card._ProcessStatus_code),
    };
  }

  private toPreventive(card: PreventiveMaintCard): SupervisedMaintenance {
    const code = card._ProcessStatus_code ?? null;
    const isClosed = (card._FlowStatus_code ?? '').startsWith('closed');
    const dueDate = card.DueExecEndDate ?? null;

    return {
      id: card._id,
      kind: 'preventive',
      number: card.Number ?? null,
      subject: card.ShortDescr ?? null,
      statusCode: code ? (PM_STATUS_CODE_TO_NAME[code] ?? code) : null,
      status:
        card._ProcessStatus_description_translation ??
        card._ProcessStatus_description ??
        null,
      isClosed,
      site: card._Site_description ?? null,
      asset: this.toEquipmentRef(card),
      plan: this.toRef(card.PrevMaintConfig, card._PrevMaintConfig_description),
      assignee: this.toRef(card.Assignee, card._Assignee_description),
      team: this.toRef(card.Team, card._Team_description),
      // El atributo existe en PreventiveMaint pero está siempre nulo; se mapea
      // igual para no tratar los dos tipos de forma distinta sin motivo.
      priority: this.toPriority(card),
      openingDate: card.OpeningDate ?? null,
      plannedStart: card.ExpExecStartDate ?? null,
      dueDate,
      isOverdue: this.isOverdue(dueDate, isClosed),
      execStartDate: card.ExecStartDate ?? null,
      execEndDate: card.ExecEndDate ?? null,
      // Contexto para decidir si reanudar. OpenMAINT lo limpia al hacerlo, así
      // que solo trae valor mientras está suspendido.
      suspensionReason:
        card._SuspensionReason_description_translation ??
        card._SuspensionReason_description ??
        null,
      // En preventivos la primera nota es un paso más, no un reporte
      log: extractRegisterLog(
        card.Register ?? card._Register_html ?? null,
        code,
        true,
      ),
    };
  }

  private toRef(id?: number | null, description?: string | null) {
    return id != null ? { id, name: description ?? String(id) } : null;
  }

  private toEquipmentRef(card: PreventiveMaintCard) {
    const equipment = preventiveEquipment(card);
    return equipment ? this.toRef(equipment.id, equipment.name) : null;
  }

  /** El `code` sale del ID del lookup; la etiqueta, de lo que traduzca OpenMAINT. */
  private toPriority(card: {
    Priority?: number | null;
    _Priority_description?: string | null;
    _Priority_description_translation?: string | null;
  }) {
    if (card.Priority == null) {
      return null;
    }

    const code = CM_PRIORITY_CODES[card.Priority];

    if (!code) {
      this.logger.warn(
        `Prioridad ${card.Priority} sin código conocido; revisa CM_PRIORITY_IDS`,
      );
      return null;
    }

    return {
      code,
      label:
        card._Priority_description_translation ??
        card._Priority_description ??
        code,
    };
  }

  /** Un mantenimiento está vencido si sigue abierto y ya pasó su fecha límite. */
  private isOverdue(dueDate: string | null, isClosed: boolean): boolean {
    if (isClosed || !dueDate) {
      return false;
    }

    const due = new Date(dueDate).getTime();

    return Number.isFinite(due) && due < Date.now();
  }

  // ── Utilidades ─────────────────────────────────────────────────────────────

  private resolveCorrectiveStatus(status: string): CmStatusId {
    const id = CM_STATUS_NAME_TO_ID[status];

    if (!id) {
      throw new BadRequestException(
        `Estado de correctivo no válido: ${status}`,
      );
    }

    return id;
  }

  private resolvePreventiveStatus(status: string): PmStatusId {
    const id = PM_STATUS_NAME_TO_ID[status];

    if (!id) {
      throw new BadRequestException(
        `Estado de preventivo no válido: ${status}`,
      );
    }

    return id;
  }

  private async countPendingReview(
    sessionId: string,
    includeTestData: boolean,
  ): Promise<number | null> {
    try {
      return await this.corrective.count(sessionId, {
        statusIds: [CM_PENDING_REVIEW_STATUS],
        includeTestData,
      });
    } catch {
      // El contador es informativo: si falla, el listado sigue sirviendo.
      return null;
    }
  }

  /**
   * Cuántos mantenimientos esperan cesionario. Es el trabajo que el supervisor
   * tiene pendiente de despachar, así que va en un contador propio y no
   * depende del filtro que tenga puesto en la lista.
   */
  private async countUnassigned(
    kind: Kind,
    sessionId: string,
    includeTestData: boolean,
  ): Promise<number | null> {
    try {
      return kind === 'corrective'
        ? await this.corrective.count(sessionId, {
            assigned: false,
            includeTestData,
          })
        : await this.preventive.count(sessionId, {
            assigned: false,
            includeTestData,
          });
    } catch {
      // El contador es informativo: si falla, el listado sigue sirviendo.
      return null;
    }
  }

  /** Empleado asignable (existe, no es proveedor ni cliente) y la lista de fichas leída. */
  private async findAssignable(
    sessionId: string,
    assigneeId: number,
  ): Promise<{ assignee: EmployeeRow; employees: Assignee[] }> {
    const employees = await this.fetchEmployees(sessionId);
    const assignee = employees.find((employee) => employee.id === assigneeId);

    if (!assignee) {
      throw new NotFoundException('El empleado indicado no existe');
    }
    if (assignee.isSupplier) {
      throw new ConflictException(
        'No se puede asignar a un proveedor por esta vía: pertenece a un solo equipo',
      );
    }

    return { assignee, employees };
  }

  private async assertInArea(
    sessionId: string,
    assignee: EmployeeRow,
    area: TeamArea,
  ): Promise<void> {
    const [match] = await this.testData.filterByArea(
      [assignee],
      area,
      await this.testData.canSeeTestData(sessionId),
      areaPick,
    );
    if (!match) {
      throw new BadRequestException(
        `El responsable no es del equipo de ${area === 'cleaning' ? 'limpieza' : 'mantenimiento'}`,
      );
    }
  }

  /** Una orden atendida por un proveedor no se reasigna. */
  private assertNotSupplierAssigned(
    employees: Assignee[],
    currentAssigneeId: number | null | undefined,
  ): void {
    if (currentAssigneeId == null) return;

    if (employees.find((e) => e.id === currentAssigneeId)?.isSupplier) {
      throw new ConflictException(
        'El mantenimiento lo atiende un proveedor y no se puede reasignar',
      );
    }
  }

  /** El equipo de la orden sigue al responsable, salvo `teamId` explícito. */
  private teamToWrite(
    teamId: number | undefined,
    next: Assignee,
  ): number | undefined {
    return teamId ?? next.team?.id;
  }

  private assertStatusIn(
    current: number | null | undefined,
    allowed: readonly number[],
    reason: string,
  ): void {
    if (current == null || !allowed.includes(current)) {
      throw new ConflictException(reason);
    }
  }

  private requireActivityId(
    tasklist: { _id: string }[] | undefined,
    id: number,
  ): string {
    const activityId = tasklist?.[0]?._id;

    if (!activityId) {
      throw new ConflictException(
        `El mantenimiento ${id} no tiene una actividad disponible; ` +
          'probablemente ya está cerrado',
      );
    }

    return activityId;
  }

  /** 404 si el edificio es de prueba y el usuario no lo es. */
  private async assertVisible(sessionId: string, siteId?: number | null) {
    if (
      (await this.testData.isHiddenSite(siteId)) &&
      !(await this.testData.canSeeTestData(sessionId))
    ) {
      throw new NotFoundException('Mantenimiento no encontrado');
    }
  }

  private async fetchCorrective(sessionId: string, id: number) {
    const response = await this.call(
      () => this.corrective.findById(sessionId, id),
      'Error al consultar el correctivo en OpenMAINT',
    );

    if (!response.data) {
      throw new NotFoundException('Correctivo no encontrado');
    }

    return response.data;
  }

  private async fetchCorrectiveWithTask(sessionId: string, id: number) {
    const response = await this.call(
      () => this.corrective.findWithTasklist(sessionId, id),
      'Error al consultar el correctivo en OpenMAINT',
    );

    if (!response.data) {
      throw new NotFoundException('Correctivo no encontrado');
    }

    return response.data;
  }

  private async fetchPreventive(sessionId: string, id: number) {
    const response = await this.call(
      () => this.preventive.findById(sessionId, id),
      'Error al consultar el preventivo en OpenMAINT',
    );

    if (!response.data) {
      throw new NotFoundException('Preventivo no encontrado');
    }

    return response.data;
  }

  private async fetchPreventiveWithTask(sessionId: string, id: number) {
    const response = await this.call(
      () => this.preventive.findWithTasklist(sessionId, id),
      'Error al consultar el preventivo en OpenMAINT',
    );

    if (!response.data) {
      throw new NotFoundException('Preventivo no encontrado');
    }

    return response.data;
  }

  /**
   * OpenMAINT responde 200 a un `_advance` aunque no avance (por ejemplo si el
   * grupo del usuario no es el performer del paso): guarda los atributos y deja
   * el proceso donde estaba. Sin esta comprobación le diríamos al supervisor
   * que asignó un trabajo que en realidad sigue sin asignar.
   */
  private async assertCorrectiveReached(
    sessionId: string,
    id: number,
    expected: CmStatusId,
    reason: string,
  ): Promise<CorrectiveMaintCard> {
    const card = await this.fetchCorrective(sessionId, id);

    if (card.ProcessStatus !== expected) {
      this.logger.error(
        `OpenMAINT aceptó el avance de ${card.Number ?? id} pero sigue en ` +
          `${card._ProcessStatus_code ?? card.ProcessStatus}`,
      );
      throw new BadGatewayException(reason);
    }

    return card;
  }

  private async assertPreventiveReached(
    sessionId: string,
    id: number,
    expected: PmStatusId,
    reason: string,
  ): Promise<PreventiveMaintCard> {
    const card = await this.fetchPreventive(sessionId, id);

    if (card.ProcessStatus !== expected) {
      this.logger.error(
        `OpenMAINT aceptó el avance de ${card.Number ?? id} pero sigue en ` +
          `${card._ProcessStatus_code ?? card.ProcessStatus}`,
      );
      throw new BadGatewayException(reason);
    }

    return card;
  }

  /** Traduce los fallos de OpenMAINT sin tragarse los 401 de sesión caducada. */
  private async call<T>(
    operation: () => Promise<T>,
    reason: string,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ConflictException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }

      if (this.getErrorStatus(error) === 401) {
        throw new UnauthorizedException('La sesión de OpenMAINT ha caducado');
      }

      // OpenMAINT devuelve 400 —no 404— cuando la tarjeta no existe o la
      // sesión no tiene permiso para verla. Sin esto saldría un 502, que haría
      // pensar que OpenMAINT está caído.
      if (this.isCardNotFound(error)) {
        throw new NotFoundException(
          'El mantenimiento no existe o no es accesible',
        );
      }

      if (this.isStaleActivity(error)) {
        throw new ConflictException(
          'El mantenimiento cambió de estado mientras se enviaba la acción. ' +
            'Vuelve a cargarlo e inténtalo de nuevo',
        );
      }

      this.logger.error(`${reason} — ${describeError(error)}`);
      throw new BadGatewayException(reason);
    }
  }

  /** `card not existing or user not authorized to access card` con status 400. */
  private isCardNotFound(error: unknown): boolean {
    if (this.getErrorStatus(error) !== 400) {
      return false;
    }

    const data = (error as { response?: { data?: unknown } })?.response?.data;
    const message = (data as { messages?: { message?: string }[] })
      ?.messages?.[0]?.message;

    return typeof message === 'string' && message.includes('card not existing');
  }

  /**
   * La actividad que se envió ya no existe porque el flujo avanzó entretanto.
   *
   * Cada avance **consume** el `_tasklist[0]._id` y crea otro para el paso
   * siguiente. Los servicios lo releen justo antes de actuar, pero si dos
   * acciones se solapan —doble clic, dos pestañas, o la propia interfaz de
   * openMAINT abierta al lado— la segunda llega con un id ya gastado y
   * openMAINT responde con un 500 y un volcado de Java:
   *
   *     WorkflowException: error building task for card = Flow{…},
   *     user task id = …, caused by NullPointerException: task not found
   *
   * Traducirlo a un 409 evita enseñar la traza y dice qué hacer: recargar.
   */
  private isStaleActivity(error: unknown): boolean {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    const message = (data as { messages?: { message?: string }[] })
      ?.messages?.[0]?.message;

    return (
      typeof message === 'string' &&
      message.includes('task not found for instanceId')
    );
  }

  private getErrorStatus(error: unknown): number | undefined {
    if (
      error &&
      typeof error === 'object' &&
      'response' in error &&
      error.response &&
      typeof error.response === 'object' &&
      'status' in error.response &&
      typeof error.response.status === 'number'
    ) {
      return error.response.status;
    }

    return undefined;
  }
}
