import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { ReadLimiter } from '../../common/integrations/read-limiter';
import { upstreamStatus } from '../../common/integrations/upstream.util';
import { describeError } from '../../common/logging/describe-error.util';
import { OpenmaintService } from '../../integrations/openmaint/openmaint.service';
import { TestDataVisibilityService } from '../../integrations/openmaint/test-data-visibility.service';
import {
  CHECKLIST_FIELD_KINDS,
  PREV_MAINT_TASK_CLASS,
} from '../preventive-maintenance/constants/checklist.constants';
import {
  FREQUENCY_UNIT_IDS,
  MODIFY_ACTION_KEEP_MANUAL,
  PM_STATUS_CODE_TO_NAME,
  PM_STATUS_IDS,
  PREV_MAINT_CONFIG_CLASS,
  PREV_MAINT_DEF_CLASS,
} from '../preventive-maintenance/constants/preventive-maint.constants';
import {
  PreventiveMaintCard,
  PreventiveMaintenanceOpenmaintService,
} from '../preventive-maintenance/preventive-maintenance.openmaint.service';
import {
  preventiveTarget,
  type PreventiveTargetType,
} from '../preventive-maintenance/utils/preventive-target.util';
import {
  ACTIVITY_TYPES,
  OPEN_PLAN_HORIZON_MONTHS,
  PLAN_DURATION,
  PLAN_FOREWARN,
  PLAN_READ_CONCURRENCY,
  TARGET_TYPE_BY_PATH,
} from './constants/planning.constants';
import type {
  ActivityDto,
  CreateChecklistDto,
  CreatePlanDto,
  CreateSkipDto,
  TargetRefDto,
  UpdateChecklistDto,
  UpdatePlanDto,
} from './dto/planning-writes.dto';
import { PreventiveOneOff } from './entities/preventive-one-off.entity';
import { PreventivePlanTarget } from './entities/preventive-plan-target.entity';
import { PreventiveSkip } from './entities/preventive-skip.entity';
import {
  PlanCard,
  PreventivePlanningOpenmaintService,
  TargetCard,
} from './preventive-planning.openmaint.service';
import {
  addMonths,
  isLocalDate,
  type LocalDate,
  toLocalDate,
} from './utils/local-date.util';
import {
  buildPeriods,
  type FrequencyUnit,
  periodContaining,
  periodOfDue,
  type PlanPeriod,
  type PlanSchedule,
  scheduleFromConfig,
} from './utils/plan-periods.util';
import {
  countStatuses,
  groupTargetType,
  listedIn,
  targetStatus,
  type TargetStatus,
} from './utils/target-status.util';
import { isUniqueViolation } from './utils/unique-violation.util';

type Ref = { id: number; name: string };

export type PlanContext = {
  plan: PlanCard;
  targetType: PreventiveTargetType;
  periods: PlanPeriod[];
  today: LocalDate;
};

/** Un activo o espacio del plan y las fechas entre las que lo atiende; `null` = sin límite. */
export type PlanTarget = {
  card: TargetCard;
  from: LocalDate | null;
  until: LocalDate | null;
};

/** Preventivos del plan repartidos por tramo y por activo o espacio, y los «no ejecutado» vigentes. */
type PlanProgress = {
  targets: PlanTarget[];
  byPeriod: Map<number, Map<string, PreventiveMaintCard[]>>;
  skips: Map<string, PreventiveSkip>;
};

type CardRef = [className: string, id: number];

const TARGET_ATTR: Record<
  PreventiveTargetType,
  'Asset' | 'Unit' | 'CommonArea'
> = { asset: 'Asset', unit: 'Unit', common_area: 'CommonArea' };

const ref = (id?: number | null, name?: string | null): Ref | null =>
  id == null ? null : { id, name: name?.trim() || String(id) };

const targetKey = (type: PreventiveTargetType, id: number) => `${type}:${id}`;

const skipKey = (periodEnd: string, type: PreventiveTargetType, id: number) =>
  `${periodEnd}|${targetKey(type, id)}`;

/** Solo lo que aún se puede atender se marca como no ejecutado. */
const SKIPPABLE: TargetStatus[] = ['pending', 'overdue'];

const toSkip = (skip: PreventiveSkip) => ({
  id: Number(skip.id),
  type: skip.targetType,
  targetId: Number(skip.targetId),
  periodEnd: skip.periodEnd,
  reason: skip.reason,
  notes: skip.notes,
  createdBy: skip.createdBy,
  createdAt: skip.createdAt,
});

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'es', { numeric: true });

const cardName = (card: {
  _id: number;
  Code?: string | null;
  Description?: string | null;
}) => card.Description?.trim() || card.Code || String(card._id);

const UNIT_IDS: Record<FrequencyUnit, number> = {
  days: FREQUENCY_UNIT_IDS.DAYS,
  weeks: FREQUENCY_UNIT_IDS.WEEKS,
  months: FREQUENCY_UNIT_IDS.MONTHS,
  years: FREQUENCY_UNIT_IDS.YEARS,
};

const TARGET_LABELS: Record<PreventiveTargetType, string> = {
  asset: 'activos',
  unit: 'unidades',
  common_area: 'áreas comunes',
};

/** Mediodía en Ecuador, que no cambia de hora: la fecha local sobrevive al guardarse en UTC. */
const atLocalNoon = (date: LocalDate) => `${date}T12:00:00-05:00`;

/** Sin `kind`, la actividad conserva su tipo (`currentType`): fecha, hora, lista… */
const activityBody = (
  checklistId: number,
  activity: ActivityDto,
  index: number,
  currentType?: number | null,
) => ({
  PrevMaintDef: checklistId,
  Description: activity.name,
  ExecOrder: index + 1,
  Type: activity.kind
    ? ACTIVITY_TYPES.find((type) => type.kind === activity.kind)?.typeId
    : currentType,
});

