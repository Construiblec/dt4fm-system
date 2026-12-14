import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ReadLimiter } from '../../common/integrations/read-limiter';
import { upstreamStatus } from '../../common/integrations/upstream.util';
import { describeError } from '../../common/logging/describe-error.util';
import { OpenmaintService } from '../../integrations/openmaint/openmaint.service';
import { TestDataVisibilityService } from '../../integrations/openmaint/test-data-visibility.service';
import { CHECKLIST_FIELD_KINDS } from '../preventive-maintenance/constants/checklist.constants';
import {
  MODIFY_ACTION_KEEP_MANUAL,
  PM_STATUS_CODE_TO_NAME,
  PM_STATUS_IDS,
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
  PLAN_READ_CONCURRENCY,
  TARGET_TYPE_BY_PATH,
} from './constants/planning.constants';
import {
  PlanCard,
  PreventivePlanningOpenmaintService,
  TargetCard,
} from './preventive-planning.openmaint.service';
import {
  addMonths,
  type LocalDate,
  toLocalDate,
} from './utils/local-date.util';
import {
  buildPeriods,
  periodContaining,
  periodOfDue,
  type PlanPeriod,
  scheduleFromConfig,
} from './utils/plan-periods.util';
import {
  countStatuses,
  groupTargetType,
  targetStatus,
  type TargetStatus,
} from './utils/target-status.util';

type Ref = { id: number; name: string };

type PlanContext = {
  plan: PlanCard;
  targetType: PreventiveTargetType;
  periods: PlanPeriod[];
  today: LocalDate;
};

/** Preventivos del plan repartidos por tramo y por activo o espacio. */
type PlanProgress = {
  targets: TargetCard[];
  byPeriod: Map<number, Map<string, PreventiveMaintCard[]>>;
};

const TARGET_ATTR: Record<
  PreventiveTargetType,
  'Asset' | 'Unit' | 'CommonArea'
> = { asset: 'Asset', unit: 'Unit', common_area: 'CommonArea' };

const ref = (id?: number | null, name?: string | null): Ref | null =>
  id == null ? null : { id, name: name?.trim() || String(id) };

const targetKey = (type: PreventiveTargetType, id: number) => `${type}:${id}`;

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'es', { numeric: true });

/** Lecturas de la planificación de preventivos por activo o espacio. */
@Injectable()
export class PreventivePlanningService {
  private readonly logger = new Logger(PreventivePlanningService.name);

  constructor(
    private readonly gateway: PreventivePlanningOpenmaintService,
    private readonly preventives: PreventiveMaintenanceOpenmaintService,
    private readonly openmaint: OpenmaintService,
    private readonly testData: TestDataVisibilityService,
  ) {}

  /** Grupos del edificio, equipos de trabajo y tipos de actividad. */
  async getCatalogs(sessionId: string, siteId: number) {
    const include = await this.testData.canSeeTestData(sessionId);
    if (!include && (await this.testData.isHiddenSite(siteId))) {
      throw new NotFoundException('Edificio no encontrado');
    }

    const [groups, employees] = await Promise.all([
      this.call(
        () => this.gateway.findGroups(sessionId, siteId),
        'No se pudieron consultar los grupos del edificio',
      ),
      this.call(
        () => this.openmaint.getEmployees(sessionId),
        'No se pudieron consultar los equipos de trabajo',
      ),
    ]);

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
    const managed = visible.filter((plan) => plan.Active !== true);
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
          activePlans: visible.length - managed.length,
        },
      };
    } finally {
      limiter.close();
    }
  }

  /** El plan con todos sus tramos y el avance de cada uno. */
  async getPlan(sessionId: string, id: number) {
    const ctx = await this.loadPlan(sessionId, id);
    const progress =
      ctx.periods.length > 0 ? await this.loadProgress(sessionId, ctx) : null;

    return {
      success: true,
      data: {
        ...this.toSummary(ctx),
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
          .map(({ target, status, preventive }) => ({
            type: ctx.targetType,
            id: target._id,
            code: target.Code ?? null,
            name:
              target.Description?.trim() || target.Code || String(target._id),
            floor: target._Floor_description ?? null,
            status,
            preventive: preventive ? this.toPreventive(preventive) : null,
          }))
          .sort(byName),
      },
    };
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

  private async loadPlan(sessionId: string, id: number): Promise<PlanContext> {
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

  private async withCurrentPeriod(sessionId: string, ctx: PlanContext) {
    const current = periodContaining(ctx.periods, ctx.today);
    if (!current) {
      return { ...this.toSummary(ctx), currentPeriod: null };
    }

    const progress = await this.loadProgress(sessionId, ctx);
    return {
      ...this.toSummary(ctx),
      currentPeriod: {
        ...this.toPeriod(current, ctx.today),
        progress: countStatuses(
          this.statusesIn(current, progress, ctx).map((row) => row.status),
        ),
      },
    };
  }

  private async loadProgress(
    sessionId: string,
    ctx: PlanContext,
  ): Promise<PlanProgress> {
    const [targets, preventives] = await Promise.all([
      this.call(
        () => this.loadTargets(sessionId, ctx),
        'No se pudieron consultar los activos o espacios del plan',
      ),
      this.call(
        () => this.gateway.findPlanPreventives(sessionId, ctx.plan._id),
        'No se pudieron consultar los preventivos del plan',
      ),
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

    return { targets, byPeriod };
  }

  /** Activos vigentes del grupo, o todas las unidades o áreas comunes del edificio. */
  private loadTargets(sessionId: string, ctx: PlanContext) {
    const { plan, targetType } = ctx;
    if (targetType === 'asset') {
      return plan.CISubset == null
        ? Promise.resolve([])
        : this.gateway.findGroupAssets(sessionId, plan.CISubset);
    }
    return plan.Site == null
      ? Promise.resolve([])
      : this.gateway.findSpaces(sessionId, targetType, plan.Site);
  }

  private statusesIn(
    period: PlanPeriod,
    progress: PlanProgress,
    ctx: PlanContext,
  ): {
    target: TargetCard;
    status: TargetStatus;
    preventive: PreventiveMaintCard | null;
  }[] {
    const inPeriod = progress.byPeriod.get(period.index);
    return progress.targets.map((target) => ({
      target,
      ...targetStatus(
        inPeriod?.get(targetKey(ctx.targetType, target._id)) ?? [],
        { periodEnded: period.end < ctx.today },
      ),
    }));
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
