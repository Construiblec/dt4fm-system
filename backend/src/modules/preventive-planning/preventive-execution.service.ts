import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ReadLimiter } from '../../common/integrations/read-limiter';
import { upstreamStatus } from '../../common/integrations/upstream.util';
import { describeError } from '../../common/logging/describe-error.util';
import { OpenmaintService } from '../../integrations/openmaint/openmaint.service';
import { TestDataVisibilityService } from '../../integrations/openmaint/test-data-visibility.service';
import type { ChecklistRawItem } from '../preventive-maintenance/preventive-maintenance.openmaint.service';
import { PreventiveMaintenanceOpenmaintService } from '../preventive-maintenance/preventive-maintenance.openmaint.service';
import {
  MODIFY_ACTION_KEEP_MANUAL,
  PM_ACTIONS,
  PM_STATUS_IDS,
} from '../preventive-maintenance/constants/preventive-maint.constants';
import {
  preventiveEquipmentName,
  preventiveTarget,
  type PreventiveTargetType,
} from '../preventive-maintenance/utils/preventive-target.util';
import { PushDispatchService } from '../push-notifications/push-dispatch.service';
import type {
  CreateExecutionDto,
  CreateOneOffDto,
} from './dto/planning-writes.dto';
import {
  type ExecutionStatus,
  PreventiveExecution,
} from './entities/preventive-execution.entity';
import {
  type ExecutionItemStatus,
  LIVE_ITEM_STATUSES,
  PreventiveExecutionItem,
} from './entities/preventive-execution-item.entity';
import {
  type PlanCard,
  PreventivePlanningOpenmaintService,
} from './preventive-planning.openmaint.service';
import { PreventivePlanningService } from './preventive-planning.service';
import {
  daysBetween,
  type LocalDate,
  toLocalDate,
} from './utils/local-date.util';
import { periodContaining } from './utils/plan-periods.util';
import { listedIn } from './utils/target-status.util';
import { isUniqueViolation } from './utils/unique-violation.util';

/** Preventivos que se crean a la vez dentro de una ejecución. */
const EXECUTION_CONCURRENCY = 3;
/** Esperas antes de repetir cuando openMAINT tiene el preventivo bloqueado. */
const LOCK_RETRY_DELAYS_MS = [500, 1500];

const TARGET_ATTR: Record<
  PreventiveTargetType,
  'Asset' | 'Unit' | 'CommonArea'
> = { asset: 'Asset', unit: 'Unit', common_area: 'CommonArea' };

const ITEM_STATUSES: ExecutionItemStatus[] = [
  'pending',
  'creating',
  'assigned',
  'duplicate',
  'failed',
  'interrupted',
  'canceled',
];

/** Fin del día en Ecuador, que no cambia de hora: es la fecha límite del tramo. */
const endOfLocalDay = (date: LocalDate) => `${date}T23:59:00-05:00`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isLockError = (error: unknown) =>
  JSON.stringify(
    (error as { response?: { data?: unknown } } | null)?.response?.data ?? '',
  ).includes('lock was not aquired');

/** «this lock was not aquired»: dos reintentos con espera creciente. */
export const withLockRetry = async <T>(call: () => Promise<T>): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= LOCK_RETRY_DELAYS_MS.length || !isLockError(error)) {
        throw error;
      }
      await wait(LOCK_RETRY_DELAYS_MS[attempt]);
    }
  }
};

/** Lo que ve el supervisor: sin detalles internos de openMAINT. */
const itemError = (error: unknown): string => {
  const status = upstreamStatus(error);
  if (status) return `openMAINT respondió ${status}`;
  return error instanceof Error ? error.message : 'Error desconocido';
};

type RunState = {
  checklistChecked: boolean;
  stop: string | null;
  /** Lo asignado en esta pasada, para un solo aviso al responsable. */
  assigned: { pmId: number; name: string | null }[];
};