const requireKinds = (activities: ActivityDto[]) => {
  if (activities.some((activity) => !activity.kind)) {
    throw new BadRequestException(
      'Elige el tipo de respuesta de cada actividad nueva',
    );
  }
};

/** Lecturas de la planificación de preventivos por activo o espacio. */
@Injectable()
export class PreventivePlanningService {
  private readonly logger = new Logger(PreventivePlanningService.name);

  constructor(
    private readonly gateway: PreventivePlanningOpenmaintService,
    private readonly preventives: PreventiveMaintenanceOpenmaintService,
    private readonly openmaint: OpenmaintService,
    private readonly testData: TestDataVisibilityService,
    @InjectRepository(PreventivePlanTarget)
    private readonly planTargets: Repository<PreventivePlanTarget>,
    @InjectRepository(PreventiveSkip)
    private readonly skips: Repository<PreventiveSkip>,
    @InjectRepository(PreventiveOneOff)
    private readonly oneOffs: Repository<PreventiveOneOff>,
  ) {}

  /** Grupos del edificio, equipos de trabajo y tipos de actividad. */
  async getCatalogs(sessionId: string, siteId: number) {
    const include = await this.testData.canSeeTestData(sessionId);
    if (!include && (await this.testData.isHiddenSite(siteId))) {
      throw new NotFoundException('Edificio no encontrado');
    }

    const [groups, employees, assets, systems] = await Promise.all([
      this.call(
        () => this.gateway.findGroups(sessionId, siteId),
        'No se pudieron consultar los grupos del edificio',
      ),
      this.call(
        () => this.openmaint.getEmployees(sessionId),
        'No se pudieron consultar los equipos de trabajo',
      ),
      this.call(
        () => this.gateway.findBuildingAssets(sessionId, siteId),
        'No se pudieron consultar los activos del edificio',
      ),
      this.call(
        () => this.gateway.findSystems(sessionId, siteId),
        'No se pudieron consultar los sistemas del edificio',
      ),
    ]);
    const systemAssets = await this.call(
      () =>
        Promise.all(
          systems.map((system) =>
            this.gateway.findSystemAssetIds(sessionId, system),
          ),
        ),
      'No se pudieron consultar los activos de cada sistema',
    );
    // Un sistema es un atajo para marcar sus activos; el plan guarda los activos.
    const assetIds = new Set(assets.map((asset) => asset._id));
    const systemOf = new Map<number, number>();
    systems.forEach((system, index) =>
      systemAssets[index].forEach((id) => systemOf.set(id, system._id)),
    );

    // El rol no lee `Team`: los equipos salen de las fichas de empleado.
    const teams = new Map<number, Ref>();
    for (const employee of employees.data ?? []) {
      const team = ref(employee.Team, employee._Team_description);
      if (team) teams.set(team.id, team);
    }
    const visibleTeams = await this.testData.filterCards(
      [...teams.values()],
      include,
      (team) => ({ teamId: team.id }),
    );

    const toGroup = (group: (typeof groups)[number]) => ({
      id: group._id,
      code: group.Code ?? null,
      name: group.Description?.trim() || group.Code || String(group._id),
      targetType: groupTargetType(group.Code),
    });
    const all = groups.map(toGroup).sort(byName);

    return {
      success: true,
      data: {
        equipmentGroups: all.filter((group) => group.targetType === 'asset'),
        spaceGroups: all.filter((group) => group.targetType !== 'asset'),
        assets: assets
          .map((asset) => ({
            id: asset._id,
            code: asset.Code ?? null,
            name: cardName(asset),
            className: asset._type ?? null,
            groupId: asset.CISubset ?? null,
            systemId: systemOf.get(asset._id) ?? null,
          }))
          .sort(byName),
        systems: systems
          .map((system, index) => ({
            id: system._id,
            code: system.Code ?? null,
            name: cardName(system),
            className: system._type ?? null,
            assetIds: systemAssets[index].filter((id) => assetIds.has(id)),
          }))
          .sort(byName),
        teams: visibleTeams.sort(byName),
        activityTypes: ACTIVITY_TYPES,
      },
    };
  }

  async listChecklists(sessionId: string) {
    const [checklists, activities] = await Promise.all([
      this.call(
        () => this.gateway.findChecklists(sessionId),
        'No se pudieron consultar los checklists',
      ),
      this.call(
        () => this.gateway.findActivities(sessionId),
        'No se pudieron consultar las actividades',
      ),
    ]);

    const counts = new Map<number, number>();
    for (const activity of activities) {
      if (activity.PrevMaintDef != null) {
        counts.set(
          activity.PrevMaintDef,
          (counts.get(activity.PrevMaintDef) ?? 0) + 1,
        );
      }
    }

    const data = checklists
      .map((checklist) => ({
        id: checklist._id,
        name: checklist.Description?.trim() || String(checklist._id),
        activityCount: counts.get(checklist._id) ?? 0,
      }))
      .sort(byName);

    return { success: true, data, meta: { total: data.length } };
  }

  async getChecklist(sessionId: string, id: number) {
    const checklist = await this.call(
      () => this.gateway.findChecklist(sessionId, id),
      'No se pudo consultar el checklist',
    );
    if (!checklist) {
      throw new NotFoundException('Checklist no encontrado');
    }

    const activities = await this.call(
      () => this.gateway.findActivities(sessionId, id),
      'No se pudieron consultar las actividades',
    );

    return {
      success: true,
      data: {
        id: checklist._id,
        name: checklist.Description?.trim() || String(checklist._id),
        activities: activities
          .sort((a, b) => (a.ExecOrder ?? 0) - (b.ExecOrder ?? 0))
          .map((activity) => ({
            id: activity._id,
            order: activity.ExecOrder ?? null,
            name: activity.Description?.trim() || String(activity._id),
            kind:
              activity.Type == null
                ? null
                : (CHECKLIST_FIELD_KINDS[activity.Type] ?? null),
            typeId: activity.Type ?? null,
            lookup: activity._LookupType_description ?? null,
          })),
      },
    };
  }

