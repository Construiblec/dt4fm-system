import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HostawayService } from '../../integrations/hostaway/hostaway.service';
import { TestDataVisibilityService } from '../../integrations/openmaint/test-data-visibility.service';
import { PushDispatchService } from '../push-notifications/push-dispatch.service';
import {
  AttachmentCard,
  CleaningActivityCard,
  CleaningTaskCard,
  CleaningTasksOpenmaintService,
} from './cleaning-tasks.openmaint.service';
import {
  PHASE_DESC_TO_ID,
  PHASE_IDS,
  PHASE_NAMES,
  PHASE_TRANSITIONS,
  PhaseId,
} from './constants/phase.constants';
import {
  isCoordinatorOnly,
  SUPERVISOR_ROLES,
} from './constants/roles.constants';
import {
  MAX_SUPERVISION_EVIDENCE,
  resolveAttachmentOrigin,
  SUPERVISION_EVIDENCE_FILE_PREFIX,
  SUPERVISION_EVIDENCE_PHASES,
  SUPERVISION_EVIDENCE_TAG,
} from './constants/supervision-evidence.constants';
import { CancelTaskDto } from './dto/cancel-task.dto';
import { CompleteTaskDto } from './dto/complete-task.dto';
import { CreateCleaningTaskDto } from './dto/create-cleaning-task.dto';
import { CreateManualCleaningTaskDto } from './dto/create-manual-cleaning-task.dto';
import { SaveCleaningActivityDto } from './dto/save-cleaning-activity.dto';
import { GetCheckoutsQueryDto } from './dto/get-checkouts-query.dto';
import { PauseTaskDto } from './dto/pause-task.dto';
import { ReopenTaskDto } from './dto/reopen-task.dto';
import { ReviewTaskDto } from './dto/review-task.dto';
import { UpdateCleaningTaskDto } from './dto/update-cleaning-task.dto';
import { UploadAttachmentDto } from './dto/upload-attachment.dto';
import { CleaningReservationLockService } from './cleaning-reservation-lock.service';
import {
  CleaningSupervisionsService,
  SupervisionSummary,
} from './cleaning-supervisions.service';
import { SUPERVISION_TEMPLATE_CODE } from './constants/supervision.constants';
import { readCsvTemplate } from './utils/csv-template.util';
import {
  assertValidPhoto,
  buildUniqueFileName,
  UploadedFile,
} from './utils/photo-upload.util';
import { validateSupervisionTemplate } from './utils/supervision-checklist.util';
import {
  formatLogTimestamp,
  parseLogMarks,
  parseUtcCutoff,
} from './utils/team-log-marks.util';
import {
  extractDraftObservations,
  stripDraftObservations,
} from './utils/team-observations.util';

const PHASE_LOOKUP = { Assigned: 'Assigned' };
const SOURCE_LOOKUP = { Hostaway: 'Hostaway', Manual: 'Manual' };
export {
  extractDraftObservations,
  stripDraftObservations,
} from './utils/team-observations.util';
export {
  SUPERVISOR_ROLES,
  isSupervisorRole,
} from './constants/roles.constants';

/**
 * Prefijos de las marcas que se escriben en TeamObservations. La marca completa
 * lleva dentro la fecha y hora del evento:
 *
 *   [Pausado: 2026-08-19 | 10:20]: se acabó el detergente
 *   [Reanudado: 2026-08-19 | 10:34]
 *
 * Se buscan por prefijo, así que las notas del formato anterior (`[Pausado]:` y
 * `[Reanudado]:`) siguen reconociéndose.
 */
const PAUSE_MARKER = '[Pausado';
const RESUME_MARKER = '[Reanudado';
/**
 * Arranque de una tarea reabierta, que no es lo mismo que reanudar una pausa: el
 * cronómetro vuelve a cero y lo que se trabaje se suma a lo que ya había. Por eso
 * hace falta distinguirlos en la bitácora y no solo por la fase.
 *
 * La marca lleva además el tiempo que la tarea ya tenía al reabrirse:
 *
 *   [Reiniciado: 2026-08-19 | 10:34 | 25min]
 *
 * OpenMAINT guarda una sola cifra de tiempo, la total. Sin ese número, al
 * reanudar una pausa hecha dentro de una sesión reabierta no habría forma de
 * saber qué parte del acumulado pertenece a esta sesión, y el cronómetro
 * reaparecería con el histórico incluido.
 */
const RESTART_MARKER = '[Reiniciado';

/**
 * Una tarea está en pausa si volvió a Assigned y la última marca escrita en
 * TeamObservations es la de pausa (no la de reanudación).
 *
 * OpenMAINT no tiene una fase "Paused" y no se creó una a propósito, así que el
 * estado vive en la bitácora del empleado. Por eso el backend lo resuelve una sola
 * vez aquí y lo expone como el booleano `isPaused`: ninguna vista debe leer el
 * texto de las observaciones para deducirlo.
 */
export const isPausedTask = (task: any): boolean => {
  const phaseDesc = task?._phase_description ?? String(task?.phase ?? '');
  if (phaseDesc !== PHASE_NAMES[PHASE_IDS.ASSIGNED]) return false;

  const notes = String(task?.TeamObservations ?? '');
  const lastPause = notes.lastIndexOf(PAUSE_MARKER);
  return lastPause !== -1 && lastPause > notes.lastIndexOf(RESUME_MARKER);
};

/** Tope de TeamObservations, bitácora y borrador incluidos. */
const MAX_TEAM_OBSERVATIONS = 500;

/**
 * Instante en que arrancó la ejecución que está corriendo AHORA, o null si la
 * tarea no está en ejecución.
 *
 * Es el cero del cronómetro, y vive en OpenMAINT para que no dependa del
 * navegador: dos ventanas, otro dispositivo o una recarga calculan todas el mismo
 * tiempo transcurrido. Antes esta marca solo existía en el localStorage del
 * equipo, así que cada carga de página la reinventaba y el conteo volvía a cero.
 *
 * De dónde sale, en orden:
 * 1. La última nota de reanudación que escribe startTask a partir del segundo
 *    arranque (reanudar una pausa o reabrir). Se lee tanto el formato actual,
 *    `[Reanudado: 2026-08-19 | 10:34]`, como el anterior, `[Reanudado]: <ISO>`.
 * 2. ActualStartTime, válido solo mientras la tarea no acumule tiempo: es su
 *    primera y única ejecución.
 * Si no hay ninguno (tarea que ya venía corriendo desde antes de esta versión),
 * devuelve null y el front cae a su marca local.
 *
 * La hora legible va sin segundos, así que el cero queda redondeado al minuto:
 * el tiempo contado puede quedar hasta 59 s por encima del real, nunca por debajo.
 */
export const resolveSessionStartedAt = (
  task: any,
  utcCutoff?: Date | null,
): string | null => {
  const phaseDesc = task?._phase_description ?? String(task?.phase ?? '');
  if (phaseDesc !== PHASE_NAMES[PHASE_IDS.IN_EXECUTION]) return null;

  const notes = String(task?.TeamObservations ?? '');
  // Gana la última marca de reanudación o reinicio del texto, sin importar su formato.
  const lastResume = parseLogMarks(notes, utcCutoff)
    .filter((mark) => mark.kind !== 'pause')
    .at(-1);
  // Una marca futura sería una hora mal interpretada: no se ancla el cronómetro a ella.
  if (lastResume) {
    return new Date(
      Math.min(lastResume.at.getTime(), Date.now()),
    ).toISOString();
  }

  const accumulated = Number(task?.ExecutionTime);
  const hasAccumulated = !isNaN(accumulated) && accumulated > 0;
  return hasAccumulated ? null : (task?.ActualStartTime ?? null);
};

/**
 * Minutos con los que ARRANCA el cronómetro de la ejecución en curso.
 *
 * Distingue los dos arranques que no son el primero, y por eso se decide en el
 * servidor y no en el navegador:
 * - Reanudar una pausa continúa el conteo: parte del tiempo ya guardado.
 * - Reabrir una tarea empieza de cero, y lo que se trabaje se suma al acumulado.
 *
 * Ojo: esto es solo lo que se muestra. El total que se registra en ExecutionTime
 * siempre es `acumulado + lo de esta sesión`, así que en una tarea reabierta el
 * cronómetro marca menos que el tiempo total de la tarea, a propósito.
 */
export const resolveSessionBaseMinutes = (task: any): number => {
  const phaseDesc = task?._phase_description ?? String(task?.phase ?? '');
  if (phaseDesc !== PHASE_NAMES[PHASE_IDS.IN_EXECUTION]) return 0;

  const notes = String(task?.TeamObservations ?? '');
  const lastResume = notes.lastIndexOf(RESUME_MARKER);
  if (lastResume === -1) return 0;
  if (notes.lastIndexOf(RESTART_MARKER) > lastResume) return 0;

  const accumulated = Number(task?.ExecutionTime);
  if (isNaN(accumulated) || accumulated <= 0) return 0;

  // Se reanuda una pausa: el reloj sigue desde lo trabajado en ESTA sesión, o sea
  // el acumulado menos lo que la tarea ya arrastraba cuando se reabrió.
  return Math.max(0, accumulated - resolveSessionCarryMinutes(task));
};

/**
 * Minutos que la tarea ya tenía cuando se reabrió, leídos de la última marca de
 * reinicio. No pertenecen a la sesión en curso: el cronómetro los ignora, aunque
 * sigan sumando en el total de OpenMAINT.
 *
 * Cero si la tarea nunca se reabrió, o si la marca es de una versión anterior que
 * todavía no anotaba el número.
 */
export const resolveSessionCarryMinutes = (task: any): number => {
  const notes = String(task?.TeamObservations ?? '');
  let carry = 0;

  for (const match of notes.matchAll(
    /\[Reiniciado:[^\]]*\|\s*([\d.]+)\s*min\s*\]/g,
  )) {
    const parsed = Number(match[1]);
    if (!isNaN(parsed) && parsed >= 0) carry = parsed;
  }

  return carry;
};
const ALLOWED_UPLOAD_PHASES = ['InExecution', 'Completed'];
/** Tope de fotos del operario. La evidencia de supervisión tiene el suyo. */
const MAX_ATTACHMENTS = 10;
/**
 * Tope defensivo, en minutos, para el tiempo total de ejecución reportado por el
 * front. Es un acumulado entre pausas y reaperturas, así que se deja holgado
 * (7 días) y solo ataja valores absurdos.
 */
const MAX_TOTAL_EXECUTION_MINUTES = 1440 * 7;
/** Alta con candado: si la fuente no responde, no se retiene para siempre. */
const CREATE_TIMEOUT_MS = 20_000;
const APPEARED_DELAYS_MS = [1_000, 4_000];

/** El gateway envuelve el error: el de red (sin respuesta HTTP) va en `cause`. */
const hasNoResponse = (error: unknown): boolean => {
  const cause = (
    error as { cause?: { isAxiosError?: boolean; response?: unknown } }
  )?.cause;
  return cause?.isAxiosError === true && !cause.response;
};

/** Ventana máxima consultable de checkouts, para acotar el costo hacia Hostaway. */
const MAX_CHECKOUT_RANGE_DAYS = 92;

/**
 * Cuánto se reutilizan los datos de una unidad. Los listados piden una por cada
 * unidad distinta —19 llamadas a openMAINT en staging, 0,3–0,7 s en cada
 * recarga del tablero— y una unidad casi nunca cambia de código, nombre ni
 * edificio.
 */
const UNIT_CACHE_MS = 10 * 60_000;

/** Lo que los listados muestran de una unidad. */
type UnitInfo = {
  id: number;
  code: string | null;
  description: string | null;
  name: string | null;
  building: string | null;
  buildingId: number | null;
};