/** «Crear preventivos»: un preventivo por activo o espacio, en segundo plano. */
@Injectable()
export class PreventiveExecutionService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PreventiveExecutionService.name);

  constructor(
    private readonly planning: PreventivePlanningService,
    private readonly gateway: PreventivePlanningOpenmaintService,
    private readonly preventives: PreventiveMaintenanceOpenmaintService,
    private readonly openmaint: OpenmaintService,
    @InjectRepository(PreventiveExecution)
    private readonly executions: Repository<PreventiveExecution>,
    @InjectRepository(PreventiveExecutionItem)
    private readonly items: Repository<PreventiveExecutionItem>,
    private readonly push: PushDispatchService,
    private readonly testData: TestDataVisibilityService,
  ) {}

  /**
   * Lo que quedó a medias al apagarse el servidor se puede reintentar.
   * shortcut: supone una sola instancia del backend; con varias, una que
   * arranca interrumpiría lo que crea otra.
   */
  async onApplicationBootstrap() {
    const now = new Date();
    // Un fallo aquí (p. ej., migraciones sin aplicar) no debe impedir que arranque la API.
    try {
      await this.items.update(
        { status: In(['pending', 'creating']) },
        {
          status: 'interrupted',
          error: 'El servidor se reinició',
          updatedAt: now,
        },
      );
      await this.executions.update(
        { status: 'running' },
        { status: 'partial', finishedAt: now },
      );
    } catch (error) {
      this.logger.error(
        `No se pudieron cerrar las ejecuciones que quedaron a medias — ${describeError(error)}`,
      );
    }
  }

  /** Valida, guarda la ejecución y devuelve; los preventivos se crean después. */
  async start(
    sessionId: string,
    planId: number,
    dto: CreateExecutionDto,
    username: string,
  ) {
    const ctx = await this.planning.loadPlan(sessionId, planId);
    if (ctx.plan.ModifyAction !== MODIFY_ACTION_KEEP_MANUAL) {
      throw new ConflictException(
        'El plan no está en mantenimiento manual: sus órdenes las crea openMAINT',
      );
    }

    const plannedStart = dto.plannedStart
      ? new Date(dto.plannedStart)
      : new Date();
    const period = periodContaining(
      ctx.periods,
      toLocalDate(plannedStart) as LocalDate,
    );
    if (!period) {
      throw new BadRequestException(
        'El inicio previsto no cae en ningún tramo del plan',
      );
    }
    if (period.end < ctx.today) {
      throw new BadRequestException(
        'Ese tramo ya terminó: lo vencido se atiende en el tramo actual',
      );
    }

    const type = ctx.targetType;
    if (dto.targets.some((target) => target.type !== type)) {
      throw new BadRequestException('Los elementos no son del tipo del plan');
    }
    const ids = [...new Set(dto.targets.map((target) => target.id))];
    const listed = await this.call(
      () => this.planning.loadTargets(sessionId, ctx),
      'No se pudieron consultar los activos o espacios del plan',
    );
    const inPeriod = new Set(
      listed
        .filter((target) => listedIn(target, period))
        .map((t) => t.card._id),
    );
    const outside = ids.filter((id) => !inPeriod.has(id));
    if (outside.length > 0) {
      throw new BadRequestException(
        `No están en la lista del plan para ese tramo: ${outside.join(', ')}`,
      );
    }

    await this.checkAssignee(sessionId, dto.assigneeId);

    const taken = await this.takenTargets(
      sessionId,
      planId,
      type,
      period.end,
      ids,
    );
    const configId = String(planId);

    let execution: PreventiveExecution;
    try {
      execution = await this.executions.manager.transaction(async (manager) => {
        const saved = await manager.getRepository(PreventiveExecution).save({
          configId,
          periodEnd: period.end,
          assigneeId: String(dto.assigneeId),
          plannedStart,
          notes: dto.notes || null,
          createdBy: username,
          status: 'running' as ExecutionStatus,
        });
        await manager.getRepository(PreventiveExecutionItem).insert(
          ids.map((id) => ({
            executionId: saved.id,
            configId,
            targetType: type,
            targetId: String(id),
            periodEnd: period.end,
            status: (taken.has(id)
              ? 'duplicate'
              : 'pending') as ExecutionItemStatus,
          })),
        );
        return saved;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'Otra ejecución está creando preventivos para esos elementos',
        );
      }
      throw error;
    }

    this.launch(sessionId, execution.id);
    return this.getExecution(sessionId, Number(execution.id));
  }

  /**
   * Preventivo puntual: un plan oculto de un solo tramo, del inicio previsto a
   * la fecha límite, y su ejecución. Si la ejecución no arranca, se deshace.
   */
  async createOneOff(
    sessionId: string,
    dto: CreateOneOffDto,
    username: string,
  ) {
    const start = toLocalDate(new Date(dto.plannedStart)) as LocalDate;
    const due = dto.dueDate;
    if (due < (toLocalDate(new Date()) as LocalDate)) {
      throw new BadRequestException('La fecha límite ya pasó');
    }
    if (start > due) {
      throw new BadRequestException(
        'El inicio previsto es posterior a la fecha límite',
      );
    }
    await this.checkAssignee(sessionId, dto.assigneeId);

    const { data: plan } = await this.planning.createPlan(
      sessionId,
      {
        name: dto.reason,
        siteId: dto.siteId,
        groupId: dto.groupId,
        checklistId: dto.checklistId,
        frequency: { every: daysBetween(start, due) + 1, unit: 'days' },
        firstDueDate: due,
        endDate: due,
        targets: dto.targets,
      },
      username,
    );
    try {
      const { data: execution } = await this.start(
        sessionId,
        plan.id,
        {
          targets: dto.targets,
          assigneeId: dto.assigneeId,
          plannedStart: dto.plannedStart,
          notes: dto.notes,
        },
        username,
      );
      return {
        success: true,
        data: { planId: plan.id, executionId: execution.id },
      };
    } catch (error) {
      await this.planning.discardOneOff(sessionId, plan.id);
      throw error;
    }
  }

  /** openMAINT solo filtra el equipo en su propia pantalla: aquí se comprueba. */
  private async checkAssignee(sessionId: string, assigneeId: number) {
    const employees = await this.call(
      () => this.openmaint.getEmployees(sessionId),
      'No se pudieron consultar los empleados',
    );
    const team = await this.testData.filterByArea(
      employees.data ?? [],
      'maintenance',
      await this.testData.canSeeTestData(sessionId),
      (e) => ({ id: e._id, teamId: e.Team, teamCode: e._Team_code }),
    );
    if (!team.some((employee) => employee._id === assigneeId)) {
      throw new BadRequestException(
        'El responsable no es del equipo de mantenimiento',
      );
    }
  }

  /** Ejecuciones de un plan en un tramo; por defecto, el actual. */
  async listExecutions(
    sessionId: string,
    planId: number,
    periodIndex?: number,
  ) {
    const ctx = await this.planning.loadPlan(sessionId, planId);
    const period =
      periodIndex === undefined
        ? periodContaining(ctx.periods, ctx.today)
        : ctx.periods[periodIndex];
    if (!period) {
      throw new NotFoundException('El tramo no existe');
    }

    const executions = await this.executions.find({
      where: { configId: String(planId), periodEnd: period.end },
      order: { createdAt: 'DESC' },
    });
    const items = executions.length
      ? await this.items.find({
          where: { executionId: In(executions.map((row) => row.id)) },
        })
      : [];

    return {
      success: true,
      data: executions.map((execution) => ({
        ...this.toExecution(execution),
        summary: this.summary(
          items.filter((item) => item.executionId === execution.id),
        ),
      })),
      meta: { total: executions.length },
    };
  }

  /** Avance de una ejecución, elemento por elemento. */
  async getExecution(sessionId: string, id: number) {
    const execution = await this.findExecution(id);
    const ctx = await this.planning.loadPlan(
      sessionId,
      Number(execution.configId),
    );
    const [items, targets] = await Promise.all([
      this.items.find({
        where: { executionId: execution.id },
        order: { id: 'ASC' },
      }),
      this.call(
        () => this.planning.loadTargets(sessionId, ctx),
        'No se pudieron consultar los activos o espacios del plan',
      ),
    ]);
    const names = new Map(
      targets.map(({ card }) => [
        String(card._id),
        card.Description?.trim() || card.Code || String(card._id),
      ]),
    );

    return {
      success: true,
      data: {
        ...this.toExecution(execution),
        plan: { id: ctx.plan._id, targetType: ctx.targetType },
        summary: this.summary(items),
        items: items.map((item) => ({
          id: Number(item.id),
          type: item.targetType,
          targetId: Number(item.targetId),
          name: names.get(item.targetId) ?? item.targetId,
          preventive: item.pmId
            ? { id: Number(item.pmId), number: item.pmNumber }
            : null,
          status: item.status,
          error: item.error,
        })),
      },
    };
  }

  /** Reintenta lo fallido o interrumpido; si ya se creó su preventivo, lo retoma. */
  async retry(sessionId: string, id: number) {
    const execution = await this.findExecution(id);
    await this.planning.loadPlan(sessionId, Number(execution.configId));
    if (execution.status === 'running') {
      throw new ConflictException('La ejecución sigue en curso');
    }

    const retryable = await this.items.find({
      where: {
        executionId: execution.id,
        status: In(['failed', 'interrupted']),
      },
    });
    if (retryable.length === 0) {
      throw new ConflictException('No hay elementos que reintentar');
    }

    // Una creación que agotó el tiempo pudo llegar a openMAINT: se adopta.
    const created = await this.createdInPeriod(
      sessionId,
      Number(execution.configId),
      execution.periodEnd,
    );
    for (const item of retryable) {
      const pmId =
        item.pmId ?? created.get(`${item.targetType}:${item.targetId}`) ?? null;
      try {
        await this.items.update(
          { id: item.id },
          { status: 'pending', pmId, error: null, updatedAt: new Date() },
        );
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // Otra ejecución lo creó mientras tanto.
        await this.items.update(
          { id: item.id },
          { status: 'duplicate', updatedAt: new Date() },
        );
      }
    }

    await this.executions.update(
      { id: execution.id },
      { status: 'running', error: null, finishedAt: null },
    );
    this.launch(sessionId, execution.id);
    return this.getExecution(sessionId, id);
  }

  /** Cancela el preventivo de un elemento mientras el técnico no haya empezado. */
  async cancelItem(
    sessionId: string,
    executionId: number,
    itemId: number,
    reason: string,
  ) {
    const execution = await this.findExecution(executionId);
    await this.planning.loadPlan(sessionId, Number(execution.configId));
    const item = await this.items.findOneBy({
      id: String(itemId),
      executionId: execution.id,
    });
    if (!item) {
      throw new NotFoundException('Elemento no encontrado');
    }
    // Uno fallido también puede tener su preventivo creado en openMAINT.
    if (!item.pmId || item.status === 'canceled') {
      throw new ConflictException('Ese elemento no tiene un preventivo activo');
    }

    const pmId = Number(item.pmId);
    const card = await this.call(
      async () =>
        (await this.preventives.findWithTasklist(sessionId, pmId)).data,
      'No se pudo consultar el preventivo',
    );
    const action =
      card?.ProcessStatus === PM_STATUS_IDS.PLANNING
        ? PM_ACTIONS.CANCEL
        : card?.ProcessStatus === PM_STATUS_IDS.ACCEPTANCE
          ? PM_ACTIONS.CANCEL_FROM_ACCEPTANCE
          : null;
    const activityId = card?._tasklist?.[0]?._id;
    if (action === null || !activityId) {
      throw new ConflictException(
        'El técnico ya empezó este preventivo: no se puede cancelar',
      );
    }

    await this.call(
      () =>
        withLockRetry(() =>
          this.preventives.advance(sessionId, pmId, {
            activityId,
            action,
            notes: reason,
          }),
        ),
      'No se pudo cancelar el preventivo',
    );
    const after = await this.call(
      async () => (await this.preventives.findById(sessionId, pmId)).data,
      'No se pudo comprobar la cancelación',
    );
    if (after?.ProcessStatus !== PM_STATUS_IDS.CANCELED) {
      throw new BadGatewayException('openMAINT no canceló el preventivo');
    }

    await this.items.update(
      { id: item.id },
      { status: 'canceled', error: reason, updatedAt: new Date() },
    );
    return this.getExecution(sessionId, executionId);
  }

  private launch(sessionId: string, executionId: string) {
    void this.run(sessionId, executionId).catch((error) =>
      this.logger.error(
        `Ejecución ${executionId} cortada — ${describeError(error)}`,
      ),
    );
  }

  private async run(sessionId: string, executionId: string) {
    const execution = await this.findExecution(Number(executionId));
    const pending = await this.items.find({
      where: { executionId, status: 'pending' },
      order: { id: 'ASC' },
    });
    const state: RunState = {
      checklistChecked: false,
      stop: null,
      assigned: [],
    };
    // openMAINT no copia del plan su edificio, equipo, grupo ni título: van al crear.
    const plan = pending.length
      ? await this.gateway.findPlan(sessionId, Number(execution.configId))
      : null;
    const limiter = new ReadLimiter(EXECUTION_CONCURRENCY);

    try {
      await Promise.all(
        pending.map((item) =>
          limiter.run(() =>
            state.stop
              ? Promise.resolve()
              : this.processItem(sessionId, execution, plan, item, state),
          ),
        ),
      );
    } finally {
      limiter.close();
    }

    if (state.stop) {
      await this.items.update(
        { executionId, status: 'pending' },
        { status: 'failed', error: state.stop, updatedAt: new Date() },
      );
    }
    this.notifyAssigned(execution, plan, state.assigned);
    const items = await this.items.find({ where: { executionId } });
    const incomplete = items.some((item) =>
      ['failed', 'interrupted'].includes(item.status),
    );
    await this.executions.update(
      { id: executionId },
      {
        status: state.stop ? 'stopped' : incomplete ? 'partial' : 'done',
        error: state.stop,
        finishedAt: new Date(),
      },
    );
  }

  /** Un aviso por pasada, no uno por preventivo. Fire-and-forget: nunca cambia el resultado. */
  private notifyAssigned(
    execution: PreventiveExecution,
    plan: PlanCard | null,
    assigned: RunState['assigned'],
  ): void {
    const [first] = assigned;
    if (!first) return;
    const assigneeId = Number(execution.assigneeId);
    const buildingName = plan?._Site_description;
    void (assigned.length === 1
      ? this.push.notifyPreventiveAssigned({
          id: first.pmId,
          assigneeId,
          assetName: first.name,
          buildingName,
        })
      : this.push.notifyPreventivesAssigned({
          id: first.pmId,
          assigneeId,
          count: assigned.length,
          planName: plan?.Name?.trim() || plan?.Code,
          buildingName,
        }));
  }

  /** Crear (si hace falta), comprobar el activo, asignar y, la primera vez, revisar el checklist. */
  private async processItem(
    sessionId: string,
    execution: PreventiveExecution,
    plan: PlanCard | null,
    item: PreventiveExecutionItem,
    state: RunState,
  ) {
    const attr = TARGET_ATTR[item.targetType];
    const targetId = Number(item.targetId);
    const fail = (error: string) =>
      this.items.update(
        { id: item.id },
        { status: 'failed', error, updatedAt: new Date() },
      );
    await this.items.update(
      { id: item.id },
      { status: 'creating', error: null, updatedAt: new Date() },
    );

    try {
      let pmId = item.pmId ? Number(item.pmId) : null;
      if (pmId === null) {
        pmId = await withLockRetry(() =>
          this.gateway.createPreventive(sessionId, {
            PrevMaintConfig: Number(execution.configId),
            Site: plan?.Site ?? null,
            Team: plan?.Team ?? null,
            CISubset: plan?.CISubset ?? null,
            ShortDescr: plan?.Name?.trim() || plan?.Code || null,
            [attr]: targetId,
            // Sin inicio previsto, el número sale sin año.
            ExpExecStartDate: execution.plannedStart.toISOString(),
            DueExecEndDate: endOfLocalDay(execution.periodEnd),
          }),
        );
        await this.items.update(
          { id: item.id },
          { pmId: String(pmId), updatedAt: new Date() },
        );
      }

      const id = pmId;
      const card = (
        await withLockRetry(() =>
          this.preventives.findWithTasklist(sessionId, id),
        )
      ).data;
      if (!card || card[attr] !== targetId) {
        await fail('openMAINT no guardó el activo o espacio en el preventivo');
        return;
      }

      if (card.ProcessStatus === PM_STATUS_IDS.PLANNING) {
        const activityId = card._tasklist?.[0]?._id;
        if (!activityId) {
          await fail('El preventivo no tiene su tarea de planificación');
          return;
        }
        await withLockRetry(() =>
          this.preventives.advance(sessionId, id, {
            activityId,
            action: PM_ACTIONS.ASSIGN,
            notes: execution.notes ?? undefined,
            fields: { Assignee: Number(execution.assigneeId) },
          }),
        );
        const after = (
          await withLockRetry(() => this.preventives.findById(sessionId, id))
        ).data;
        if (after?.ProcessStatus === PM_STATUS_IDS.PLANNING) {
          await fail('openMAINT no asignó el responsable');
          return;
        }
      }

      if (!state.checklistChecked) {
        state.checklistChecked = true;
        if (
          await this.hasForeignRows(sessionId, id, item.targetType, targetId)
        ) {
          state.stop =
            'La lista de operación trae otros activos: openMAINT no tiene los cambios de la planificación';
          await fail(state.stop);
          return;
        }
      }

      await this.items.update(
        { id: item.id },
        {
          status: 'assigned',
          pmNumber: card.Number ?? null,
          updatedAt: new Date(),
        },
      );
      state.assigned.push({ pmId: id, name: preventiveEquipmentName(card) });
    } catch (error) {
      this.logger.warn(
        `Elemento ${item.id} de la ejecución ${execution.id} — ${describeError(error)}`,
      );
      await fail(itemError(error));
    }
  }

  /** Filas del checklist de otro activo: openMAINT copió el grupo entero. */
  private async hasForeignRows(
    sessionId: string,
    pmId: number,
    type: PreventiveTargetType,
    targetId: number,
  ): Promise<boolean> {
    const response = await withLockRetry(() =>
      this.preventives.findChecklistCard(sessionId, pmId),
    );
    const raw = response.data?.[0]?.Data;
    const rows = raw ? (JSON.parse(raw) as ChecklistRawItem[]) : [];
    return rows.some(
      (row) => row.CI != null && (type !== 'asset' || row.CI !== targetId),
    );
  }

  /** Activos o espacios que ya tienen un preventivo vivo en el tramo, aquí o en openMAINT. */
  private async takenTargets(
    sessionId: string,
    planId: number,
    type: PreventiveTargetType,
    periodEnd: LocalDate,
    ids: number[],
  ): Promise<Set<number>> {
    const created = await this.createdInPeriod(sessionId, planId, periodEnd);
    const taken = new Set(
      [...created.keys()]
        .filter((key) => key.startsWith(`${type}:`))
        .map((key) => Number(key.split(':')[1])),
    );
    const live = await this.items.find({
      where: {
        configId: String(planId),
        periodEnd,
        targetType: type,
        targetId: In(ids.map(String)),
        status: In(LIVE_ITEM_STATUSES),
      },
    });
    live.forEach((item) => taken.add(Number(item.targetId)));
    return taken;
  }

  /** Preventivos no cancelados del plan cuyo fin cae el último día del tramo, por `tipo:id`. */
  private async createdInPeriod(
    sessionId: string,
    planId: number,
    periodEnd: LocalDate,
  ): Promise<Map<string, string>> {
    const cards = await this.call(
      () => this.gateway.findPlanPreventives(sessionId, planId),
      'No se pudieron consultar los preventivos del plan',
    );
    const created = new Map<string, string>();
    for (const card of cards) {
      const target = preventiveTarget(card);
      if (
        target?.type &&
        card.ProcessStatus !== PM_STATUS_IDS.CANCELED &&
        toLocalDate(card.DueExecEndDate) === periodEnd
      ) {
        created.set(`${target.type}:${target.id}`, String(card._id));
      }
    }
    return created;
  }

  private async findExecution(id: number) {
    const execution = await this.executions.findOneBy({ id: String(id) });
    if (!execution) {
      throw new NotFoundException('Ejecución no encontrada');
    }
    return execution;
  }

  private toExecution(execution: PreventiveExecution) {
    return {
      id: Number(execution.id),
      periodEnd: execution.periodEnd,
      assigneeId: Number(execution.assigneeId),
      plannedStart: execution.plannedStart,
      notes: execution.notes,
      status: execution.status,
      error: execution.error,
      createdBy: execution.createdBy,
      createdAt: execution.createdAt,
      finishedAt: execution.finishedAt,
    };
  }

  private summary(items: PreventiveExecutionItem[]) {
    const counts = Object.fromEntries(
      ITEM_STATUSES.map((status) => [status, 0]),
    ) as Record<ExecutionItemStatus, number>;
    items.forEach((item) => counts[item.status]++);
    return { ...counts, total: items.length };
  }

  private async call<T>(operation: () => Promise<T>, reason: string) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (upstreamStatus(error) === 401) {
        throw new UnauthorizedException('La sesión ha caducado');
      }
      this.logger.error(`${reason} — ${describeError(error)}`);
      throw new BadGatewayException(reason);
    }
  }
}