  /**
   * Planes que gestiona la app (configuraciones inactivas), con el avance del
   * tramo actual. Las activas las genera openMAINT: solo se cuentan.
   */
  async listPlans(sessionId: string, siteId?: number) {
    const include = await this.testData.canSeeTestData(sessionId);
    const plans = await this.call(
      () => this.gateway.findPlans(sessionId, siteId),
      'No se pudieron consultar los planes',
    );
    const visible = await this.testData.filterCards(plans, include, (plan) => ({
      siteId: plan.Site,
      teamId: plan.Team,
    }));
    const oneOffIds = await this.oneOffIds();
    const managed = visible.filter(
      (plan) => plan.Active !== true && !oneOffIds.has(String(plan._id)),
    );
    const today = this.today();
    const limiter = new ReadLimiter(PLAN_READ_CONCURRENCY);

    try {
      const data = await Promise.all(
        managed.map((plan) =>
          limiter.run(() =>
            this.withCurrentPeriod(sessionId, this.context(plan, today)),
          ),
        ),
      );

      return {
        success: true,
        data: data.sort(byName),
        meta: {
          total: data.length,
          activePlans: visible.filter((plan) => plan.Active === true).length,
          overdue: data.reduce(
            (sum, plan) => sum + (plan.overdue?.count ?? 0),
            0,
          ),
        },
      };
    } finally {
      limiter.close();
    }
  }

  /**
   * Puntuales del edificio con algo pendiente o en curso, del más reciente al más antiguo.
   * shortcut: lee en openMAINT todos los puntuales del edificio; si se acumulan, cortar por fecha límite.
   */
  async listOneOffs(sessionId: string, siteId: number) {
    const rows = new Map(
      (await this.oneOffs.find()).map((row) => [row.configId, row]),
    );
    const include = await this.testData.canSeeTestData(sessionId);
    const plans = await this.call(
      () => this.gateway.findPlans(sessionId, siteId),
      'No se pudieron consultar los preventivos puntuales',
    );
    const visible = await this.testData.filterCards(
      plans.filter((plan) => rows.has(String(plan._id))),
      include,
      (plan) => ({ siteId: plan.Site, teamId: plan.Team }),
    );
    const today = this.today();
    const limiter = new ReadLimiter(PLAN_READ_CONCURRENCY);

    try {
      const data = await Promise.all(
        visible.map((plan) =>
          limiter.run(async () => {
            const ctx = this.context(plan, today);
            const [period] = ctx.periods;
            const progress = period
              ? countStatuses(
                  this.statusesIn(
                    period,
                    await this.loadProgress(sessionId, ctx),
                    ctx,
                  ).map((row) => row.status),
                )
              : null;
            const row = rows.get(String(plan._id)) as PreventiveOneOff;
            return {
              ...this.toSummary(ctx),
              period: period ? this.toPeriod(period, today) : null,
              progress,
              createdBy: row.createdBy,
              createdAt: row.createdAt,
            };
          }),
        ),
      );
      const open = data
        .filter(
          ({ progress }) =>
            progress !== null && progress.pending + progress.in_progress > 0,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      return { success: true, data: open, meta: { total: open.length } };
    } finally {
      limiter.close();
    }
  }

  /** El plan con todos sus tramos y el avance de cada uno. */
  async getPlan(sessionId: string, id: number) {
    const ctx = await this.loadPlan(sessionId, id);
    const [progress, oneOff] = await Promise.all([
      ctx.periods.length > 0 ? this.loadProgress(sessionId, ctx) : null,
      this.oneOffs.findOneBy({ configId: String(id) }),
    ]);

    return {
      success: true,
      data: {
        ...this.toSummary(ctx),
        // Un puntual no se edita como plan.
        isOneOff: oneOff !== null,
        periods: ctx.periods.map((period) => ({
          ...this.toPeriod(period, ctx.today),
          progress: countStatuses(
            progress
              ? this.statusesIn(period, progress, ctx).map((row) => row.status)
              : [],
          ),
        })),
      },
    };
  }

  /** Activos o espacios del plan con su estado en un tramo; por defecto, el actual. */
  async getPlanTargets(sessionId: string, id: number, periodIndex?: number) {
    const ctx = await this.loadPlan(sessionId, id);
    const period =
      periodIndex === undefined
        ? this.defaultPeriod(ctx)
        : (ctx.periods[periodIndex] ?? null);

    if (!period) {
      throw new NotFoundException(
        ctx.periods.length > 0
          ? 'El tramo no existe'
          : 'El plan no tiene tramos: revisa sus fechas y su frecuencia',
      );
    }

    const progress = await this.loadProgress(sessionId, ctx);
    const rows = this.statusesIn(period, progress, ctx);

    return {
      success: true,
      data: {
        plan: {
          id: ctx.plan._id,
          name: this.planName(ctx.plan),
          targetType: ctx.targetType,
        },
        period: this.toPeriod(period, ctx.today),
        summary: countStatuses(rows.map((row) => row.status)),
        targets: rows
          .map(({ target, status, preventive, skip }) => ({
            type: ctx.targetType,
            id: target._id,
            code: target.Code ?? null,
            name: cardName(target),
            floor: target._Floor_description ?? null,
            status,
            preventive: preventive ? this.toPreventive(preventive) : null,
            skip: skip ? toSkip(skip) : null,
          }))
          .sort(byName),
      },
    };
  }

  /** Marca como no ejecutados, sin preventivo, los pendientes o vencidos de un tramo. */
  async markNotExecuted(
    sessionId: string,
    id: number,
    dto: CreateSkipDto,
    username: string,
  ) {
    if (dto.reason === 'other' && !dto.notes) {
      throw new BadRequestException(
        'Con el motivo «otro», la observación es obligatoria',
      );
    }
    const ctx = await this.loadPlan(sessionId, id);
    const period = ctx.periods[dto.period];
    if (!period) {
      throw new NotFoundException('El tramo no existe');
    }
    if (dto.targets.some((target) => target.type !== ctx.targetType)) {
      throw new BadRequestException('Los elementos no son del tipo del plan');
    }

    const ids = [...new Set(dto.targets.map((target) => target.id))];
    const progress = await this.loadProgress(sessionId, ctx);
    const statuses = new Map(
      this.statusesIn(period, progress, ctx).map((row) => [
        row.target._id,
        row.status,
      ]),
    );
    const outside = ids.filter((targetId) => !statuses.has(targetId));
    if (outside.length > 0) {
      throw new BadRequestException(
        `No están en la lista del plan para ese tramo: ${outside.join(', ')}`,
      );
    }
    const taken = ids.filter(
      (targetId) => !SKIPPABLE.includes(statuses.get(targetId) as TargetStatus),
    );
    if (taken.length > 0) {
      throw new ConflictException(
        `Ya están realizados, en curso o marcados: ${taken.join(', ')}`,
      );
    }

    try {
      const saved = await this.skips.save(
        ids.map((targetId) =>
          this.skips.create({
            configId: String(id),
            targetType: ctx.targetType,
            targetId: String(targetId),
            periodEnd: period.end,
            reason: dto.reason,
            notes: dto.notes || null,
            createdBy: username,
          }),
        ),
      );
      return { success: true, data: saved.map(toSkip) };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Alguien acaba de marcarlos');
      }
      throw error;
    }
  }