/** Fecha de hoy en Guayaquil (YYYY-MM-DD). `toISOString` da el día en UTC, que desde las 19:00 ya es mañana. */
export const guayaquilToday = (): string =>
  new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });

/**
 * Número de tarea: CT.<año>.<últimos 4 dígitos del reloj>. Las tarjetas de una
 * sincronización se crean en paralelo y comparten milisegundo, así que el
 * contador es monótono dentro del proceso para que dos no salgan iguales.
 */
let lastTaskSerial = 0;
const nextTaskNumber = (): string => {
  const clock = Number(Date.now().toString().slice(-4));
  lastTaskSerial =
    clock > lastTaskSerial ? clock : (lastTaskSerial + 1) % 10000;
  return `CT.${new Date().getFullYear()}.${String(lastTaskSerial).padStart(4, '0')}`;
};

export type ManualCleaningInput = {
  description: string;
  plannedStartTime: string;
  plannedEndTime: string;
  unitId?: number;
  employeeId?: number;
  cleaningChecklistId?: number;
  observations?: string;
};

/** Cuerpo del alta de una limpieza a mano (`Source: Manual`), común a la app y a la API. */
export const buildManualCleaningBody = (
  input: ManualCleaningInput,
): Record<string, unknown> => {
  const body: Record<string, unknown> = {
    TaskNumber: nextTaskNumber(),
    phase: PHASE_LOOKUP.Assigned,
    GeneratedDate: guayaquilToday(),
    Source: SOURCE_LOOKUP.Manual,
    Description: input.description.trim(),
    PlannedStartTime: input.plannedStartTime,
    PlannedEndTime: input.plannedEndTime,
  };
  if (input.unitId) body.Unit = input.unitId;
  if (input.employeeId) body.Employee = input.employeeId;
  if (input.cleaningChecklistId)
    body.CleaningChecklist = input.cleaningChecklistId;
  if (input.observations?.trim()) body.Observations = input.observations.trim();
  return body;
};

/** Una limpieza que el coordinador todavía puede editar o cancelar: no empezó y no está en pausa. */
export const isUnstartedTask = (task: {
  _phase_description?: string;
  phase?: unknown;
  ActualStartTime?: string | null;
  TeamObservations?: string | null;
}): boolean => {
  const phase = task._phase_description ?? String(task.phase);
  return phase === 'Assigned' && !task.ActualStartTime && !isPausedTask(task);
};

@Injectable()
export class CleaningTasksService {
  private readonly logger = new Logger(CleaningTasksService.name);
  private cutoffWarned = false;
  /** Unidades ya leídas, por id (ver `UNIT_CACHE_MS`). */
  private readonly unitCache = new Map<
    number,
    { value: UnitInfo; expiresAt: number }
  >();

  constructor(
    private readonly hostawayService: HostawayService,
    private readonly openmaintService: CleaningTasksOpenmaintService,
    private readonly pushDispatch: PushDispatchService,
    private readonly configService: ConfigService,
    private readonly supervisions: CleaningSupervisionsService,
    private readonly reservationLock: CleaningReservationLockService,
    private readonly testData: TestDataVisibilityService,
  ) {}

  /**
   * Lectura de checkouts desde Hostaway, en un día o en un rango.
   *
   * Acepta `date` (un solo día, comportamiento histórico) o el par
   * `dateFrom`/`dateTo`. Si no llega nada, consulta hoy.
   * El campo `date` de la respuesta se conserva para no romper a los
   * clientes que ya lo leen.
   */
  async getCheckouts(query: GetCheckoutsQueryDto = {}, viewerSession?: string) {
    const [base, canSee] = await Promise.all([
      this.loadCheckouts(query),
      this.testData.canSeeTestData(viewerSession),
    ]);
    if (canSee || (await this.testData.getSets()).units.size === 0) return base;

    const units = await this.openmaintService.listUnitsWithListing();
    const hidden = await this.hiddenListingIds(units.data ?? []);
    const checkouts = base.checkouts.filter(
      (c) => !hidden.has(String(c.listingId)),
    );
    return { ...base, checkouts, count: checkouts.length };
  }

  /**
   * Listings que solo pertenecen a unidades de prueba. Si un listing es
   * ambiguo (también lo tiene una unidad real), no se oculta.
   */
  private async hiddenListingIds(
    units: { _id: number; HostawayListingID?: string | null }[],
  ): Promise<Set<string>> {
    const state = new Map<string, { hidden: number; total: number }>();
    for (const u of units) {
      if (!u.HostawayListingID) continue;
      const entry = state.get(u.HostawayListingID) ?? { hidden: 0, total: 0 };
      entry.total += 1;
      if (await this.testData.isHiddenUnit(u._id)) entry.hidden += 1;
      state.set(u.HostawayListingID, entry);
    }
    return new Set(
      [...state].filter(([, e]) => e.hidden === e.total).map(([id]) => id),
    );
  }

  private async loadCheckouts(query: GetCheckoutsQueryDto = {}) {
    const today = new Date().toISOString().split('T')[0];

    const dateFrom = query.dateFrom ?? query.date ?? today;
    const dateTo = query.dateTo ?? query.date ?? dateFrom;

    if (dateTo < dateFrom) {
      throw new BadRequestException(
        `El rango es inválido: dateTo (${dateTo}) es anterior a dateFrom (${dateFrom})`,
      );
    }

    const spanDays = this.countDaysInclusive(dateFrom, dateTo);
    if (spanDays > MAX_CHECKOUT_RANGE_DAYS) {
      throw new BadRequestException(
        `El rango solicitado (${spanDays} días) supera el máximo de ${MAX_CHECKOUT_RANGE_DAYS} días`,
      );
    }

    const response = await this.hostawayService.getCheckouts(dateFrom, dateTo);

    const checkouts = response.result
      .map((r) => ({
        reservationId: r.reservationId,
        guestName: r.guestName,
        listingName: r.listingName,
        listingId: r.listingId,
        checkoutDate: r.checkoutDate,
        checkoutTime: r.checkoutTime,
      }))
      .sort(
        (a, b) =>
          a.checkoutDate.localeCompare(b.checkoutDate) ||
          a.listingName.localeCompare(b.listingName),
      );

    return {
      date: dateFrom,
      dateFrom,
      dateTo,
      checkouts,
      count: checkouts.length,
    };
  }

  /** Días que abarca [from, to] inclusive, calculado en UTC. */
  private countDaysInclusive(from: string, to: string): number {
    const start = Date.parse(`${from}T00:00:00Z`);
    const end = Date.parse(`${to}T00:00:00Z`);

    if (isNaN(start) || isNaN(end)) {
      throw new BadRequestException(
        'Las fechas deben tener formato YYYY-MM-DD',
      );
    }

    return Math.floor((end - start) / 86_400_000) + 1;
  }

  async getCleaningTasks(date?: string, sessionToken?: string) {
    const targetDate = date ?? new Date().toISOString().split('T')[0];
    const response = await this.openmaintService.getCleaningTasks(targetDate);
    const visible = await this.testData.filterCards(
      response.data ?? [],
      await this.testData.canSeeTestData(sessionToken),
      (task) => ({ employeeId: task.Employee, unitId: task.Unit }),
    );
    return {
      tasks: visible.map((task) => ({
        id: task._id,
        taskNumber: task.TaskNumber,
        phase: task._phase_description ?? task.phase,
        unit: task._Unit_description ?? String(task.Unit ?? ''),
        employee: task._Employee_description ?? String(task.Employee ?? ''),
        plannedStartTime: task.PlannedStartTime ?? null,
        plannedEndTime: task.PlannedEndTime ?? null,
        actualStartTime: task.ActualStartTime ?? null,
        actualEndTime: task.ActualEndTime ?? null,
        executionTime: task.ExecutionTime ?? null,
        delayTime: task.DelayTime ?? null,
        taskObservations: task.Observations ?? null,
        supervisionObserv: task.SupervisionObserv ?? null,
        teamObservations: stripDraftObservations(task.TeamObservations),
        isPaused: isPausedTask(task),
        sessionStartedAt: resolveSessionStartedAt(task, this.logUtcCutoff()),
        sessionBaseMinutes: resolveSessionBaseMinutes(task),
        hostawayReservationId: task.HostawayReservation ?? null,
        hostawayListingId: task.HostawayListingID ?? null,
        checkoutDate: task.CheckoutDate ?? null,
        source: task._Source_description ?? task.Source ?? null,
        generatedDate: task.GeneratedDate,
      })),
    };
  }

  /** `ignoreTaskIds`: limpiezas que no cuentan como existentes (las que canceló la sincronización). */
  async createCleaningTask(
    dto: CreateCleaningTaskDto,
    ignoreTaskIds: number[] = [],
  ) {
    const reservationId = dto.hostawayReservationId;
    const alreadyExists = {
      created: false as const,
      message: `Ya existe una tarea para la reserva ${reservationId}`,
    };
    const exists = async () =>
      ignoreTaskIds.length === 0
        ? this.openmaintService.taskExistsByReservationId(reservationId)
        : (
            await this.openmaintService.findTasksByReservation(reservationId)
          ).some((task) => !ignoreTaskIds.includes(task._id));

    if (await exists()) return alreadyExists;
    // Se vuelve a mirar con el candado tomado: otro proceso pudo crearla entre medias.
    return this.reservationLock.run(reservationId, async () =>
      (await exists()) ? alreadyExists : this.insertCleaningTask(dto, exists),
    );
  }

  private async insertCleaningTask(
    dto: CreateCleaningTaskDto,
    exists: () => Promise<boolean>,
  ) {
    const body: Record<string, unknown> = {
      TaskNumber: nextTaskNumber(),
      phase: PHASE_LOOKUP.Assigned,
      GeneratedDate: guayaquilToday(),
      // Solo la fecha: la hora del checkout no se guarda, el horario lo pone el coordinador.
      CheckoutDate: dto.checkoutDate,
      HostawayReservation: dto.hostawayReservationId,
      // Con el listing, openMAINT vincula la unidad si hay exactamente una.
      HostawayListingID: dto.listingId,
      Source: SOURCE_LOOKUP.Hostaway,
      Description: `Limpieza - ${dto.listingName}`,
    };
    if (dto.plannedStartTime) body.PlannedStartTime = dto.plannedStartTime;
    if (dto.plannedEndTime) body.PlannedEndTime = dto.plannedEndTime;
    try {
      const response = await this.openmaintService.createCleaningTask(body, {
        timeout: CREATE_TIMEOUT_MS,
      });
      return {
        created: true as const,
        taskId: response.data?._id ?? null,
        taskNumber: response.data?.TaskNumber ?? null,
        reservationId: dto.hostawayReservationId,
      };
    } catch (error) {
      // Sin respuesta pudo crearse igual: se mira antes de soltar el candado.
      if (hasNoResponse(error) && (await this.appeared(exists))) {
        return {
          created: true as const,
          taskId: null,
          taskNumber: null,
          reservationId: dto.hostawayReservationId,
        };
      }
      throw new InternalServerErrorException(
        `Error al crear tarea para reserva ${dto.hostawayReservationId}`,
      );
    }
  }