  /** Deshace un «no ejecutado»; queda guardado como quitado. */
  async undoNotExecuted(
    sessionId: string,
    id: number,
    skipId: number,
    username: string,
  ) {
    await this.loadPlan(sessionId, id);
    const skip = await this.skips.findOne({
      where: { id: String(skipId), configId: String(id), removedAt: IsNull() },
    });
    if (!skip) {
      throw new NotFoundException('Ese «no ejecutado» no existe o ya se quitó');
    }
    await this.skips.update(
      { id: skip.id },
      { removedAt: new Date(), removedBy: username },
    );
    return { success: true, data: { id: skipId } };
  }

  /** Preventivos de un activo o espacio, del más reciente al más antiguo. */
  async getTargetHistory(
    sessionId: string,
    pathType: string,
    id: number,
    limit: number,
  ) {
    const type = TARGET_TYPE_BY_PATH[pathType];
    if (!type) {
      throw new BadRequestException(
        'El tipo debe ser asset, unit o common-area',
      );
    }

    const card = await this.call(
      () => this.gateway.findTarget(sessionId, type, id),
      'No se pudo consultar el activo o espacio',
    );
    const include = await this.testData.canSeeTestData(sessionId);
    const hidden =
      !include &&
      ((await this.testData.isHiddenSite(card?.Building)) ||
        (type === 'unit' && (await this.testData.isHiddenUnit(id))));
    if (!card || hidden) {
      throw new NotFoundException('Activo o espacio no encontrado');
    }

    const response = await this.call(
      () =>
        this.preventives.findByEquipment(sessionId, {
          equipmentAttr: TARGET_ATTR[type],
          equipmentId: id,
          // Un activo también tuvo los preventivos de su grupo entero.
          wholeGroupId: type === 'asset' ? card.CISubset : null,
          limit,
          offset: 0,
        }),
      'No se pudo consultar el historial',
    );
    const cards = response.data ?? [];
    const lastDoneAt =
      cards
        .filter((pm) => pm.ProcessStatus === PM_STATUS_IDS.COMPLETED)
        .map((pm) => pm.ExecEndDate ?? '')
        .sort()
        .at(-1) || null;

    return {
      success: true,
      data: {
        target: {
          type,
          id,
          code: card.Code ?? null,
          name: card.Description?.trim() || card.Code || String(id),
        },
        lastDoneAt,
        preventives: cards.map((pm) => this.toPreventive(pm)),
      },
      meta: { total: cards.length },
    };
  }

  /** Crea el checklist y sus actividades; si algo falla, deshace lo creado. */
  async createChecklist(sessionId: string, dto: CreateChecklistDto) {
    requireKinds(dto.activities);
    const reason = 'No se pudo crear el checklist';
    const created: CardRef[] = [];

    try {
      const checklistId = await this.call(
        () =>
          this.gateway.createCard(sessionId, PREV_MAINT_DEF_CLASS, {
            Description: dto.name,
          }),
        reason,
      );
      created.push([PREV_MAINT_DEF_CLASS, checklistId]);

      for (const [index, activity] of dto.activities.entries()) {
        const id = await this.call(
          () =>
            this.gateway.createCard(
              sessionId,
              PREV_MAINT_TASK_CLASS,
              activityBody(checklistId, activity, index),
            ),
          reason,
        );
        created.push([PREV_MAINT_TASK_CLASS, id]);
      }
    } catch (error) {
      await this.undo(sessionId, created);
      throw error;
    }

    return this.getChecklist(sessionId, created[0][1]);
  }

  /**
   * Nombre y actividades. `activities` es la lista completa: las que faltan se
   * borran. Cada preventivo copia sus actividades al pasar de PM01 a PM02, así
   * que el cambio solo alcanza a los que aún no pasaron.
   */
  async updateChecklist(
    sessionId: string,
    id: number,
    dto: UpdateChecklistDto,
  ) {
    const checklist = await this.call(
      () => this.gateway.findChecklist(sessionId, id),
      'No se pudo consultar el checklist',
    );
    if (!checklist) {
      throw new NotFoundException('Checklist no encontrado');
    }

    const existing = dto.activities
      ? await this.call(
          () => this.gateway.findActivities(sessionId, id),
          'No se pudieron consultar las actividades',
        )
      : [];
    const byId = new Map(existing.map((activity) => [activity._id, activity]));
    requireKinds((dto.activities ?? []).filter((a) => a.id === undefined));
    const keptIds = (dto.activities ?? [])
      .map((activity) => activity.id)
      .filter((activityId): activityId is number => activityId !== undefined);
    const foreign = keptIds.find((activityId) => !byId.has(activityId));
    if (foreign !== undefined) {
      throw new BadRequestException(
        `La actividad ${foreign} no es de este checklist`,
      );
    }
    if (new Set(keptIds).size !== keptIds.length) {
      throw new BadRequestException('Una actividad está repetida');
    }

    const reason =
      'No se pudo guardar el checklist; revísalo y vuelve a guardarlo';
    if (dto.name !== undefined && dto.name !== checklist.Description?.trim()) {
      await this.call(
        () =>
          this.gateway.updateCard(sessionId, PREV_MAINT_DEF_CLASS, id, {
            Description: dto.name,
          }),
        reason,
      );
    }

    for (const [index, activity] of (dto.activities ?? []).entries()) {
      const current =
        activity.id === undefined ? undefined : byId.get(activity.id);
      const body = activityBody(id, activity, index, current?.Type);
      if (!current) {
        await this.call(
          () => this.gateway.createCard(sessionId, PREV_MAINT_TASK_CLASS, body),
          reason,
        );
      } else if (
        current.Description?.trim() !== body.Description ||
        current.Type !== body.Type ||
        current.ExecOrder !== body.ExecOrder
      ) {
        await this.call(
          () =>
            this.gateway.updateCard(
              sessionId,
              PREV_MAINT_TASK_CLASS,
              current._id,
              {
                Description: body.Description,
                Type: body.Type,
                ExecOrder: body.ExecOrder,
              },
            ),
          reason,
        );
      }
    }

    const kept = new Set(keptIds);
    for (const activity of existing.filter(({ _id }) => !kept.has(_id))) {
      await this.call(
        () =>
          this.gateway.deleteCard(
            sessionId,
            PREV_MAINT_TASK_CLASS,
            activity._id,
          ),
        reason,
      );
    }

    return this.getChecklist(sessionId, id);
  }

  /** Plan inactivo en `KeepManual`: openMAINT no crea sus órdenes; la app sí. */
  /** Con `oneOffBy`, el plan es un preventivo puntual: se marca y la lista de planes no lo muestra. */
  async createPlan(sessionId: string, dto: CreatePlanDto, oneOffBy?: string) {
    const include = await this.testData.canSeeTestData(sessionId);
    if (!include && (await this.testData.isHiddenSite(dto.siteId))) {
      throw new NotFoundException('Edificio no encontrado');
    }

    const [groups, checklist] = await Promise.all([
      this.call(
        () => this.gateway.findGroups(sessionId, dto.siteId),
        'No se pudieron consultar los grupos del edificio',
      ),
      this.call(
        () => this.gateway.findChecklist(sessionId, dto.checklistId),
        'No se pudo consultar el checklist',
      ),
    ]);
    const group = groups.find((candidate) => candidate._id === dto.groupId);
    if (!group) {
      throw new BadRequestException('El grupo no es de ese edificio');
    }
    if (!checklist) {
      throw new BadRequestException('El checklist no existe');
    }

    const schedule = this.checkSchedule({
      firstDue: dto.firstDueDate,
      endValidity: dto.endDate ?? null,
      frequency: dto.frequency.every,
      unit: dto.frequency.unit,
    });
    const targetType = groupTargetType(group.Code);
    const targets = await this.checkTargets(
      sessionId,
      targetType,
      dto.siteId,
      dto.targets,
    );

    const planId = await this.call(
      () =>
        this.gateway.createCard(sessionId, PREV_MAINT_CONFIG_CLASS, {
          Name: dto.name,
          Active: false,
          ModifyAction: MODIFY_ACTION_KEEP_MANUAL,
          Site: dto.siteId,
          CISubset: dto.groupId,
          PrevMaintDef: dto.checklistId,
          Team: dto.teamId,
          Forewarn: PLAN_FOREWARN,
          Duration: PLAN_DURATION,
          ...this.scheduleBody(schedule),
        }),
      'No se pudo crear el plan',
    );

    try {
      if (oneOffBy) {
        await this.oneOffs.insert({
          configId: String(planId),
          createdBy: oneOffBy,
        });
      }
      await this.planTargets.insert(
        targets.map((card) => ({
          configId: String(planId),
          targetType,
          targetId: String(card._id),
        })),
      );
    } catch (error) {
      // Sin su lista, el plan cubriría todo el grupo: mejor no dejarlo.
      this.logger.error(
        `Plan ${planId} sin su lista — ${describeError(error)}`,
      );
      await this.undo(sessionId, [[PREV_MAINT_CONFIG_CLASS, planId]]);
      throw new InternalServerErrorException(
        'No se pudo guardar la lista del plan',
      );
    }

    return this.getPlan(sessionId, planId);
  }