  private async appeared(exists: () => Promise<boolean>): Promise<boolean> {
    for (const delayMs of APPEARED_DELAYS_MS) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (await exists().catch(() => false)) return true;
    }
    return false;
  }

  async generateTasksFromCheckouts(checkouts: CreateCleaningTaskDto[]) {
    const results: PromiseSettledResult<
      Awaited<ReturnType<CleaningTasksService['createCleaningTask']>>
    >[] = [];
    // De a 10: el candado, que solo toman las que faltan, tiene su propio tope.
    for (let i = 0; i < checkouts.length; i += 10) {
      results.push(
        ...(await Promise.allSettled(
          checkouts.slice(i, i + 10).map((c) => this.createCleaningTask(c)),
        )),
      );
    }
    const errors = results.flatMap((r, i) =>
      r.status === 'rejected'
        ? [
            {
              reservationId: checkouts[i].hostawayReservationId,
              listingName: checkouts[i].listingName,
              message:
                r.reason instanceof Error
                  ? r.reason.message
                  : 'No se pudo crear la limpieza',
            },
          ]
        : [],
    );
    return {
      created: results.filter(
        (r) => r.status === 'fulfilled' && r.value.created,
      ).length,
      skipped: results.filter(
        (r) => r.status === 'fulfilled' && !r.value.created,
      ).length,
      failed: errors.length,
      total: checkouts.length,
      errors,
    };
  }

  // ─── Sincronización desde Hostaway ────────────────────────────────────────

  async syncFromHostaway(dateFrom: string, dateTo: string) {
    const response = await this.hostawayService.getCheckouts(dateFrom, dateTo);
    const checkouts: CreateCleaningTaskDto[] = response.result
      .filter((r) => !!r.reservationId)
      .map((r) => ({
        hostawayReservationId: r.reservationId,
        listingName: r.listingName,
        listingId: r.listingId,
        checkoutDate: r.checkoutDate,
        checkoutTime: this.normalizeCheckoutTime(r.checkoutTime),
        guestName: r.guestName,
      }));
    return {
      dateFrom,
      dateTo,
      ...(await this.generateTasksFromCheckouts(checkouts)),
    };
  }

  /**
   * Hostaway devuelve checkOutTime como entero (11 = 11:00) mientras que el
   * mock y el DTO lo expresan como texto 'HH:MM'. Unificamos a texto.
   */
  private normalizeCheckoutTime(value: string | number): string {
    if (typeof value === 'number') {
      return `${String(value).padStart(2, '0')}:00`;
    }
    return value.includes(':') ? value : `${value.padStart(2, '0')}:00`;
  }

  // ─── Todas las tareas (supervisor) ────────────────────────────────────────

  async getAllTasks(
    sessionToken: string,
    options: {
      limit?: number;
      offset?: number;
      phase?: string;
      date?: string;
      endedFrom?: string;
      endedTo?: string;
      employeeId?: number;
      sort?: 'newest';
    } = {},
  ) {
    const { limit = 50, offset = 0 } = options;
    const hideTestData = !(await this.testData.canSeeTestData(sessionToken));
    const [response, supervisions] = await Promise.all([
      this.openmaintService.getAllTasks({ ...options, hideTestData }),
      // Nunca rechaza: sin supervisiones el listado sale igual, sin el resumen.
      this.supervisions.summariesByTask(),
    ]);
    const tasks = await this.toListItems(
      response.data ?? [],
      sessionToken,
      supervisions,
    );
    return {
      success: true,
      data: tasks,
      meta: { total: response.meta?.total ?? tasks.length, limit, offset },
    };
  }

  /**
   * Forma única de una limpieza en los listados de supervisión y coordinación.
   * Además de lo de siempre trae el listing de Hostaway y el checklist, que son
   * lo que necesita la coordinación para mostrar y filtrar sin pedir cada ficha.
   */
  async toListItems(
    rawTasks: CleaningTaskCard[],
    sessionToken: string,
    supervisions?: Map<number, SupervisionSummary>,
  ) {
    const uniqueUnitIds = [
      ...new Set(
        rawTasks.map((t) => t.Unit).filter((u): u is number => u != null),
      ),
    ];
    const unitResults = await Promise.all(
      uniqueUnitIds.map((id) => this.fetchUnitInfo(id, sessionToken)),
    );
    const unitMap = new Map(uniqueUnitIds.map((id, i) => [id, unitResults[i]]));
    return rawTasks.map((task) => ({
      id: task._id,
      type: task._type ?? 'CleaningTask',
      taskNumber: task.TaskNumber,
      description: task.Description ?? null,
      phase: task._phase_description ?? task.phase,
      generatedDate: task.GeneratedDate,
      plannedStartTime: task.PlannedStartTime ?? null,
      plannedEndTime: task.PlannedEndTime ?? null,
      actualStartTime: task.ActualStartTime ?? null,
      actualEndTime: task.ActualEndTime ?? null,
      executionTime: task.ExecutionTime ?? null,
      delayTime: task.DelayTime ?? null,
      taskObservations: task.Observations ?? null,
      supervisionObserv: task.SupervisionObserv ?? null,
      teamObservations: stripDraftObservations(task.TeamObservations),
      isPaused: isPausedTask(task),
      sessionStartedAt: resolveSessionStartedAt(task, this.logUtcCutoff()),
      sessionBaseMinutes: resolveSessionBaseMinutes(task),
      hostawayReservation: task.HostawayReservation ?? null,
      hostawayListingId: task.HostawayListingID ?? null,
      checkoutDate: task.CheckoutDate ?? null,
      source: task._Source_description ?? task.Source ?? null,
      unit: task.Unit != null ? (unitMap.get(task.Unit) ?? null) : null,
      employee: task.Employee
        ? { id: task.Employee, name: task._Employee_description ?? '' }
        : null,
      checklist: task.CleaningChecklist
        ? {
            id: task.CleaningChecklist,
            description: task._CleaningChecklist_description ?? null,
          }
        : null,
      // Última supervisión de la limpieza; null si no tiene.
      supervision: supervisions?.get(task._id) ?? null,
    }));
  }

  // ─── Tareas por empleado ──────────────────────────────────────────────────

  async getMyTasks(
    employeeId: number,
    sessionToken: string,
    limit = 50,
    offset = 0,
    sort?: 'newest',
  ) {
    const response = await this.openmaintService.getTasksByEmployee(
      employeeId,
      sessionToken,
      limit,
      offset,
      sort,
    );
    const rawTasks = response.data ?? [];
    const uniqueUnitIds = [
      ...new Set(
        rawTasks.map((t) => t.Unit).filter((u): u is number => u != null),
      ),
    ];
    const unitResults = await Promise.all(
      uniqueUnitIds.map((id) => this.fetchUnitInfo(id, sessionToken)),
    );
    const unitMap = new Map(uniqueUnitIds.map((id, i) => [id, unitResults[i]]));
    const tasks = rawTasks.map((task) => ({
      id: task._id,
      type: task._type ?? 'CleaningTask',
      taskNumber: task.TaskNumber,
      description: task.Description ?? null,
      phase: task._phase_description ?? task.phase,
      generatedDate: task.GeneratedDate,
      plannedStartTime: task.PlannedStartTime ?? null,
      plannedEndTime: task.PlannedEndTime ?? null,
      actualStartTime: task.ActualStartTime ?? null,
      actualEndTime: task.ActualEndTime ?? null,
      executionTime: task.ExecutionTime ?? null,
      delayTime: task.DelayTime ?? null,
      taskObservations: task.Observations ?? null,
      supervisionObserv: task.SupervisionObserv ?? null,
      teamObservations: stripDraftObservations(task.TeamObservations),
      isPaused: isPausedTask(task),
      sessionStartedAt: resolveSessionStartedAt(task, this.logUtcCutoff()),
      sessionBaseMinutes: resolveSessionBaseMinutes(task),
      hostawayReservation: task.HostawayReservation ?? null,
      checkoutDate: task.CheckoutDate ?? null,
      source: task._Source_description ?? task.Source ?? null,
      unit: task.Unit != null ? (unitMap.get(task.Unit) ?? null) : null,
      employee: task.Employee
        ? { id: task.Employee, name: task._Employee_description ?? '' }
        : null,
    }));
    return {
      success: true,
      data: tasks,
      meta: { total: response.meta?.total ?? tasks.length, limit, offset },
    };
  }

  // ─── Detalle de tarea ─────────────────────────────────────────────────────

  async getTaskDetail(
    taskId: number,
    employeeId: number,
    sessionToken: string,
  ) {
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    const task = response?.data;
    if (!task) throw new NotFoundException(`Tarea ${taskId} no encontrada`);
    this.validateOwnership(task.Employee, employeeId);
    return this.buildTaskDetail(task, sessionToken);
  }

  async getTaskDetailAsSupervisor(taskId: number, sessionToken: string) {
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    const task = response?.data;
    if (!task) throw new NotFoundException(`Tarea ${taskId} no encontrada`);
    await this.assertUnitVisible(task.Unit, sessionToken);
    const [detail, supervision] = await Promise.all([
      this.buildTaskDetail(task, sessionToken),
      this.supervisions.summaryForTask(taskId),
    ]);
    return {
      ...detail,
      data: {
        ...detail.data,
        // Supervisión y coordinación ven el estado de la supervisión; el
        // detalle completo sale de GET /cleaning-supervisions/:id.
        supervision,
      },
    };
  }

  /** 404 si la unidad es de prueba y quien consulta no lo es (vistas de supervisión). */
  private async assertUnitVisible(
    unitId: number | null | undefined,
    sessionToken: string,
  ) {
    if (
      (await this.testData.isHiddenUnit(unitId)) &&
      !(await this.testData.canSeeTestData(sessionToken))
    ) {
      throw new NotFoundException('Tarea no encontrada');
    }
  }

  /** Igual que `assertUnitVisible`, leyendo antes la unidad de la tarea. */
  async assertTaskVisible(taskId: number, sessionToken: string) {
    if ((await this.testData.getSets()).units.size === 0) return;
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    await this.assertUnitVisible(response?.data?.Unit, sessionToken);
  }

  private async buildTaskDetail(task: any, sessionToken: string) {
    const phaseDesc = task._phase_description ?? String(task.phase);
    const phaseId = PHASE_DESC_TO_ID[phaseDesc] ?? null;
    const [attResponse, checklistDetail, unitInfo] = await Promise.all([
      this.openmaintService
        .getAttachments(task._id, sessionToken)
        .catch(() => null),
      this.fetchChecklistDetail(task.CleaningChecklist),
      task.Unit != null
        ? this.fetchUnitInfo(task.Unit, sessionToken)
        : Promise.resolve(null),
    ]);
    const attachments = (attResponse?.data ?? []).map((a) =>
      this.toAttachment(task._id, a),
    );
    return {
      success: true,
      data: {
        id: task._id,
        type: task._type ?? 'CleaningTask',
        taskNumber: task.TaskNumber,
        description: task.Description ?? null,
        phase: phaseDesc,
        phaseId,
        generatedDate: task.GeneratedDate,
        plannedStartTime: task.PlannedStartTime ?? null,
        plannedEndTime: task.PlannedEndTime ?? null,
        actualStartTime: task.ActualStartTime ?? null,
        actualEndTime: task.ActualEndTime ?? null,
        executionTime: task.ExecutionTime ?? null,
        delayTime: task.DelayTime ?? null,
        taskObservations: task.Observations ?? null,
        supervisionObserv: task.SupervisionObserv ?? null,
        teamObservations: stripDraftObservations(task.TeamObservations),
        // Borrador de la observación en curso. Solo lo consume el campo de
        // escritura de la pantalla de ejecución; no se muestra como observación.
        draftObservations: extractDraftObservations(task.TeamObservations),
        isPaused: isPausedTask(task),
        sessionStartedAt: resolveSessionStartedAt(task, this.logUtcCutoff()),
        sessionBaseMinutes: resolveSessionBaseMinutes(task),
        hostawayReservation: task.HostawayReservation ?? null,
        hostawayListingId: task.HostawayListingID ?? null,
        checkoutDate: task.CheckoutDate ?? null,
        // `Notes` es de solo escritura para la API en casi todas las instancias:
        // si no llega, la ficha simplemente no muestra motivo.
        cancelReason: task.Notes ?? null,
        source: task._Source_description ?? task.Source ?? null,
        unit: unitInfo,
        employee: task.Employee
          ? { id: task.Employee, name: task._Employee_description ?? '' }
          : null,
        attachments,
        canStart: phaseDesc === 'Assigned',
        canComplete: phaseDesc === 'InExecution',
        canPause: phaseDesc === 'InExecution',
        // La revisión directa se retiró: aprobar pasa por la supervisión
        // (POST /cleaning-supervisions/:id/approve).
        canReview: false,
        canReopen: phaseDesc === 'Completed' || phaseDesc === 'Reviewed',
        canCancel: phaseDesc === 'Assigned' || phaseDesc === 'InExecution',
        checklistDetail,
      },
    };
  }

  private async fetchUnitInfo(
    unitId: number,
    sessionToken: string,
  ): Promise<UnitInfo | null> {
    const cached = this.unitCache.get(unitId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    try {
      const response = await this.openmaintService.getUnitById(
        unitId,
        sessionToken,
      );
      const unit = response?.data;
      // Una unidad que no llegó no se guarda: la próxima lectura lo reintenta.
      if (!unit) return null;
      const value: UnitInfo = {
        id: unit._id,
        code: unit.Code ?? null,
        description: unit.Description ?? null,
        name: unit.Name ?? null,
        building: unit._Building_description ?? null,
        buildingId: unit.Building ?? null,
      };
      this.unitCache.set(unitId, {
        value,
        expiresAt: Date.now() + UNIT_CACHE_MS,
      });
      return value;
    } catch {
      return null;
    }
  }

  private async fetchChecklistDetail(activityId: number | null | undefined) {
    if (!activityId) return null;
    try {
      const response =
        await this.openmaintService.getCleaningActivity(activityId);
      const act = response?.data;
      if (!act) return null;
      return {
        id: act._id,
        code: act.Code ?? null,
        description: act.Description ?? null,
        activities: await this.resolveChecklistRows(activityId, act),
      };
    } catch {
      return null;
    }
  }

  /**
   * Las filas del checklist, con el archivo CSV como fuente preferida.
   *
   * Manda el adjunto del atributo `Plantilla` porque es lo que el supervisor
   * edita en Excel; el campo de texto `Detalle` queda como respaldo, tanto para
   * las plantillas que todavía no tienen archivo como para cuando el archivo no
   * se puede leer.
   *
   * Ningún fallo del archivo corta la cadena: quedarse sin filas deja al
   * operario con un checklist vacío y sin poder finalizar la tarea, así que
   * siempre se cae al respaldo y el motivo queda en el log.
   *
   * Las dos fuentes devuelven la MISMA forma (una fila de CSV por elemento), así
   * que de acá para abajo —respuesta, frontend, parser— nada distingue el origen.
   */
  private async resolveChecklistRows(
    activityId: number,
    act: { Detalle?: string; Plantilla?: string | null },
  ): Promise<string[]> {
    const fromDetalle = () =>
      act.Detalle
        ? act.Detalle.split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        : [];

    const attachmentId = act.Plantilla?.trim();
    if (!attachmentId) return fromDetalle();

    try {
      const file = await this.openmaintService.downloadActivityTemplate(
        activityId,
        attachmentId,
      );
      const parsed = readCsvTemplate(file.data);

      if (!parsed.ok) {
        this.logger.warn(
          `Plantilla de CleaningActivity ${activityId} ("${file.fileName}"): ${parsed.reason}. Se usa Detalle.`,
        );
        return fromDetalle();
      }

      this.logger.log(
        `Plantilla de CleaningActivity ${activityId}: ${parsed.rows.length} filas leídas de "${file.fileName}" (${parsed.encoding}).`,
      );
      return parsed.rows;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Plantilla de CleaningActivity ${activityId}: no se pudo descargar el CSV (${reason}). Se usa Detalle.`,
      );
      return fromDetalle();
    }
  }

  // ─── Transiciones de fase ─────────────────────────────────────────────────

  async startTask(taskId: number, employeeId: number, sessionToken: string) {
    const task = await this.fetchAndValidateOwnership(
      taskId,
      employeeId,
      sessionToken,
    );
    const phaseDesc = task._phase_description ?? String(task.phase);
    this.validatePhaseTransition(phaseDesc, PHASE_IDS.IN_EXECUTION);
    const now = new Date().toISOString();
    const wasPaused = isPausedTask(task);

    const body: Record<string, unknown> = { phase: PHASE_IDS.IN_EXECUTION };

    // ActualStartTime y DelayTime se registran UNA SOLA VEZ: en el primer inicio real.
    // Una tarea reabierta ya trae historial, así que no se recalculan y el retraso
    // original se conserva (de lo contrario el retraso crecería en cada reapertura,
    // porque se mediría contra la fecha en que se reinició, no la del primer inicio).
    const hasRunBefore =
      !!task.ActualStartTime ||
      this.toNumber(task.ExecutionTime) > 0 ||
      this.toNumber(task.DelayTime) > 0;

    if (!hasRunBefore) {
      body.ActualStartTime = now;

      const delayMinutes = task.PlannedStartTime
        ? this.calculateDurationMinutes(task.PlannedStartTime, now)
        : 0;
      if (delayMinutes > 0) {
        body.DelayTime = this.roundMinutes(delayMinutes);
      }
    } else {
      // Segundo arranque en adelante. La nota deja el instante en que empezó ESTA
      // ejecución, que es el ancla del cronómetro (ver resolveSessionStartedAt):
      // en el primer inicio la da ActualStartTime, pero después ese campo apunta al
      // inicio histórico y ya no sirve.
      //
      // Y la marca distingue los dos casos, porque el cronómetro no arranca igual:
      // reanudar una pausa continúa el conteo, reabrir lo empieza de cero (ver
      // resolveSessionBaseMinutes). De paso, la de reanudación cierra la pausa.
      // La de reinicio anota además el tiempo que la tarea ya arrastraba, para
      // poder descontarlo si esta sesión se pausa y se reanuda.
      const note = wasPaused
        ? `${RESUME_MARKER}: ${formatLogTimestamp(now)}]`
        : `${RESTART_MARKER}: ${formatLogTimestamp(now)} | ${this.formatMinutesForNote(
            this.toNumber(task.ExecutionTime),
          )}min]`;

      // El borrador se conserva tal cual: la nota entra en la bitácora y el bloque
      // entre llaves vuelve al final. Se borra solo al completar la tarea.
      body.TeamObservations = this.withDraftObservations(
        this.appendNote(stripDraftObservations(task.TeamObservations), note),
        extractDraftObservations(task.TeamObservations),
      );
    }

    const response = await this.openmaintService.updateTaskWithSession(
      taskId,
      body,
      sessionToken,
    );
    return {
      success: true,
      data: {
        id: response?.data?._id ?? taskId,
        phase: PHASE_NAMES[PHASE_IDS.IN_EXECUTION],
        actualStartTime:
          response?.data?.ActualStartTime ?? task.ActualStartTime ?? now,
        isPaused: false,
        resumed: wasPaused,
        // Ancla del cronómetro: el instante en que arrancó esta ejecución. Queda
        // guardado en OpenMAINT, así que cualquier ventana o dispositivo calcula
        // el mismo tiempo transcurrido.
        sessionStartedAt: now,
        // Con cuántos minutos arranca el cronómetro: lo trabajado en esta sesión si
        // se reanuda una pausa (sin el histórico que la tarea arrastre de antes de
        // reabrirse), y cero si la tarea se acaba de reabrir.
        sessionBaseMinutes: wasPaused
          ? Math.max(
              0,
              this.toNumber(task.ExecutionTime) -
                resolveSessionCarryMinutes(task),
            )
          : 0,
        // Lo acumulado en OpenMAINT, que es la base del total que se registrará al
        // pausar o completar (independiente de lo que muestre el cronómetro).
        executionTime: this.toNumber(task.ExecutionTime),
      },
    };
  }

  /**
   * Pausa una tarea en ejecución: vuelve a Assigned y registra el motivo en
   * TeamObservations con la marca [Pausado], que es lo que después la identifica
   * como pausada (ver isPausedTask).
   *
   * ExecutionTime se REEMPLAZA por el total trabajado hasta la pausa, para que al
   * reanudar el cronómetro arranque justo donde quedó. ActualStartTime y DelayTime
   * no se tocan: siguen describiendo el primer inicio real y su retraso.
   */
  async pauseTask(
    taskId: number,
    employeeId: number,
    dto: PauseTaskDto,
    sessionToken: string,
  ) {
    const task = await this.fetchAndValidateOwnership(
      taskId,
      employeeId,
      sessionToken,
    );
    const phaseDesc = task._phase_description ?? String(task.phase);
    // Assigned → Assigned no es una transición válida, así que esto también ataja
    // el intento de pausar una tarea que ya está pausada.
    this.validatePhaseTransition(phaseDesc, PHASE_IDS.ASSIGNED);
    if (!task.ActualStartTime) {
      throw new BadRequestException('Task must be started before pausing');
    }

    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('Debes indicar el motivo de la pausa');
    }

    const now = new Date().toISOString();
    const prevExecution = this.toNumber(task.ExecutionTime);
    const executionTime = this.roundMinutes(
      this.resolveTotalExecutionMinutes(
        taskId,
        task,
        dto.executionMinutes,
        prevExecution,
        now,
      ),
    );

    const body: Record<string, unknown> = {
      phase: PHASE_IDS.ASSIGNED,
      ExecutionTime: executionTime,
      // La nota de pausa entra en la bitácora; el borrador de la observación en
      // curso se guarda aparte, entre llaves y al final, para poder devolvérselo
      // al empleado cuando reanude sin que llegue a mostrarse como observación.
      TeamObservations: this.withDraftObservations(
        this.appendNote(
          stripDraftObservations(task.TeamObservations),
          `${PAUSE_MARKER}: ${formatLogTimestamp(now)}]: ${this.escapeBraces(reason)}`,
        ),
        dto.draftObservations,
      ),
    };

    const response = await this.openmaintService.updateTaskWithSession(
      taskId,
      body,
      sessionToken,
    );
    return {
      success: true,
      data: {
        id: response?.data?._id ?? taskId,
        phase: PHASE_NAMES[PHASE_IDS.ASSIGNED],
        isPaused: true,
        reason,
        executionTime:
          this.toNumber(response?.data?.ExecutionTime) || executionTime,
      },
    };
  }

  async completeTask(
    taskId: number,
    employeeId: number,
    dto: CompleteTaskDto,
    sessionToken: string,
  ) {
    const task = await this.fetchAndValidateOwnership(
      taskId,
      employeeId,
      sessionToken,
    );
    const phaseDesc = task._phase_description ?? String(task.phase);
    this.validatePhaseTransition(phaseDesc, PHASE_IDS.COMPLETED);
    if (!task.ActualStartTime)
      throw new BadRequestException('Task must be started before completing');
    const now = new Date().toISOString();
    const prevExecution = this.toNumber(task.ExecutionTime);
    const executionTime = this.roundMinutes(
      this.resolveTotalExecutionMinutes(
        taskId,
        task,
        dto.executionMinutes,
        prevExecution,
        now,
      ),
    );

    const body: Record<string, unknown> = {
      phase: PHASE_IDS.COMPLETED,
      ActualEndTime: now,
      ExecutionTime: executionTime,
    };
    // Al completar, el borrador deja de existir: o se convierte en la observación
    // final que manda el empleado, o se descarta. En ningún caso sobrevive entre
    // llaves a una tarea ya terminada.
    const log = stripDraftObservations(task.TeamObservations);
    body.TeamObservations = dto.observations
      ? this.appendNote(log, this.escapeBraces(dto.observations))
      : (log ?? '');

    const response = await this.openmaintService.updateTaskWithSession(
      taskId,
      body,
      sessionToken,
    );

    // Borrador de la supervisión posterior. Si falla, la limpieza ya quedó
    // Completed y sus tiempos no se tocan: el borrador se recupera cuando
    // SupervisorLimpieza la abre desde su panel.
    try {
      await this.supervisions.createDraftAfterCompletion(
        { ...task, _id: taskId },
        response?.data?.ActualEndTime ?? now,
      );
    } catch (error) {
      this.logger.warn(
        `Limpieza ${taskId} completada, pero no se pudo crear su supervisión: ` +
          `${(error as Error)?.message}. Se recupera al abrirla desde supervisión.`,
      );
    }

    // Push a los supervisores de limpieza.
    void this.notifyCleaningCompleted(task, taskId, sessionToken);

    return {
      success: true,
      data: {
        id: response?.data?._id ?? taskId,
        phase: PHASE_NAMES[PHASE_IDS.COMPLETED],
        actualEndTime: response?.data?.ActualEndTime ?? now,
        observations: dto.observations ?? null,
        duration: Math.round(executionTime),
        executionTime:
          this.toNumber(response?.data?.ExecutionTime) || executionTime,
      },
    };
  }

  /**
   * Tiempo TOTAL trabajado en la tarea, en minutos: el valor que se escribe tal
   * cual en ExecutionTime. REEMPLAZA al acumulado anterior, no se le suma.
   *
   * La fuente es el cronómetro del front, que ya no arranca en cero: parte del
   * ExecutionTime que la tarea traía de OpenMAINT y sigue corriendo. Por eso lo
   * que llega es el total y no hay nada que sumarle. Se mide de punta a punta con
   * el mismo reloj, así que no le afecta un desfase entre el dispositivo y el
   * servidor.
   *
   * Respaldos cuando el front no manda el dato:
   * - Primera ejecución: ActualStartTime es el arranque de la única sesión y sirve.
   * - Tarea reanudada o reabierta: ActualStartTime apunta al primer inicio
   *   histórico; usarlo sumaría el tiempo que estuvo detenida, así que se conserva
   *   el acumulado tal cual.
   */
  private resolveTotalExecutionMinutes(
    taskId: number,
    task: any,
    reported: number | undefined,
    prevExecution: number,
    now: string,
  ): number {
    if (typeof reported === 'number' && isFinite(reported) && reported >= 0) {
      if (reported > MAX_TOTAL_EXECUTION_MINUTES) {
        this.logger.warn(
          `Tarea ${taskId}: el front reportó ${reported} min de ejecución total, por encima ` +
            `del máximo de ${MAX_TOTAL_EXECUTION_MINUTES} min. Se acota para no corromper el dato.`,
        );
        return Math.max(MAX_TOTAL_EXECUTION_MINUTES, prevExecution);
      }
      if (reported < prevExecution) {
        this.logger.warn(
          `Tarea ${taskId}: el front reportó ${reported} min de ejecución total, por debajo del ` +
            `acumulado en OpenMAINT (${prevExecution} min). Se conserva el acumulado: el tiempo ` +
            `total nunca decrece.`,
        );
        return prevExecution;
      }
      return reported;
    }

    const hasPreviousTime = prevExecution > 0;
    if (!hasPreviousTime && task.ActualStartTime) {
      return Math.max(
        0,
        this.calculateDurationMinutes(task.ActualStartTime, now),
      );
    }

    this.logger.warn(
      `Tarea ${taskId}: se cerró la ejecución sin executionMinutes y no es deducible (acumulado ` +
        `actual: ${prevExecution} min). Se conserva el acumulado tal cual.`,
    );
    return prevExecution;
  }

  async reviewTask(
    taskId: number,
    role: string,
    dto: ReviewTaskDto,
    sessionToken: string,
  ) {
    if (!SUPERVISOR_ROLES.includes(role))
      throw new ForbiddenException('Only supervisors can review tasks');
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    const task = response?.data;
    if (!task) throw new NotFoundException(`Tarea ${taskId} no encontrada`);
    const phaseDesc = task._phase_description ?? String(task.phase);
    if (phaseDesc !== 'Completed')
      throw new BadRequestException(
        'Task must be in Completed state to review',
      );
    const targetPhaseId = dto.approved
      ? PHASE_IDS.REVIEWED
      : PHASE_IDS.ASSIGNED;
    const body: Record<string, unknown> = { phase: targetPhaseId };

    if (!dto.approved) {
      body.ActualEndTime = null;
    }

    if (dto.reviewComments) {
      body.Notes = dto.reviewComments;
    }

    // La nota queda siempre como bitácora, con o sin comentarios.
    const prefix = dto.approved ? '[Aprobado]' : '[Reabierto]';
    const comments = dto.reviewComments?.trim();
    body.SupervisionObserv = this.appendNote(
      task.SupervisionObserv,
      comments ? `${prefix}: ${comments}` : prefix,
    );
    const updated = await this.openmaintService.updateTaskWithSession(
      taskId,
      body,
      sessionToken,
    );
    // Rechazar en la revisión también reabre la tarea (es el camino habitual:
    // "Reabrir" solo se ofrece sobre una tarea ya revisada), así que el
    // operario recibe el mismo aviso, con el comentario como motivo.
    if (!dto.approved && task.Employee) {
      void this.notifyCleaningReopened(task, taskId, comments, sessionToken);
    }
    return {
      success: true,
      data: {
        id: updated?.data?._id ?? taskId,
        phase: PHASE_NAMES[targetPhaseId],
        reviewComments: dto.reviewComments ?? null,
      },
    };
  }

  /**
   * Reabre una tarea cambiándola a Assigned.
   * El empleado debe volver a iniciarla manualmente (startTask).
   *
   * ActualStartTime y DelayTime NO se tocan: siguen describiendo el primer inicio
   * real y su retraso. Solo se limpia ActualEndTime porque la tarea vuelve a estar
   * pendiente. El tiempo de la nueva sesión se suma al ExecutionTime ya acumulado
   * cuando el empleado vuelve a completarla.
   *
   * Fases válidas: Completed, Reviewed. Solo SuperUser/SupervisorLimpieza.
   */
  async reopenTask(
    taskId: number,
    role: string,
    dto: ReopenTaskDto,
    sessionToken: string,
  ) {
    if (!SUPERVISOR_ROLES.includes(role))
      throw new ForbiddenException('Only supervisors can reopen tasks');
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    const task = response?.data;
    if (!task) throw new NotFoundException(`Tarea ${taskId} no encontrada`);
    const phaseDesc = task._phase_description ?? String(task.phase);
    if (!['Completed', 'Reviewed'].includes(phaseDesc)) {
      throw new BadRequestException(
        `Solo se pueden reabrir tareas en estado Completed o Reviewed. Estado actual: ${phaseDesc}`,
      );
    }
    const body: Record<string, unknown> = {
      phase: PHASE_IDS.ASSIGNED,
      ActualEndTime: null,
    };
    // La nota queda siempre como bitácora, con o sin motivo. Ninguna vista depende
    // ya de este texto para saber si la tarea fue reabierta: eso se deduce de los datos.
    const reason = dto.observations?.trim();
    body.SupervisionObserv = this.appendNote(
      task.SupervisionObserv,
      reason ? `[Reabierto]: ${reason}` : '[Reabierto]',
    );
    // Primero se anula la supervisión abierta (no se borra: conserva novedades
    // y fotos). Va ANTES de reabrir: si quedara abierta, la próxima
    // finalización la reutilizaría con las novedades viejas en vez de empezar
    // una en blanco. Si falla, la reapertura falla entera y se puede reintentar.
    await this.supervisions.cancelOpenForTask(taskId);
    const updated = await this.openmaintService.updateTaskWithSession(
      taskId,
      body,
      sessionToken,
    );
    // El operario se entera de que tiene que volver; no bloquea la respuesta.
    if (task.Employee) {
      void this.notifyCleaningReopened(task, taskId, reason, sessionToken);
    }
    return {
      success: true,
      data: {
        id: updated?.data?._id ?? taskId,
        phase: PHASE_NAMES[PHASE_IDS.ASSIGNED],
        observations: dto.observations ?? null,
        previousPhase: phaseDesc,
      },
    };
  }

  async cancelTask(
    taskId: number,
    role: string,
    dto: CancelTaskDto,
    sessionToken: string,
  ) {
    const coordinatorOnly = isCoordinatorOnly(role);
    if (!SUPERVISOR_ROLES.includes(role) && !coordinatorOnly)
      throw new ForbiddenException('Only supervisors can cancel tasks');
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    const task = response?.data;
    if (!task) throw new NotFoundException(`Tarea ${taskId} no encontrada`);
    const phaseDesc = task._phase_description ?? String(task.phase);
    if (coordinatorOnly) {
      // La coordinación cancela lo que no empezó (huérfanas, checkout que cambió); lo demás es de supervisión.
      if (!isUnstartedTask(task))
        throw new ForbiddenException(
          'El coordinador solo puede cancelar una limpieza que todavía no empezó',
        );
    } else if (!['Assigned', 'InExecution'].includes(phaseDesc)) {
      throw new BadRequestException(
        'Only tasks in Assigned or InExecution state can be cancelled',
      );
    }
    // `Notes` no figura entre los atributos escribibles del grupo Coordinador:
    // la política ya se validó arriba, así que la escritura va por la sesión interna.
    const updated = coordinatorOnly
      ? await this.openmaintService.updateCleaningTask(taskId, {
          phase: PHASE_IDS.CANCELLED,
          Notes: dto.reason,
        })
      : await this.openmaintService.updateTaskWithSession(
          taskId,
          { phase: PHASE_IDS.CANCELLED, Notes: dto.reason },
          sessionToken,
        );
    return {
      success: true,
      data: {
        id: updated?.data?._id ?? taskId,
        phase: PHASE_NAMES[PHASE_IDS.CANCELLED],
        cancelReason: dto.reason,
      },
    };
  }

  // ─── Attachments ──────────────────────────────────────────────────────────

  async getAttachments(
    taskId: number,
    employeeId: number,
    sessionToken: string,
    category?: string,
  ) {
    await this.fetchAndValidateOwnership(taskId, employeeId, sessionToken);
    return this.buildAttachmentsList(taskId, sessionToken, category);
  }

  async getAttachmentsAsSupervisor(
    taskId: number,
    sessionToken: string,
    category?: string,
  ) {
    await this.assertTaskVisible(taskId, sessionToken);
    return this.buildAttachmentsList(taskId, sessionToken, category);
  }

  private async buildAttachmentsList(
    taskId: number,
    sessionToken: string,
    category?: string,
  ) {
    const response = await this.openmaintService
      .getAttachments(taskId, sessionToken)
      .catch(() => ({ data: [] }));
    let attachments = (response.data ?? []).map((a) =>
      this.toAttachment(taskId, a),
    );
    if (category && category !== 'all') {
      attachments = attachments.filter((a) => a.category === category);
    }
    return {
      success: true,
      data: attachments,
      meta: { total: attachments.length },
    };
  }

  async uploadAttachment(
    taskId: number,
    employeeId: number,
    file: UploadedFile,
    dto: UploadAttachmentDto,
    sessionToken: string,
  ) {
    const task = await this.fetchAndValidateOwnership(
      taskId,
      employeeId,
      sessionToken,
    );
    const phaseDesc = task._phase_description ?? String(task.phase);
    if (!ALLOWED_UPLOAD_PHASES.includes(phaseDesc))
      throw new BadRequestException(
        'Photos can only be uploaded when task is InExecution or Completed',
      );
    assertValidPhoto(file);
    // La evidencia de supervisión no gasta el cupo del operario.
    const existing = await this.openmaintService.getAttachments(
      taskId,
      sessionToken,
    );
    const ownCount = (existing.data ?? []).filter(
      (a) => resolveAttachmentOrigin(a) === 'execution',
    ).length;
    if (ownCount >= MAX_ATTACHMENTS)
      throw new BadRequestException(
        `Maximum ${MAX_ATTACHMENTS} photos allowed per task`,
      );
    const categoryCode = dto.category ?? 'Photo';
    const uniqueName = buildUniqueFileName(file);
    // dto.description no se reenvía a propósito: la descripción es la que marca
    // la evidencia de supervisión, y el operario no debe poder escribirla.
    const response = await this.openmaintService.uploadAttachment(
      taskId,
      file.buffer,
      uniqueName,
      file.mimetype,
      categoryCode,
      sessionToken,
    );
    const att = response?.data;
    return {
      success: true,
      data: {
        id: att?._id ?? null,
        fileName: att?.fileName ?? uniqueName,
        category: categoryCode,
        uploadDate: att?.created ?? new Date().toISOString(),
      },
    };
  }

  /**
   * Borra una foto de la tarea. Mismas fases que la subida: mientras la tarea
   * está en ejecución o recién completada, la evidencia sigue siendo del empleado.
   * La evidencia de supervisión no es suya: tras una reapertura la ve, pero no
   * puede borrarla.
   */
  async deleteAttachment(
    taskId: number,
    employeeId: number,
    attachmentId: string,
    sessionToken: string,
  ) {
    const task = await this.fetchAndValidateOwnership(
      taskId,
      employeeId,
      sessionToken,
    );
    const phaseDesc = task._phase_description ?? String(task.phase);
    if (!ALLOWED_UPLOAD_PHASES.includes(phaseDesc)) {
      throw new BadRequestException(
        'Photos can only be deleted when task is InExecution or Completed',
      );
    }

    const target = await this.findAttachment(
      taskId,
      attachmentId,
      sessionToken,
    );
    if (target && resolveAttachmentOrigin(target) === 'supervision')
      throw new ForbiddenException(
        'La evidencia de supervisión solo la puede borrar un supervisor',
      );

    await this.openmaintService.deleteAttachment(
      taskId,
      attachmentId,
      sessionToken,
    );
    return { success: true, data: { id: attachmentId, deleted: true } };
  }

  /**
   * Sube una foto de evidencia de supervisión: las novedades que el supervisor
   * encuentra al revisar. El operario la ve si la tarea se reabre.
   * El rol lo valida el controller; aquí solo la fase, el archivo y el tope.
   */
  async uploadSupervisionEvidence(
    taskId: number,
    file: UploadedFile,
    sessionToken: string,
  ) {
    await this.fetchTaskInSupervisionPhase(taskId, sessionToken);
    assertValidPhoto(file);

    const existing = await this.openmaintService.getAttachments(
      taskId,
      sessionToken,
    );
    const evidenceCount = (existing.data ?? []).filter(
      (a) => resolveAttachmentOrigin(a) === 'supervision',
    ).length;
    if (evidenceCount >= MAX_SUPERVISION_EVIDENCE)
      throw new BadRequestException(
        `Máximo ${MAX_SUPERVISION_EVIDENCE} fotos de evidencia de supervisión por tarea`,
      );

    const uniqueName = buildUniqueFileName(
      file,
      SUPERVISION_EVIDENCE_FILE_PREFIX,
    );
    const response = await this.openmaintService.uploadAttachment(
      taskId,
      file.buffer,
      uniqueName,
      file.mimetype,
      'Photo',
      sessionToken,
      SUPERVISION_EVIDENCE_TAG,
    );
    const att = response?.data;
    return {
      success: true,
      data: {
        id: att?._id ?? null,
        fileName: att?.fileName ?? uniqueName,
        category: 'Photo',
        origin: 'supervision',
        uploadDate: att?.created ?? new Date().toISOString(),
      },
    };
  }

  /** Borra una foto de evidencia de supervisión; las del operario no. */
  async deleteSupervisionEvidence(
    taskId: number,
    attachmentId: string,
    sessionToken: string,
  ) {
    await this.fetchTaskInSupervisionPhase(taskId, sessionToken);

    const target = await this.findAttachment(
      taskId,
      attachmentId,
      sessionToken,
    );
    if (!target)
      throw new NotFoundException(`Adjunto ${attachmentId} no encontrado`);
    if (resolveAttachmentOrigin(target) !== 'supervision')
      throw new ForbiddenException(
        'Solo se puede borrar evidencia de supervisión',
      );

    await this.openmaintService.deleteAttachment(
      taskId,
      attachmentId,
      sessionToken,
    );
    return { success: true, data: { id: attachmentId, deleted: true } };
  }

  async streamAttachment(
    taskId: number,
    attachmentId: string,
    sessionToken: string,
    res: any,
  ): Promise<void> {
    const { data, contentType, fileName } =
      await this.openmaintService.downloadAttachment(
        taskId,
        attachmentId,
        sessionToken,
      );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(data);
  }

  // ─── Helpers privados ─────────────────────────────────────────────────────

  private async fetchAndValidateOwnership(
    taskId: number,
    employeeId: number,
    sessionToken: string,
  ) {
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    const task = response?.data;
    if (!task) throw new NotFoundException(`Tarea ${taskId} no encontrada`);
    this.validateOwnership(task.Employee, employeeId);
    return task;
  }

  private async fetchTaskInSupervisionPhase(
    taskId: number,
    sessionToken: string,
  ) {
    const response = await this.openmaintService.getTaskById(
      taskId,
      sessionToken,
    );
    const task = response?.data;
    if (!task) throw new NotFoundException(`Tarea ${taskId} no encontrada`);
    const phaseDesc = task._phase_description ?? String(task.phase);
    if (!SUPERVISION_EVIDENCE_PHASES.includes(phaseDesc))
      throw new BadRequestException(
        `La evidencia de supervisión solo se puede modificar con la tarea Completed o Reviewed. Estado actual: ${phaseDesc}`,
      );
    return task;
  }

  private async findAttachment(
    taskId: number,
    attachmentId: string,
    sessionToken: string,
  ) {
    const response = await this.openmaintService.getAttachments(
      taskId,
      sessionToken,
    );
    return (response.data ?? []).find((a) => a._id === attachmentId) ?? null;
  }

  /**
   * Forma única de un adjunto hacia el front, para el detalle y para el listado.
   * downloadUrl es imprescindible: sin él la vista de ejecución no tiene de
   * dónde pintar las fotos ya subidas, que era justo lo que fallaba al reanudar
   * o reabrir una tarea.
   */
  private toAttachment(taskId: number, a: AttachmentCard) {
    return {
      id: a._id,
      // Los adjuntos de clase traen `name`; `fileName` es de los de proceso.
      fileName: a.name ?? a.fileName,
      category: a._category_description ?? a.category,
      description: a.description ?? null,
      origin: resolveAttachmentOrigin(a),
      uploadDate: a.created ?? a.modified ?? null,
      downloadUrl: `/cleaning-tasks/${taskId}/attachments/${a._id}/download`,
    };
  }

  private validateOwnership(
    taskEmployee: number | undefined,
    employeeId: number,
  ): void {
    if (taskEmployee !== employeeId)
      throw new ForbiddenException('This task is not assigned to you');
  }

  private validatePhaseTransition(
    currentPhaseDesc: string,
    targetPhaseId: PhaseId,
  ): void {
    const currentPhaseId = PHASE_DESC_TO_ID[currentPhaseDesc];
    if (!currentPhaseId)
      throw new BadRequestException(
        `Unknown current phase: ${currentPhaseDesc}`,
      );
    const allowed = PHASE_TRANSITIONS[currentPhaseId] ?? [];
    if (!allowed.includes(targetPhaseId)) {
      throw new BadRequestException(
        `Invalid phase transition from ${currentPhaseDesc} to ${PHASE_NAMES[targetPhaseId]}`,
      );
    }
  }

  /**
   * Minutos entre dos fechas, con decimales: el redondeo se aplica una sola vez,
   * al escribir en OpenMAINT, para no perder precisión al acumular ejecuciones.
   */
  private calculateDurationMinutes(startIso: string, endIso: string): number {
    return (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000;
  }

  /**
   * OpenMAINT puede devolver los campos Double como número o como string.
   * Normaliza a número; cualquier valor no parseable se trata como 0.
   */
  private toNumber(value: unknown): number {
    if (typeof value === 'number') return isNaN(value) ? 0 : value;
    if (value == null || value === '') return 0;
    const parsed = parseFloat(String(value));
    return isNaN(parsed) ? 0 : parsed;
  }

  /**
   * Recorta la precisión de los minutos antes de guardarlos en OpenMAINT:
   * 2 decimales (~0.6 s) bastan y evitan valores como 7.000000000000001.
   */
  private roundMinutes(minutes: number): number {
    return Math.round(minutes * 100) / 100;
  }

  /** Corte de las marcas viejas escritas en UTC; ver `CLEANING_LOG_TZ_CUTOFF`. */
  private logUtcCutoff(): Date | null {
    const raw = this.configService.get<string>('CLEANING_LOG_TZ_CUTOFF');
    const cutoff = parseUtcCutoff(raw);
    if (raw && !cutoff && !this.cutoffWarned) {
      this.cutoffWarned = true;
      this.logger.warn(
        'CLEANING_LOG_TZ_CUTOFF no es una fecha ISO válida: se ignora',
      );
    }
    return cutoff;
  }

  /**
   * Minutos para la marca de reinicio, sin ceros de relleno: 25, 25.5, 25.53.
   * Se conserva el decimal porque de este número sale el cero del cronómetro al
   * reanudar, y redondear a minutos enteros lo desplazaría.
   */
  private formatMinutesForNote(minutes: number): string {
    return String(Number(this.roundMinutes(Math.max(0, minutes)).toFixed(2)));
  }

  /**
   * Las llaves delimitan el borrador, así que un texto del empleado que las
   * contenga se leería después como tal y desaparecería de la vista. Se cambian
   * por paréntesis antes de guardarlo.
   */
  private escapeBraces(text: string): string {
    return text.replace(/\{/g, '(').replace(/\}/g, ')');
  }

  /**
   * Deja la bitácora con el borrador pegado al final, o sin él si no hay.
   *
   * El bloque del borrador se reserva su espacio primero y entero: si se recortara
   * el total por la izquierda podría perder su llave de apertura, y entonces ni se
   * podría recuperar el texto ni dejaría de verse. Lo que cede sitio es la
   * bitácora, empezando por lo más viejo.
   */
  private withDraftObservations(
    log: string | null | undefined,
    draft: string | null | undefined,
  ): string {
    const cleanLog = stripDraftObservations(log) ?? '';
    const cleanDraft = draft?.trim() ? this.escapeBraces(draft.trim()) : null;

    if (!cleanDraft) {
      return cleanLog.length > MAX_TEAM_OBSERVATIONS
        ? cleanLog.substring(cleanLog.length - MAX_TEAM_OBSERVATIONS)
        : cleanLog;
    }

    // Del borrador se conserva el principio: es lo que el empleado escribió primero.
    const block = `{${cleanDraft.substring(0, MAX_TEAM_OBSERVATIONS - 2)}}`;
    const logBudget = MAX_TEAM_OBSERVATIONS - block.length - 2; // los dos saltos
    if (logBudget <= 0 || !cleanLog) return block;

    const trimmedLog =
      cleanLog.length > logBudget
        ? cleanLog.substring(cleanLog.length - logBudget)
        : cleanLog;

    return `${trimmedLog}\n\n${block}`;
  }

  private appendNote(
    existingText: string | null | undefined,
    newText: string,
  ): string {
    const text = (existingText ?? '').trim();
    const matches = [...text.matchAll(/^Nota (\d+)/gm)];
    let nextNumber = 1;
    if (matches.length > 0) {
      const lastMatch = matches[matches.length - 1];
      nextNumber = parseInt(lastMatch[1], 10) + 1;
    }

    const noteBlock = `Nota ${nextNumber}\n${newText}`;
    if (!text) {
      return noteBlock.substring(0, 500);
    }

    const combined = `${text}\n\n${noteBlock}`;
    return combined.length > 500
      ? combined.substring(combined.length - 500)
      : combined;
  }

  // ─── Actualización directa ────────────────────────────────────────────────

  /**
   * Escribe en OpenMAINT solo los campos que llegan en el dto.
   *
   * Asignar un empleado NO toca `PlannedStartTime`. Antes se sobrescribía con
   * la hora actual, lo que tenía dos efectos malos: borraba el horario previsto
   * que vive en OpenMAINT, y pisaba incluso un `plannedStartTime` enviado
   * explícitamente en la misma petición. Como consecuencia, el retraso que
   * calcula `startTask` se medía contra el momento de la asignación en vez de
   * contra el horario planificado, y siempre salía cercano a cero.
   *
   * Para fijar una hora planificada hay que mandarla en `plannedStartTime`.
   */
  /**
   * Edita una limpieza. Supervisión puede tocar todo; el coordinador solo
   * puede editar lo que todavía no empezó, y nunca la fase ni los tiempos de
   * ejecución (eso lo escribe la app del empleado).
   *
   * Un valor `null` en empleado, unidad, checklist u observaciones lo borra.
   * Sin empleado, una limpieza sin empezar vuelve a Pendientes.
   */
  async updateCleaningTask(
    taskId: number,
    dto: UpdateCleaningTaskDto,
    role?: string,
  ) {
    let current: CleaningTaskCard | undefined;

    if (isCoordinatorOnly(role)) {
      const restricted = [
        dto.phase,
        dto.actualStartTime,
        dto.actualEndTime,
        dto.executionTime,
      ].some((v) => v !== undefined);
      if (restricted) {
        throw new ForbiddenException(
          'El coordinador no puede cambiar la fase ni los tiempos de ejecución',
        );
      }
      current = (await this.openmaintService.getTaskByIdWithSession(taskId))
        ?.data;
      if (!current)
        throw new NotFoundException(`Tarea ${taskId} no encontrada`);
      if (!isUnstartedTask(current)) {
        throw new ForbiddenException(
          'Solo se puede editar una limpieza que todavía no empezó',
        );
      }
    }

    const start = dto.plannedStartTime ?? current?.PlannedStartTime;
    const end = dto.plannedEndTime ?? current?.PlannedEndTime;
    if (
      (dto.plannedStartTime || dto.plannedEndTime) &&
      start &&
      end &&
      Date.parse(end) <= Date.parse(start)
    ) {
      throw new BadRequestException(
        'El fin planificado debe ser posterior al inicio',
      );
    }

    const body: Record<string, unknown> = {};
    if (dto.phase) body.phase = dto.phase;
    if (dto.employeeId !== undefined) body.Employee = dto.employeeId;
    if (dto.plannedStartTime) body.PlannedStartTime = dto.plannedStartTime;
    if (dto.plannedEndTime) body.PlannedEndTime = dto.plannedEndTime;
    if (dto.actualStartTime) body.ActualStartTime = dto.actualStartTime;
    if (dto.actualEndTime) body.ActualEndTime = dto.actualEndTime;
    if (dto.executionTime != null) body.ExecutionTime = dto.executionTime;
    if (dto.observations !== undefined)
      body.Observations = dto.observations?.trim() || null;
    if (dto.description !== undefined) {
      const description = dto.description.trim();
      if (!description)
        throw new BadRequestException('La descripción no puede quedar vacía');
      body.Description = description;
    }
    if (dto.checkoutDate) body.CheckoutDate = dto.checkoutDate;
    if (dto.unitId !== undefined) body.Unit = dto.unitId;
    if (dto.cleaningChecklistId !== undefined)
      body.CleaningChecklist = dto.cleaningChecklistId;

    if (Object.keys(body).length === 0) {
      throw new BadRequestException('No hay nada que actualizar');
    }

    const response = await this.openmaintService.updateCleaningTask(
      taskId,
      body,
    );

    // Avisa solo si de verdad cambió el empleado (volver a guardar al mismo no molesta a nadie).
    const employeeChanged =
      dto.employeeId !== undefined &&
      (current === undefined || current.Employee !== dto.employeeId);
    if (employeeChanged && dto.employeeId) {
      void this.notifyCleaningAssigned(taskId, dto.employeeId);
    }

    return {
      updated: true,
      taskId: response.data?._id ?? taskId,
      notified: employeeChanged ? (dto.employeeId ?? null) : null,
    };
  }

  // ─── Coordinación ─────────────────────────────────────────────────────────

  /** Alta de una limpieza a mano (`Source: Manual`). Sin empleado queda en Pendientes. */
  async createManualCleaningTask(dto: CreateManualCleaningTaskDto) {
    if (Date.parse(dto.plannedEndTime) <= Date.parse(dto.plannedStartTime)) {
      throw new BadRequestException(
        'El fin planificado debe ser posterior al inicio',
      );
    }

    const body = buildManualCleaningBody(dto);

    const response = await this.openmaintService.createCleaningTask(body);
    const taskId = response.data?._id ?? null;

    if (taskId && dto.employeeId) {
      void this.notifyCleaningAssigned(taskId, dto.employeeId);
    }

    return {
      created: true,
      taskId,
      taskNumber: response.data?.TaskNumber ?? body.TaskNumber,
      notified: dto.employeeId ?? null,
    };
  }

  /**
   * Empleados de limpieza que se pueden asignar (internos y externos), solo
   * los del equipo de `OPENMAINT_CLEANING_TEAM_ID` (Auxiliar operativo).
   * Sin la variable se listan todos, como antes, y queda un aviso en el log.
   */
  async listCleaningEmployees(sessionToken?: string) {
    const response = await this.openmaintService.listEmployees(
      this.cleaningTeamId(),
    );
    const visible = await this.testData.filterCards(
      response.data ?? [],
      await this.testData.canSeeTestData(sessionToken),
      (e) => ({ employeeId: e._id, teamId: e.Team }),
    );
    const data = visible.map((e) => ({
      id: e._id,
      name: e.Description ?? String(e._id),
      team:
        e.Team != null
          ? { id: e.Team, name: e._Team_description ?? String(e.Team) }
          : null,
    }));
    return { success: true, data, meta: { total: data.length } };
  }

  /** `_id` del equipo de operarios de limpieza; cambia entre staging y producción. */
  private cleaningTeamId(): number | undefined {
    const value = Number(
      this.configService.get<string>('OPENMAINT_CLEANING_TEAM_ID'),
    );

    if (!Number.isInteger(value) || value <= 0) {
      this.logger.warn(
        'Falta OPENMAINT_CLEANING_TEAM_ID: se listan todos los empleados, no solo Auxiliar operativo',
      );
      return undefined;
    }

    return value;
  }

  /**
   * Vista previa de sincronización: cada checkout de Hostaway del rango con el
   * estado de su limpieza.
   *
   * - por-crear: la reserva todavía no tiene limpieza.
   * - creada: ya existe y la fecha coincide.
   * - cambio: la reserva cambió de fecha en Hostaway; la limpieza dice otra.
   * - huerfana: la limpieza es del rango pero su reserva ya no aparece en
   *   Hostaway (ni cerca de las fechas): se canceló.
   *
   * `unitMatch` anticipa si openMAINT va a poder vincular la unidad.
   */
  async previewCheckouts(
    query: GetCheckoutsQueryDto = {},
    viewerSession?: string,
  ) {
    const canSee = await this.testData.canSeeTestData(viewerSession);
    const base = await this.loadCheckouts(query);
    const { dateFrom, dateTo } = base;

    const [tasksResponse, unitsResponse] = await Promise.all([
      this.openmaintService.getHostawayTasks(),
      this.openmaintService.listUnitsWithListing(),
    ]);
    const tasks = tasksResponse.data ?? [];
    const taskByReservation = new Map<string, CleaningTaskCard>();
    for (const t of tasks) {
      if (
        t.HostawayReservation &&
        !taskByReservation.has(t.HostawayReservation)
      )
        taskByReservation.set(t.HostawayReservation, t);
    }

    const unitsByListing = new Map<string, number>();
    for (const u of unitsResponse.data ?? []) {
      if (u.HostawayListingID)
        unitsByListing.set(
          u.HostawayListingID,
          (unitsByListing.get(u.HostawayListingID) ?? 0) + 1,
        );
    }
    const unitMatch = (listingId: string) => {
      const n = unitsByListing.get(listingId) ?? 0;
      return n === 1 ? 'ok' : n === 0 ? 'none' : 'ambiguous';
    };

    const inRange = new Set(base.checkouts.map((c) => c.reservationId));

    // Limpiezas del rango cuya reserva no vino en la consulta: o se movió de
    // fecha o desapareció. Se pregunta a Hostaway por cada una (son pocas).
    const stray = tasks.filter(
      (t) =>
        t.HostawayReservation &&
        !inRange.has(t.HostawayReservation) &&
        t.CheckoutDate &&
        t.CheckoutDate >= dateFrom &&
        t.CheckoutDate <= dateTo &&
        (t._phase_description ?? String(t.phase)) !== 'Cancelled',
    );
    const moved = new Map<
      string,
      { checkoutDate: string; listingName: string; listingId: string }
    >();
    // Antes se volvía a pedir a Hostaway una ventana de ±45 días, que era otra
    // pasada larga; ahora solo las reservas que faltan, de a 5.
    for (let i = 0; i < stray.length; i += 5) {
      const found = await Promise.all(
        stray
          .slice(i, i + 5)
          .map((t) =>
            this.hostawayService.getReservationCheckout(
              t.HostawayReservation as string,
            ),
          ),
      );
      for (const r of found) {
        if (r) {
          moved.set(r.reservationId, {
            checkoutDate: r.checkoutDate,
            listingName: r.listingName,
            listingId: r.listingId,
          });
        }
      }
    }

    const sessionToken = '';
    const items = await this.toListItems(tasks, sessionToken);
    const itemById = new Map(items.map((i) => [i.id, i]));

    type Row = {
      reservationId: string;
      listingId: string;
      listingName: string;
      /** Fecha de checkout que dice la limpieza, si ya existe. */
      checkoutDate: string;
      /** Fecha de checkout que dice Hostaway hoy; null si la reserva ya no está. */
      hostawayCheckoutDate: string | null;
      checkoutTime: string | null;
      status: 'por-crear' | 'creada' | 'cambio' | 'huerfana';
      unitMatch: 'ok' | 'none' | 'ambiguous';
      task: (typeof items)[number] | null;
    };
    const rows: Row[] = [];

    for (const c of base.checkouts) {
      const task = taskByReservation.get(c.reservationId);
      const item = task ? (itemById.get(task._id) ?? null) : null;
      const same = !task || task.CheckoutDate === c.checkoutDate;
      rows.push({
        reservationId: c.reservationId,
        listingId: String(c.listingId),
        listingName: c.listingName,
        checkoutDate: task?.CheckoutDate ?? c.checkoutDate,
        hostawayCheckoutDate: c.checkoutDate,
        checkoutTime: this.normalizeCheckoutTime(c.checkoutTime),
        status: !task ? 'por-crear' : same ? 'creada' : 'cambio',
        unitMatch: unitMatch(String(c.listingId)),
        task: item,
      });
    }

    for (const t of stray) {
      const reservationId = t.HostawayReservation as string;
      const now = moved.get(reservationId);
      const item = itemById.get(t._id) ?? null;
      rows.push({
        reservationId,
        listingId: now?.listingId ?? t.HostawayListingID ?? '',
        listingName:
          now?.listingName ?? (t.Description ?? '').replace(/^Limpieza - /, ''),
        checkoutDate: t.CheckoutDate as string,
        hostawayCheckoutDate: now?.checkoutDate ?? null,
        checkoutTime: null,
        status: now ? 'cambio' : 'huerfana',
        unitMatch: unitMatch(now?.listingId ?? t.HostawayListingID ?? ''),
        task: item,
      });
    }

    // Los listings que solo son de unidades de prueba no salen a usuarios reales.
    const hiddenListings = canSee
      ? new Set<string>()
      : await this.hiddenListingIds(unitsResponse.data ?? []);
    const shown = rows.filter((r) => !hiddenListings.has(r.listingId));

    shown.sort(
      (a, b) =>
        (a.hostawayCheckoutDate ?? a.checkoutDate).localeCompare(
          b.hostawayCheckoutDate ?? b.checkoutDate,
        ) || a.listingName.localeCompare(b.listingName),
    );

    return { dateFrom, dateTo, count: shown.length, rows: shown };
  }

  // ─── Checklists (CleaningActivity) ────────────────────────────────────────

  /**
   * Contenido de un checklist con su origen. Manda el archivo si se puede
   * leer; si no, `Detalle`. Igual que `resolveChecklistRows`, pero dice de
   * dónde salió y con qué codificación, que es lo que muestra la lista.
   */
  private async resolveChecklistContent(
    activityId: number,
    act: CleaningActivityCard,
  ): Promise<{
    rows: string[];
    source: 'archivo' | 'detalle';
    encoding: string | null;
    fileError: string | null;
  }> {
    const fromDetalle = (fileError: string | null = null) => ({
      rows: act.Detalle
        ? act.Detalle.split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        : [],
      source: 'detalle' as const,
      encoding: null,
      fileError,
    });

    const attachmentId = act.Plantilla?.trim();
    if (!attachmentId) return fromDetalle();

    try {
      const file = await this.openmaintService.downloadActivityTemplate(
        activityId,
        attachmentId,
      );
      const parsed = readCsvTemplate(file.data);
      if (!parsed.ok) return fromDetalle(parsed.reason);
      return {
        rows: parsed.rows,
        source: 'archivo',
        encoding: parsed.encoding,
        fileError: null,
      };
    } catch (error) {
      return fromDetalle(
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async toChecklist(act: CleaningActivityCard) {
    const content = await this.resolveChecklistContent(act._id, act);
    return {
      id: act._id,
      code: act.Code ?? null,
      // La plantilla de supervisión no se asigna a limpiezas: la coordinación
      // la excluye de los selectores y la edita con su formato de 4 columnas.
      kind:
        act.Code?.trim() === SUPERVISION_TEMPLATE_CODE
          ? ('supervision' as const)
          : ('execution' as const),
      description: act.Description ?? null,
      detalle: act.Detalle ?? '',
      plantilla: act._plantillaRota
        ? {
            fileName: null,
            size: null,
            encoding: null,
            readable: false,
            error:
              'el archivo ya no existe en openMAINT; sube uno nuevo o quítalo',
          }
        : act.Plantilla
          ? {
              fileName: act._Plantilla_FileName ?? null,
              size: act._Plantilla_Size ?? null,
              encoding: content.encoding,
              readable: content.source === 'archivo',
              error: content.fileError,
            }
          : null,
      activities: content.rows,
      source: content.source,
    };
  }

  async listChecklists() {
    const response = await this.openmaintService.listCleaningActivities();
    const cards = response.data ?? [];
    const data: Awaited<ReturnType<CleaningTasksService['toChecklist']>>[] = [];
    // De a pocos: cada plantilla con archivo es una descarga a openMAINT.
    for (let i = 0; i < cards.length; i += 5) {
      data.push(
        ...(await Promise.all(
          cards.slice(i, i + 5).map((c) => this.toChecklist(c)),
        )),
      );
    }
    return { success: true, data, meta: { total: data.length } };
  }

  async getChecklist(id: number) {
    const response = await this.openmaintService.getCleaningActivity(id);
    if (!response?.data)
      throw new NotFoundException(`Checklist ${id} no encontrado`);
    return { success: true, data: await this.toChecklist(response.data) };
  }

  /** Bytes de la plantilla, para descargarla desde la ficha. */
  async getChecklistTemplateFile(id: number) {
    const response = await this.openmaintService.getCleaningActivity(id);
    const attachmentId = response?.data?.Plantilla?.trim();
    if (!attachmentId)
      throw new NotFoundException(
        'Este checklist no tiene archivo de plantilla',
      );
    return this.openmaintService.downloadActivityTemplate(id, attachmentId);
  }

  /**
   * Crea (id = null) o edita un checklist. El archivo CSV se valida con el
   * mismo lector que usa la app del empleado: lo que aquí se acepta es lo que
   * el equipo va a poder leer.
   */
  async saveChecklist(
    id: number | null,
    dto: SaveCleaningActivityDto,
    file?: { buffer: Buffer; originalname: string; mimetype: string },
  ) {
    const current =
      id === null ? null : await this.openmaintService.getCleaningActivity(id);
    if (id !== null && !current?.data)
      throw new NotFoundException(`Checklist ${id} no encontrado`);

    // El Code de la plantilla de supervisión es como la encuentra el backend:
    // no se puede cambiar ni quitar desde la PWA.
    const isSupervisionTemplate =
      current?.data?.Code?.trim() === SUPERVISION_TEMPLATE_CODE ||
      (id === null && dto.code?.trim() === SUPERVISION_TEMPLATE_CODE);
    if (
      current?.data?.Code?.trim() === SUPERVISION_TEMPLATE_CODE &&
      dto.code !== undefined &&
      dto.code.trim() !== SUPERVISION_TEMPLATE_CODE
    ) {
      throw new BadRequestException(
        `El checklist de supervisión debe conservar el código ${SUPERVISION_TEMPLATE_CODE}`,
      );
    }
    if (isSupervisionTemplate && dto.removeTemplate && !file) {
      throw new BadRequestException(
        'El checklist de supervisión necesita su archivo CSV: reemplázalo en vez de quitarlo',
      );
    }

    if (file) {
      const parsed = readCsvTemplate(file.buffer);
      if (!parsed.ok) throw new BadRequestException(parsed.reason);
      if (isSupervisionTemplate) {
        // Cuatro columnas y el mismo número de puntos: las novedades guardan
        // el número de fila, así que no se pueden quitar ni agregar filas.
        const supervision = validateSupervisionTemplate(parsed.rows);
        if (!supervision.ok) throw new BadRequestException(supervision.reason);
      }
    }

    const detalle = dto.detalle?.trim() ?? '';
    if (!file && !detalle && !dto.removeTemplate && id === null) {
      throw new BadRequestException(
        'Agrega actividades en el Detalle o sube el archivo de la plantilla',
      );
    }

    const body: Record<string, unknown> = {
      Description: dto.description.trim(),
      Detalle: dto.detalle ?? '',
    };
    if (dto.code !== undefined) body.Code = dto.code.trim() || null;

    let activityId = id;
    let previousAttachment: string | null = null;

    if (id === null) {
      const created = await this.openmaintService.createCleaningActivity(body);
      activityId = created.data?._id ?? null;
      if (activityId === null)
        throw new InternalServerErrorException(
          'OpenMAINT no devolvió el id del checklist',
        );
    } else if (current?.data) {
      previousAttachment = current.data.Plantilla?.trim() || null;
      // Poner `Plantilla: null` quita el archivo anterior; es la única forma de
      // reemplazarlo sin chocar por el nombre del archivo.
      // Una referencia a un archivo que ya no existe también se limpia: es lo
      // que deja la tarjeta ilegible para openMAINT.
      if (
        current.data._plantillaRota ||
        (previousAttachment && (file || dto.removeTemplate))
      )
        body.Plantilla = null;
      await this.openmaintService.updateCleaningActivity(id, body);
    }

    if (activityId !== null && file) {
      await this.openmaintService.removeStaleActivityAttachments(
        activityId,
        file.originalname,
      );
      const attachmentId = await this.openmaintService.uploadActivityTemplate(
        activityId,
        file,
      );
      await this.openmaintService.updateCleaningActivity(activityId, {
        Plantilla: attachmentId,
      });
    }

    if (activityId !== null && isSupervisionTemplate) {
      this.supervisions.invalidateTemplate(activityId);
    }

    return { saved: true, created: id === null, id: activityId };
  }

  /** Best-effort: nunca propaga. */
  private async notifyCleaningCompleted(
    task: {
      Unit?: number | null;
      _Unit_description?: string | null;
      _Employee_description?: string | null;
    },
    taskId: number,
    sessionToken: string,
  ) {
    try {
      const unit = task.Unit
        ? await this.fetchUnitInfo(task.Unit, sessionToken)
        : null;

      await this.pushDispatch.notifyCleaningCompleted({
        id: taskId,
        employeeName: task._Employee_description,
        unitName: task._Unit_description ?? unit?.description,
        buildingName: unit?.building,
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo notificar el fin de la limpieza ${taskId}: ` +
          `${(error as Error)?.message}`,
      );
    }
  }

  /**
   * Avisa al operario que su limpieza fue reabierta. Sin unidad, la ubicación sale
   * de la descripción ("Limpieza - R315" → "R315") en vez de "ubicación no
   * especificada". Best-effort: nunca propaga.
   */
  private async notifyCleaningReopened(
    task: {
      Employee?: number | null;
      Unit?: number | null;
      _Unit_description?: string | null;
      Description?: string | null;
    },
    taskId: number,
    reason: string | undefined,
    sessionToken: string,
  ) {
    if (!task.Employee) return;
    try {
      const unit = task.Unit
        ? await this.fetchUnitInfo(task.Unit, sessionToken)
        : null;

      await this.pushDispatch.notifyCleaningReopened({
        id: taskId,
        cleaningEmployeeId: task.Employee,
        unitName:
          task._Unit_description ??
          unit?.description ??
          task.Description?.replace(/^Limpieza - /, '') ??
          null,
        buildingName: unit?.building,
        reason: reason || null,
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo notificar la reapertura de la limpieza ${taskId}: ` +
          `${(error as Error)?.message}`,
      );
    }
  }

  /** Relee la tarea para armar la ubicación. Best-effort: nunca propaga. */
  private async notifyCleaningAssigned(taskId: number, employeeId: number) {
    try {
      const task = (await this.openmaintService.getTaskByIdWithSession(taskId))
        ?.data;
      const unit = task?.Unit ? await this.fetchUnitInfo(task.Unit, '') : null;

      await this.pushDispatch.notifyCleaningAssigned({
        id: taskId,
        cleaningEmployeeId: employeeId,
        unitName: task?._Unit_description ?? unit?.description,
        buildingName: unit?.building,
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo notificar la asignación de la limpieza ${taskId}: ` +
          `${(error as Error)?.message}`,
      );
    }
  }
}