  /**
   * Con preventivos creados se cambian el nombre, el equipo (vale para los que
   * se creen después), la lista y el fin, solo para alargarlo. Frecuencia e
   * inicio, no: los tramos cambiarían y los preventivos quedarían fuera del suyo.
   */
  async updatePlan(sessionId: string, id: number, dto: UpdatePlanDto) {
    const ctx = await this.loadPlan(sessionId, id);
    if (await this.oneOffs.findOneBy({ configId: String(id) })) {
      throw new ConflictException(
        'Un preventivo puntual no se edita: crea otro o cancela su preventivo',
      );
    }
    const { plan } = ctx;
    if (plan.ModifyAction !== MODIFY_ACTION_KEEP_MANUAL) {
      throw new ConflictException(
        'El plan no está en mantenimiento manual: editarlo regeneraría sus órdenes',
      );
    }

    const changesSchedule =
      dto.frequency !== undefined ||
      dto.firstDueDate !== undefined ||
      dto.endDate !== undefined;
    const current = scheduleFromConfig(plan);
    const next = changesSchedule
      ? this.checkSchedule({
          firstDue: dto.firstDueDate ?? current?.firstDue ?? '',
          endValidity:
            dto.endDate === undefined
              ? (current?.endValidity ?? null)
              : dto.endDate,
          frequency: dto.frequency?.every ?? current?.frequency ?? 0,
          unit: dto.frequency?.unit ?? current?.unit ?? 'months',
        })
      : null;

    if (next && current) {
      const preventives = await this.call(
        () => this.gateway.findPlanPreventives(sessionId, id),
        'No se pudieron consultar los preventivos del plan',
      );
      if (preventives.length > 0) {
        this.checkScheduleChange(current, next);
      }
    }

    const targets = dto.targets
      ? await this.checkTargets(
          sessionId,
          ctx.targetType,
          plan.Site,
          dto.targets,
        )
      : null;

    const body = {
      ...(dto.name !== undefined ? { Name: dto.name } : {}),
      ...(dto.teamId !== undefined ? { Team: dto.teamId } : {}),
      ...(next ? this.scheduleBody(next) : {}),
    };
    if (Object.keys(body).length > 0) {
      await this.call(
        () =>
          this.gateway.updateCard(sessionId, PREV_MAINT_CONFIG_CLASS, id, body),
        'No se pudo guardar el plan',
      );
    }
    if (targets) {
      await this.syncTargets(sessionId, ctx, targets);
    }

    return this.getPlan(sessionId, id);
  }

  private checkSchedule(schedule: PlanSchedule): PlanSchedule {
    const { firstDue, endValidity } = schedule;
    if (!isLocalDate(firstDue) || (endValidity && !isLocalDate(endValidity))) {
      throw new BadRequestException('Las fechas deben ser días válidos');
    }
    if (endValidity && endValidity < firstDue) {
      throw new BadRequestException(
        'La fecha de fin es anterior al fin del primer tramo',
      );
    }
    try {
      buildPeriods(schedule, endValidity ? undefined : firstDue);
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
    return schedule;
  }

  private checkScheduleChange(current: PlanSchedule, next: PlanSchedule) {
    if (
      next.firstDue !== current.firstDue ||
      next.frequency !== current.frequency ||
      next.unit !== current.unit
    ) {
      throw new ConflictException(
        'El plan ya tiene preventivos: la frecuencia y el primer tramo no se pueden cambiar',
      );
    }
    const shortens =
      next.endValidity !== null &&
      (current.endValidity === null || next.endValidity < current.endValidity);
    if (shortens) {
      throw new ConflictException(
        'El plan ya tiene preventivos: la fecha de fin solo se puede alargar',
      );
    }
  }

  private scheduleBody(schedule: PlanSchedule) {
    return {
      Frequency: schedule.frequency,
      FrequencyUM: UNIT_IDS[schedule.unit],
      FirstDueExecDate: atLocalNoon(schedule.firstDue),
      EndValidityDate: schedule.endValidity
        ? atLocalNoon(schedule.endValidity)
        : null,
    };
  }

  /**
   * Del tipo del plan, del edificio y vigentes, aunque no estén en su grupo:
   * openMAINT no lo exige. Los activos, todos de la misma clase, porque
   * comparten el checklist.
   */
  private async checkTargets(
    sessionId: string,
    type: PreventiveTargetType,
    siteId: number | null | undefined,
    refs: TargetRefDto[],
  ): Promise<TargetCard[]> {
    if (siteId == null) {
      throw new BadRequestException('El plan no tiene edificio');
    }
    if (refs.some((target) => target.type !== type)) {
      throw new BadRequestException(
        `Este plan solo admite ${TARGET_LABELS[type]}`,
      );
    }

    const cards = await this.call(
      () => this.loadSiteTargets(sessionId, type, siteId),
      'No se pudieron consultar los activos o espacios del edificio',
    );
    const byId = new Map(cards.map((card) => [card._id, card]));
    const ids = [...new Set(refs.map((target) => target.id))];
    const missing = ids.filter((targetId) => !byId.has(targetId));
    if (missing.length > 0) {
      throw new BadRequestException(
        `No son del edificio o están dados de baja: ${missing.join(', ')}`,
      );
    }

    const chosen = ids.map((targetId) => byId.get(targetId) as TargetCard);
    if (
      type === 'asset' &&
      new Set(chosen.map((card) => card._type)).size > 1
    ) {
      throw new BadRequestException(
        'Todos los activos del plan deben ser del mismo tipo: comparten el checklist',
      );
    }
    return chosen;
  }

  /** Quita lo que ya no está y agrega lo nuevo, sin borrar filas: el historial las necesita. */
  private async syncTargets(
    sessionId: string,
    ctx: PlanContext,
    targets: TargetCard[],
  ) {
    const configId = String(ctx.plan._id);
    const targetType = ctx.targetType;
    const rows = await this.planTargets.find({ where: { configId } });
    // El plan cubría su grupo entero: esos activos o espacios valen desde siempre.
    const legacy =
      rows.length === 0
        ? await this.call(
            () => this.loadGroupTargets(sessionId, ctx),
            'No se pudieron consultar los activos o espacios del plan',
          )
        : [];

    try {
      await this.planTargets.manager.transaction(async (manager) => {
        const repo = manager.getRepository(PreventivePlanTarget);
        const active = rows.filter((row) => !row.removedAt);
        if (legacy.length > 0) {
          active.push(
            ...(await repo.save(
              legacy.map((card) =>
                repo.create({
                  configId,
                  targetType,
                  targetId: String(card._id),
                  addedAt: new Date(0),
                }),
              ),
            )),
          );
        }

        const wanted = new Set(targets.map((card) => String(card._id)));
        const removed = active.filter((row) => !wanted.has(row.targetId));
        if (removed.length > 0) {
          await repo.update(
            { id: In(removed.map((row) => row.id)) },
            { removedAt: new Date() },
          );
        }

        const current = new Set(active.map((row) => row.targetId));
        const added = [...wanted].filter((targetId) => !current.has(targetId));
        if (added.length > 0) {
          await repo.insert(
            added.map((targetId) => ({ configId, targetType, targetId })),
          );
        }
      });
    } catch (error) {
      this.logger.error(
        `No se guardó la lista del plan ${configId} — ${describeError(error)}`,
      );
      throw new InternalServerErrorException(
        'No se pudo guardar la lista del plan',
      );
    }
  }

  /** Borra lo creado, del último al primero; lo que no se pueda borrar queda en el log. */
  /** Deshace un puntual cuyos preventivos no se pudieron empezar a crear. */
  async discardOneOff(sessionId: string, id: number) {
    await this.undo(sessionId, [[PREV_MAINT_CONFIG_CLASS, id]]);
    await Promise.all([
      this.planTargets.delete({ configId: String(id) }),
      this.oneOffs.delete({ configId: String(id) }),
    ]).catch((error) =>
      this.logger.error(
        `Quedó el puntual ${id} en la base — ${describeError(error)}`,
      ),
    );
  }

  private async oneOffIds(): Promise<Set<string>> {
    const rows = await this.oneOffs.find({ select: { configId: true } });
    return new Set(rows.map((row) => row.configId));
  }

  private async undo(sessionId: string, created: CardRef[]) {
    for (const [className, id] of [...created].reverse()) {
      try {
        await this.gateway.deleteCard(sessionId, className, id);
      } catch (error) {
        this.logger.error(
          `Quedó ${className} ${id} a medio crear — ${describeError(error)}`,
        );
      }
    }
  }

  /** Plan que gestiona la app y que la sesión puede ver; si no, 404. */
  async loadPlan(sessionId: string, id: number): Promise<PlanContext> {
    const plan = await this.call(
      () => this.gateway.findPlan(sessionId, id),
      'No se pudo consultar el plan',
    );
    const include = await this.testData.canSeeTestData(sessionId);
    const [visible] = plan
      ? await this.testData.filterCards([plan], include, (card) => ({
          siteId: card.Site,
          teamId: card.Team,
        }))
      : [];

    // Los planes activos los genera openMAINT por grupo: la app no los gestiona.
    if (!visible || visible.Active === true) {
      throw new NotFoundException('Plan no encontrado');
    }
    return this.context(visible, this.today());
  }

  private context(plan: PlanCard, today: LocalDate): PlanContext {
    return {
      plan,
      targetType: groupTargetType(plan._CISubset_code),
      periods: this.periodsOf(plan, today),
      today,
    };
  }

  private periodsOf(plan: PlanCard, today: LocalDate): PlanPeriod[] {
    const schedule = scheduleFromConfig(plan);
    if (!schedule) return [];

    try {
      return buildPeriods(
        schedule,
        schedule.endValidity
          ? undefined
          : addMonths(today, OPEN_PLAN_HORIZON_MONTHS),
      );
    } catch (error) {
      this.logger.warn(
        `Plan ${plan._id} sin tramos: ${(error as Error).message}`,
      );
      return [];
    }
  }

  /**
   * El avance del tramo actual y los vencidos del último tramo cerrado que
   * siguen pendientes ahora: dejan de contar al crear su preventivo o marcarlos.
   */
  private async withCurrentPeriod(sessionId: string, ctx: PlanContext) {
    const current = periodContaining(ctx.periods, ctx.today);
    const closed = ctx.periods.filter((period) => period.end < ctx.today);
    const lastClosed = closed[closed.length - 1] ?? null;
    if (!current && !lastClosed) {
      return { ...this.toSummary(ctx), currentPeriod: null, overdue: null };
    }

    const progress = await this.loadProgress(sessionId, ctx);
    const now = current ? this.statusesIn(current, progress, ctx) : [];
    const pendingNow = new Set(
      now
        .filter((row) => row.status === 'pending')
        .map((row) => row.target._id),
    );
    const overdue = lastClosed
      ? this.statusesIn(lastClosed, progress, ctx).filter(
          (row) =>
            row.status === 'overdue' &&
            (!current || pendingNow.has(row.target._id)),
        ).length
      : 0;

    return {
      ...this.toSummary(ctx),
      currentPeriod: current
        ? {
            ...this.toPeriod(current, ctx.today),
            progress: countStatuses(now.map((row) => row.status)),
          }
        : null,
      overdue: lastClosed
        ? { count: overdue, period: this.toPeriod(lastClosed, ctx.today) }
        : null,
    };
  }

  private async loadProgress(
    sessionId: string,
    ctx: PlanContext,
  ): Promise<PlanProgress> {
    const [targets, preventives, skips] = await Promise.all([
      this.call(
        () => this.loadTargets(sessionId, ctx),
        'No se pudieron consultar los activos o espacios del plan',
      ),
      this.call(
        () => this.gateway.findPlanPreventives(sessionId, ctx.plan._id),
        'No se pudieron consultar los preventivos del plan',
      ),
      this.skips.find({
        where: { configId: String(ctx.plan._id), removedAt: IsNull() },
      }),
    ]);

    const byPeriod = new Map<number, Map<string, PreventiveMaintCard[]>>();
    for (const card of preventives) {
      const target = preventiveTarget(card);
      const period = target && periodOfDue(ctx.periods, card.DueExecEndDate);
      if (!target?.type || !period) continue;

      const inPeriod =
        byPeriod.get(period.index) ?? new Map<string, PreventiveMaintCard[]>();
      const key = targetKey(target.type, target.id);
      inPeriod.set(key, [...(inPeriod.get(key) ?? []), card]);
      byPeriod.set(period.index, inPeriod);
    }

    return {
      targets,
      byPeriod,
      skips: new Map(
        skips.map((skip) => [
          skipKey(skip.periodEnd, skip.targetType, Number(skip.targetId)),
          skip,
        ]),
      ),
    };
  }

  /** La lista del plan; sin ella, todo su grupo desde siempre. */
  async loadTargets(
    sessionId: string,
    ctx: PlanContext,
  ): Promise<PlanTarget[]> {
    const rows = await this.planTargets.find({
      where: { configId: String(ctx.plan._id) },
    });
    if (rows.length === 0) {
      const cards = await this.loadGroupTargets(sessionId, ctx);
      return cards.map((card) => ({ card, from: null, until: null }));
    }

    const cards = await this.loadSiteTargets(
      sessionId,
      ctx.targetType,
      ctx.plan.Site,
    );
    const byId = new Map(cards.map((card) => [String(card._id), card]));
    return rows.flatMap((row) => {
      const card = byId.get(row.targetId);
      return card
        ? [
            {
              card,
              from: toLocalDate(row.addedAt),
              until: row.removedAt ? toLocalDate(row.removedAt) : null,
            },
          ]
        : [];
    });
  }

  /** Activos vigentes del grupo, o todas las unidades o áreas comunes del edificio. */
  private loadGroupTargets(sessionId: string, ctx: PlanContext) {
    const { plan, targetType } = ctx;
    if (targetType === 'asset') {
      return plan.CISubset == null
        ? Promise.resolve([])
        : this.gateway.findGroupAssets(sessionId, plan.CISubset);
    }
    return this.loadSiteTargets(sessionId, targetType, plan.Site);
  }

  /** Lo que el edificio ofrece para un plan de ese tipo. */
  private loadSiteTargets(
    sessionId: string,
    type: PreventiveTargetType,
    siteId?: number | null,
  ): Promise<TargetCard[]> {
    if (siteId == null) return Promise.resolve([]);
    return type === 'asset'
      ? this.gateway.findBuildingAssets(sessionId, siteId)
      : this.gateway.findSpaces(sessionId, type, siteId);
  }

  private statusesIn(
    period: PlanPeriod,
    progress: PlanProgress,
    ctx: PlanContext,
  ): {
    target: TargetCard;
    status: TargetStatus;
    preventive: PreventiveMaintCard | null;
    skip: PreventiveSkip | null;
  }[] {
    const inPeriod = progress.byPeriod.get(period.index);
    // Cuenta en el tramo si estuvo en la lista algún día de él; una vez por tramo.
    const seen = new Set<number>();
    const inList = progress.targets.filter((target) => {
      const counts = listedIn(target, period) && !seen.has(target.card._id);
      if (counts) seen.add(target.card._id);
      return counts;
    });

    return inList.map(({ card }) => {
      const skip =
        progress.skips.get(skipKey(period.end, ctx.targetType, card._id)) ??
        null;
      // Un preventivo abierto o completado pesa más que el «no ejecutado».
      const result = targetStatus(
        inPeriod?.get(targetKey(ctx.targetType, card._id)) ?? [],
        { periodEnded: period.end < ctx.today, notExecuted: skip !== null },
      );
      return {
        target: card,
        ...result,
        skip: result.status === 'not_executed' ? skip : null,
      };
    });
  }

  /** El tramo actual; si el plan aún no empieza, el primero; si ya terminó, el último. */
  private defaultPeriod({ periods, today }: PlanContext): PlanPeriod | null {
    if (periods.length === 0) return null;
    return (
      periodContaining(periods, today) ??
      (today < periods[0].start ? periods[0] : periods[periods.length - 1])
    );
  }

  private toSummary({ plan, targetType, periods }: PlanContext) {
    const schedule = scheduleFromConfig(plan);
    return {
      id: plan._id,
      code: plan.Code ?? null,
      name: this.planName(plan),
      building: ref(plan.Site, plan._Site_description),
      group:
        plan.CISubset == null
          ? null
          : {
              ...(ref(plan.CISubset, plan._CISubset_description) as Ref),
              targetType,
            },
      checklist: ref(plan.PrevMaintDef, plan._PrevMaintDef_description),
      team: ref(plan.Team, plan._Team_description),
      frequency: schedule
        ? { every: schedule.frequency, unit: schedule.unit }
        : null,
      startDate: periods[0]?.start ?? null,
      endDate: schedule?.endValidity ?? null,
      periodCount: schedule?.endValidity ? periods.length : null,
      // Sin KeepManual, editar el plan haría que openMAINT regenere sus órdenes.
      keepsManual: plan.ModifyAction === MODIFY_ACTION_KEEP_MANUAL,
    };
  }

  private toPeriod(period: PlanPeriod, today: LocalDate) {
    return {
      index: period.index,
      start: period.start,
      end: period.end,
      isCurrent: period.start <= today && today <= period.end,
      hasEnded: period.end < today,
    };
  }

  private toPreventive(card: PreventiveMaintCard) {
    const code = card._ProcessStatus_code ?? null;
    return {
      id: card._id,
      number: card.Number ?? null,
      status: code ? (PM_STATUS_CODE_TO_NAME[code] ?? code) : null,
      statusLabel:
        card._ProcessStatus_description_translation ??
        card._ProcessStatus_description ??
        null,
      plan: ref(card.PrevMaintConfig, card._PrevMaintConfig_description),
      assignee: ref(card.Assignee, card._Assignee_description),
      dueDate: card.DueExecEndDate ?? null,
      execEndDate: card.ExecEndDate ?? null,
    };
  }

  private planName(plan: PlanCard): string {
    return plan.Name?.trim() || plan.Code || String(plan._id);
  }

  private today(): LocalDate {
    return toLocalDate(new Date()) as LocalDate;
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
