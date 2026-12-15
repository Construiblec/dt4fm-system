import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createTestDataVisibilityMock } from '../../../test/mocks/gateways.mock';
import {
  CHECKLIST_FIELD_TYPES,
  PREV_MAINT_TASK_CLASS,
} from '../preventive-maintenance/constants/checklist.constants';
import {
  FREQUENCY_UNIT_IDS,
  MODIFY_ACTION_KEEP_MANUAL,
  PM_STATUS_IDS,
  PREV_MAINT_CONFIG_CLASS,
  PREV_MAINT_DEF_CLASS,
} from '../preventive-maintenance/constants/preventive-maint.constants';
import type { PreventiveOneOff } from './entities/preventive-one-off.entity';
import type { PreventivePlanTarget } from './entities/preventive-plan-target.entity';
import type { PreventiveSkip } from './entities/preventive-skip.entity';
import { PreventivePlanningService } from './preventive-planning.service';

const SID = 'sid';

/** Plan bimestral sobre los colectores de República, como el 13469882 del clon. */
const plan = (overrides: Record<string, unknown> = {}) => ({
  _id: 100,
  Code: 'PMC.0028',
  Name: 'Colectores',
  Active: false,
  ModifyAction: MODIFY_ACTION_KEEP_MANUAL,
  Site: 564939,
  _Site_description: 'R - República',
  CISubset: 595444,
  _CISubset_code: 'R-SolarThermal',
  _CISubset_description: 'Republica - Solar térmica',
  PrevMaintDef: 7,
  _PrevMaintDef_description: 'Check list colectores',
  Team: 2397132,
  _Team_description: 'Auxiliar operativo',
  Frequency: 2,
  FrequencyUM: FREQUENCY_UNIT_IDS.MONTHS,
  // 2027-01-13 00:19 en Ecuador
  FirstDueExecDate: '2027-01-13T05:19:54Z',
  // 2027-06-13 23:00 en Ecuador
  EndValidityDate: '2027-06-14T04:00:00Z',
  ...overrides,
});

const asset = (
  _id: number,
  Description: string,
  overrides: Record<string, unknown> = {},
) => ({
  _id,
  _type: 'SolarThermal',
  Code: String(_id),
  Description,
  Building: 564939,
  _Floor_description: 'R-TZ - Terraza',
  CISubset: 595444,
  ...overrides,
});

type TargetRow = Omit<PreventivePlanTarget, 'id'> & { id: string };

/** Repositorio en memoria con lo que usa el servicio. */
const planTargetsRepo = () => {
  const rows: TargetRow[] = [];
  let seq = 0;
  const add = (item: Partial<TargetRow>): TargetRow => {
    const row = {
      id: String(++seq),
      addedAt: new Date(),
      removedAt: null,
      ...item,
    } as TargetRow;
    rows.push(row);
    return row;
  };
  const repo = {
    rows,
    find: jest.fn(({ where }: { where: { configId: string } }) =>
      Promise.resolve(rows.filter((row) => row.configId === where.configId)),
    ),
    insert: jest.fn((items: Partial<TargetRow>[]) => {
      items.forEach(add);
      return Promise.resolve();
    }),
    create: (item: Partial<TargetRow>) => ({ ...item }),
    save: jest.fn((items: Partial<TargetRow>[]) =>
      Promise.resolve(items.map(add)),
    ),
    update: jest.fn(
      ({ id }: { id: { value: string[] } }, patch: Partial<TargetRow>) => {
        rows
          .filter((row) => id.value.includes(row.id))
          .forEach((row) => Object.assign(row, patch));
        return Promise.resolve();
      },
    ),
    manager: {
      transaction: (work: (manager: unknown) => Promise<void>) =>
        work({ getRepository: () => repo }),
    },
  };
  return repo;
};

/** «No ejecutado» en memoria: `find` y `findOne` solo ven los vigentes. */
const skipsRepo = () => {
  const rows: PreventiveSkip[] = [];
  let seq = 0;
  const live = (where: Partial<PreventiveSkip>) =>
    rows.filter(
      (row) =>
        row.removedAt == null &&
        row.configId === where.configId &&
        (where.id === undefined || row.id === where.id),
    );
  return {
    rows,
    find: jest.fn(({ where }: { where: Partial<PreventiveSkip> }) =>
      Promise.resolve(live(where)),
    ),
    findOne: jest.fn(({ where }: { where: Partial<PreventiveSkip> }) =>
      Promise.resolve(live(where)[0] ?? null),
    ),
    create: (item: Partial<PreventiveSkip>) => ({ ...item }),
    save: jest.fn((items: Partial<PreventiveSkip>[]) =>
      Promise.resolve(
        items.map((item) => {
          const row = {
            id: String(++seq),
            createdAt: new Date(),
            removedAt: null,
            removedBy: null,
            ...item,
          } as PreventiveSkip;
          rows.push(row);
          return row;
        }),
      ),
    ),
    update: jest.fn(
      ({ id }: { id: string }, patch: Partial<PreventiveSkip>) => {
        rows
          .filter((row) => row.id === id)
          .forEach((row) => Object.assign(row, patch));
        return Promise.resolve();
      },
    ),
  };
};

/** Puntuales en memoria. */
const oneOffsRepo = () => {
  const rows: PreventiveOneOff[] = [];
  return {
    rows,
    find: jest.fn(() => Promise.resolve(rows)),
    findOneBy: jest.fn(({ configId }: { configId: string }) =>
      Promise.resolve(rows.find((row) => row.configId === configId) ?? null),
    ),
    insert: jest.fn((item: Partial<PreventiveOneOff>) => {
      rows.push({ createdAt: new Date(), ...item } as PreventiveOneOff);
      return Promise.resolve();
    }),
  };
};

const pm = (
  _id: number,
  target: Record<string, number>,
  ProcessStatus: number,
  DueExecEndDate: string,
  ExecEndDate: string | null = null,
) => ({
  _id,
  Number: `PM.${_id}`,
  ...target,
  ProcessStatus,
  _ProcessStatus_code:
    ProcessStatus === PM_STATUS_IDS.COMPLETED
      ? 'PM-Completed'
      : 'PM-Assignment',
  PrevMaintConfig: 100,
  DueExecEndDate,
  ExecEndDate,
});

describe('PreventivePlanningService', () => {
  let gateway: Record<string, jest.Mock>;
  let preventives: { findByEquipment: jest.Mock };
  let openmaint: { getEmployees: jest.Mock };
  let testData: ReturnType<typeof createTestDataVisibilityMock>;
  let planTargets: ReturnType<typeof planTargetsRepo>;
  let skips: ReturnType<typeof skipsRepo>;
  let oneOffs: ReturnType<typeof oneOffsRepo>;
  let service: PreventivePlanningService;

  beforeEach(() => {
    // 2026-12-14 en Ecuador: primer tramo del plan (2026-11-14 a 2027-01-13).
    jest.useFakeTimers({ now: new Date('2026-12-14T15:00:00Z') });
    gateway = {
      findGroups: jest.fn().mockResolvedValue([]),
      findChecklists: jest.fn().mockResolvedValue([]),
      findChecklist: jest.fn().mockResolvedValue(null),
      findActivities: jest.fn().mockResolvedValue([]),
      findPlans: jest.fn().mockResolvedValue([]),
      findPlan: jest.fn().mockResolvedValue(plan()),
      findGroupAssets: jest
        .fn()
        .mockResolvedValue([
          asset(1, 'Colector : H5-1'),
          asset(2, 'Colector : H5-2'),
          asset(3, 'Colector : H5-3'),
        ]),
      findSpaces: jest.fn().mockResolvedValue([]),
      findTarget: jest.fn().mockResolvedValue(null),
      // Los del grupo, uno suelto de la misma clase y una bomba.
      findBuildingAssets: jest
        .fn()
        .mockResolvedValue([
          asset(1, 'Colector : H5-1'),
          asset(2, 'Colector : H5-2'),
          asset(3, 'Colector : H5-3'),
          asset(5, 'Colector suelto', { CISubset: null }),
          asset(4, 'Bomba', { _type: 'WaterPump', CISubset: null }),
        ]),
      findSystems: jest.fn().mockResolvedValue([]),
      findSystemAssetIds: jest.fn().mockResolvedValue([]),
      createCard: jest.fn(),
      updateCard: jest.fn().mockResolvedValue(undefined),
      deleteCard: jest.fn().mockResolvedValue(undefined),
      findPlanPreventives: jest.fn().mockResolvedValue([
        // Tramo 0: H5-2 hecho, H5-1 en curso (otra hora, mismo día local).
        pm(
          11,
          { Asset: 2 },
          PM_STATUS_IDS.COMPLETED,
          '2027-01-13T05:19:54Z',
          '2026-12-10T15:00:00Z',
        ),
        pm(12, { Asset: 1 }, PM_STATUS_IDS.ACCEPTANCE, '2027-01-13T05:54:17Z'),
        // Cancelado: no cuenta.
        pm(13, { Asset: 3 }, PM_STATUS_IDS.CANCELED, '2027-01-13T05:19:54Z'),
        // Tramo 1: 2027-03-13 23:00 en Ecuador.
        pm(14, { Asset: 3 }, PM_STATUS_IDS.ACCEPTANCE, '2027-03-14T04:00:00Z'),
        // De un grupo entero: sin activo, no se reparte.
        pm(15, {}, PM_STATUS_IDS.ACCEPTANCE, '2027-01-13T05:19:54Z'),
      ]),
    };
    preventives = {
      findByEquipment: jest.fn().mockResolvedValue({ data: [] }),
    };
    openmaint = { getEmployees: jest.fn().mockResolvedValue({ data: [] }) };
    testData = createTestDataVisibilityMock();
    let nextId = 1000;
    gateway.createCard.mockImplementation(() => Promise.resolve(++nextId));
    planTargets = planTargetsRepo();
    skips = skipsRepo();
    oneOffs = oneOffsRepo();
    service = new PreventivePlanningService(
      gateway as never,
      preventives as never,
      openmaint as never,
      testData as never,
      planTargets as never,
      skips as never,
      oneOffs as never,
    );
  });

  afterEach(() => jest.useRealTimers());

  describe('getCatalogs', () => {
    it('separa grupos de equipos y de espacios, y saca los equipos de las fichas de empleado', async () => {
      gateway.findGroups.mockResolvedValue([
        { _id: 1, Code: 'R-Shower', Description: 'Republica - Ducha' },
        { _id: 2, Code: 'R-Units', Description: 'República - Unidades' },
        {
          _id: 3,
          Code: 'R-CommonAreas',
          Description: 'República - Áreas comunales',
        },
      ]);
      openmaint.getEmployees.mockResolvedValue({
        data: [
          { _id: 1, Team: 20, _Team_description: 'Mantenimiento' },
          { _id: 2, Team: 20, _Team_description: 'Mantenimiento' },
          { _id: 3, Team: 10, _Team_description: 'Auxiliar operativo' },
          { _id: 4, Team: null },
        ],
      });

      const { data } = await service.getCatalogs(SID, 564939);

      expect(gateway.findGroups).toHaveBeenCalledWith(SID, 564939);
      expect(data.equipmentGroups).toEqual([
        {
          id: 1,
          code: 'R-Shower',
          name: 'Republica - Ducha',
          targetType: 'asset',
        },
      ]);
      expect(data.spaceGroups.map((group) => group.targetType)).toEqual([
        'common_area',
        'unit',
      ]);
      expect(data.teams).toEqual([
        { id: 10, name: 'Auxiliar operativo' },
        { id: 20, name: 'Mantenimiento' },
      ]);
      expect(data.activityTypes.map((type) => type.kind)).toEqual([
        'posneg',
        'flag',
        'text',
        'number',
      ]);
    });

    it('un edificio de prueba no existe para quien no ve datos de prueba', async () => {
      testData.isHiddenSite.mockResolvedValue(true);

      await expect(service.getCatalogs(SID, 1456213)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(gateway.findGroups).not.toHaveBeenCalled();
    });
  });

  describe('checklists', () => {
    it('cuenta las actividades de cada checklist', async () => {
      gateway.findChecklists.mockResolvedValue([
        { _id: 7, Description: 'Colectores' },
        { _id: 8, Description: 'Bombas' },
      ]);
      gateway.findActivities.mockResolvedValue([
        { _id: 1, PrevMaintDef: 7 },
        { _id: 2, PrevMaintDef: 7 },
        { _id: 3, PrevMaintDef: 99 },
      ]);

      const { data } = await service.listChecklists(SID);

      expect(data).toEqual([
        { id: 8, name: 'Bombas', activityCount: 0 },
        { id: 7, name: 'Colectores', activityCount: 2 },
      ]);
    });

    it('devuelve las actividades en orden con su tipo', async () => {
      gateway.findChecklist.mockResolvedValue({ _id: 7, Description: 'X' });
      gateway.findActivities.mockResolvedValue([
        {
          _id: 2,
          Description: 'Presión',
          ExecOrder: 2,
          Type: CHECKLIST_FIELD_TYPES.NUMBER,
        },
        {
          _id: 1,
          Description: 'Limpieza',
          ExecOrder: 1,
          Type: CHECKLIST_FIELD_TYPES.POS_NEG,
        },
      ]);

      const { data } = await service.getChecklist(SID, 7);

      expect(gateway.findActivities).toHaveBeenCalledWith(SID, 7);
      expect(data.activities.map((a) => [a.order, a.name, a.kind])).toEqual([
        [1, 'Limpieza', 'posneg'],
        [2, 'Presión', 'number'],
      ]);
    });

    it('404 si el checklist no existe', async () => {
      await expect(service.getChecklist(SID, 7)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('listPlans', () => {
    it('lista solo los inactivos, cuenta los activos y da el avance del tramo actual', async () => {
      gateway.findPlans.mockResolvedValue([
        plan(),
        plan({ _id: 200, Name: 'Activo', Active: true }),
      ]);

      const { data, meta } = await service.listPlans(SID, 564939);

      expect(gateway.findPlans).toHaveBeenCalledWith(SID, 564939);
      expect(meta).toEqual({ total: 1, activePlans: 1, overdue: 0 });
      expect(data[0]).toMatchObject({
        id: 100,
        name: 'Colectores',
        group: { id: 595444, targetType: 'asset' },
        frequency: { every: 2, unit: 'months' },
        startDate: '2026-11-14',
        endDate: '2027-06-13',
        periodCount: 3,
        keepsManual: true,
        currentPeriod: {
          index: 0,
          start: '2026-11-14',
          end: '2027-01-13',
          isCurrent: true,
          progress: { done: 1, in_progress: 1, pending: 1, total: 3 },
        },
      });
    });

    it('cuenta un vencido del tramo cerrado mientras siga pendiente en el actual', async () => {
      // Tramo 1 en curso; en el 0, H5-3 quedó vencido (su preventivo se canceló).
      jest.setSystemTime(new Date('2027-02-01T15:00:00Z'));
      gateway.findPlans.mockResolvedValue([plan()]);
      const all = (await gateway.findPlanPreventives()) as { _id: number }[];
      gateway.findPlanPreventives.mockResolvedValue(
        all.filter((card) => card._id !== 14),
      );

      const pending = await service.listPlans(SID);

      expect(pending.data[0].overdue).toMatchObject({
        count: 1,
        period: { index: 0, end: '2027-01-13' },
      });
      expect(pending.meta.overdue).toBe(1);

      // Con su preventivo del tramo actual ya creado, deja de contar.
      gateway.findPlanPreventives.mockResolvedValue(all);
      const attended = await service.listPlans(SID);
      expect(attended.data[0].overdue).toMatchObject({ count: 0 });
    });

    it('un plan terminado cuenta los vencidos de su último tramo', async () => {
      jest.setSystemTime(new Date('2027-07-01T15:00:00Z'));
      gateway.findPlans.mockResolvedValue([plan()]);

      const { data, meta } = await service.listPlans(SID);

      expect(data[0].currentPeriod).toBeNull();
      expect(data[0].overdue).toMatchObject({
        count: 3,
        period: { index: 2, end: '2027-06-13' },
      });
      expect(meta.overdue).toBe(3);
    });

    it('un plan sin tramo en curso no consulta su avance', async () => {
      gateway.findPlans.mockResolvedValue([
        plan({ FirstDueExecDate: '2027-06-01T05:00:00Z' }),
      ]);

      const { data } = await service.listPlans(SID);

      expect(data[0].currentPeriod).toBeNull();
      expect(gateway.findPlanPreventives).not.toHaveBeenCalled();
    });
  });

  describe('getPlan', () => {
    it('da cada tramo con su avance', async () => {
      const { data } = await service.getPlan(SID, 100);

      expect(
        data.periods.map((p) => [p.start, p.end, p.progress.in_progress]),
      ).toEqual([
        ['2026-11-14', '2027-01-13', 1],
        ['2027-01-14', '2027-03-13', 1],
        ['2027-03-14', '2027-06-13', 0],
      ]);
    });

    it('un plan activo, o de un edificio de prueba, no se encuentra', async () => {
      gateway.findPlan.mockResolvedValue(plan({ Active: true }));
      await expect(service.getPlan(SID, 100)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      gateway.findPlan.mockResolvedValue(plan());
      testData.filterCards.mockResolvedValue([]);
      await expect(service.getPlan(SID, 100)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('getPlanTargets', () => {
    it('por defecto usa el tramo actual y da el estado de cada activo', async () => {
      const { data } = await service.getPlanTargets(SID, 100);

      expect(gateway.findGroupAssets).toHaveBeenCalledWith(SID, 595444);
      expect(data.period).toMatchObject({ index: 0, isCurrent: true });
      expect(data.summary).toMatchObject({
        done: 1,
        in_progress: 1,
        pending: 1,
      });
      expect(
        data.targets.map((t) => [t.name, t.status, t.preventive?.id ?? null]),
      ).toEqual([
        ['Colector : H5-1', 'in_progress', 12],
        ['Colector : H5-2', 'done', 11],
        ['Colector : H5-3', 'pending', null],
      ]);
    });

    it('un tramo pasado sin preventivo completado queda vencido', async () => {
      jest.setSystemTime(new Date('2027-02-01T15:00:00Z'));

      const { data } = await service.getPlanTargets(SID, 100, 0);

      expect(data.period).toMatchObject({ index: 0, hasEnded: true });
      expect(data.targets.map((t) => t.status)).toEqual([
        'in_progress',
        'done',
        'overdue',
      ]);
    });

    it('un plan de unidades lista las del edificio', async () => {
      gateway.findPlan.mockResolvedValue(
        plan({ CISubset: 13472747, _CISubset_code: 'R-Units' }),
      );
      gateway.findSpaces.mockResolvedValue([
        { _id: 654953, Code: 'R305', Description: 'R305 - Estudio 05' },
      ]);
      gateway.findPlanPreventives.mockResolvedValue([
        pm(
          16,
          { Unit: 654953 },
          PM_STATUS_IDS.ACCEPTANCE,
          '2027-01-13T05:00:00Z',
        ),
      ]);

      const { data } = await service.getPlanTargets(SID, 100);

      expect(gateway.findSpaces).toHaveBeenCalledWith(SID, 'unit', 564939);
      expect(data.targets).toEqual([
        expect.objectContaining({
          type: 'unit',
          id: 654953,
          status: 'in_progress',
        }),
      ]);
    });

    it('404 si el tramo no existe', async () => {
      await expect(service.getPlanTargets(SID, 100, 9)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('preventivo puntual', () => {
    const markOneOff = (configId: string) =>
      oneOffs.rows.push({
        configId,
        createdBy: 'supervisor',
        createdAt: new Date('2026-12-14T15:00:00Z'),
      });

    it('la lista de planes no lo muestra ni lo cuenta como activo', async () => {
      markOneOff('100');
      gateway.findPlans.mockResolvedValue([plan()]);

      const { data, meta } = await service.listPlans(SID, 564939);

      expect(data).toEqual([]);
      expect(meta).toEqual({ total: 0, activePlans: 0, overdue: 0 });
    });

    it('el detalle dice que es puntual', async () => {
      markOneOff('100');

      const { data } = await service.getPlan(SID, 100);

      expect(data.isOneOff).toBe(true);
    });

    it('409 al editarlo como plan', async () => {
      markOneOff('100');

      await expect(
        service.updatePlan(SID, 100, { name: 'Otro' }),
      ).rejects.toThrow('Un preventivo puntual no se edita');
      expect(gateway.updateCard).not.toHaveBeenCalled();
    });

    it('lista los abiertos con su avance; uno ya hecho no sale', async () => {
      markOneOff('100');
      markOneOff('400');
      gateway.findPlans.mockResolvedValue([
        plan(),
        plan({ _id: 400, Name: 'Ya revisado' }),
        plan({ _id: 300, Name: 'Plan normal' }),
      ]);
      const base = gateway.findPlanPreventives.getMockImplementation() as (
        ...args: unknown[]
      ) => Promise<unknown>;
      gateway.findPlanPreventives.mockImplementation(
        (sid: string, id: number) =>
          id === 400
            ? Promise.resolve(
                [1, 2, 3].map((asset) =>
                  pm(
                    20 + asset,
                    { Asset: asset },
                    PM_STATUS_IDS.COMPLETED,
                    '2027-01-13T05:19:54Z',
                    '2026-12-10T15:00:00Z',
                  ),
                ),
              )
            : base(sid, id),
      );

      const { data, meta } = await service.listOneOffs(SID, 564939);

      expect(meta).toEqual({ total: 1 });
      expect(data[0]).toMatchObject({
        id: 100,
        name: 'Colectores',
        period: { index: 0, end: '2027-01-13' },
        progress: { done: 1, in_progress: 1, pending: 1 },
        createdBy: 'supervisor',
      });
    });
  });

  describe('no ejecutado', () => {
    const mark = (targetIds: number[], extra: Record<string, unknown> = {}) =>
      service.markNotExecuted(
        SID,
        100,
        {
          period: 0,
          targets: targetIds.map((id) => ({ type: 'asset', id })),
          reason: 'occupied',
          ...extra,
        } as never,
        'supervisor',
      );
    const statusOf = async (id: number) =>
      (await service.getPlanTargets(SID, 100, 0)).data.targets.find(
        (target) => target.id === id,
      );

    it('marca un pendiente y la lista lo muestra con su motivo', async () => {
      const { data } = await mark([3, 3]);

      expect(data).toEqual([
        expect.objectContaining({
          targetId: 3,
          periodEnd: '2027-01-13',
          reason: 'occupied',
          createdBy: 'supervisor',
        }),
      ]);
      expect(await statusOf(3)).toMatchObject({
        status: 'not_executed',
        skip: { reason: 'occupied', notes: null },
      });
      const { data: plan } = await service.getPlan(SID, 100);
      expect(plan.periods[0].progress).toMatchObject({
        not_executed: 1,
        pending: 0,
      });
    });

    it('409 con lo realizado o en curso, sin guardar nada', async () => {
      await expect(mark([3, 1, 2])).rejects.toThrow(
        'Ya están realizados, en curso o marcados: 1, 2',
      );
      expect(skips.rows).toHaveLength(0);
    });

    it('409 si ya está marcado', async () => {
      await mark([3]);
      await expect(mark([3])).rejects.toBeInstanceOf(ConflictException);
    });

    it('400 con «otro» sin observación y con un activo fuera de la lista', async () => {
      await expect(mark([3], { reason: 'other' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(mark([9])).rejects.toThrow(
        'No están en la lista del plan para ese tramo: 9',
      );
    });

    it('un preventivo creado después pesa más que la marca', async () => {
      await mark([3]);
      gateway.findPlanPreventives.mockResolvedValue([
        pm(17, { Asset: 3 }, PM_STATUS_IDS.ACCEPTANCE, '2027-01-13T05:00:00Z'),
      ]);

      expect(await statusOf(3)).toMatchObject({
        status: 'in_progress',
        skip: null,
      });
    });

    it('deshacer lo devuelve a pendiente y una segunda vez da 404', async () => {
      const { data } = await mark([3]);

      await service.undoNotExecuted(SID, 100, data[0].id, 'supervisor');

      expect(await statusOf(3)).toMatchObject({
        status: 'pending',
        skip: null,
      });
      expect(skips.rows[0]).toMatchObject({ removedBy: 'supervisor' });
      await expect(
        service.undoNotExecuted(SID, 100, data[0].id, 'supervisor'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getTargetHistory', () => {
    it('un activo incluye los preventivos de su grupo entero y la última vez que se hizo', async () => {
      gateway.findTarget.mockResolvedValue(asset(2, 'Colector : H5-2'));
      preventives.findByEquipment.mockResolvedValue({
        data: [
          pm(
            11,
            { Asset: 2 },
            PM_STATUS_IDS.COMPLETED,
            '2027-01-13T05:19:54Z',
            '2026-12-10T15:00:00Z',
          ),
          pm(
            9,
            {},
            PM_STATUS_IDS.COMPLETED,
            '2026-09-13T05:00:00Z',
            '2026-09-01T15:00:00Z',
          ),
        ],
      });

      const { data, meta } = await service.getTargetHistory(
        SID,
        'asset',
        2,
        20,
      );

      expect(gateway.findTarget).toHaveBeenCalledWith(SID, 'asset', 2);
      expect(preventives.findByEquipment).toHaveBeenCalledWith(SID, {
        equipmentAttr: 'Asset',
        equipmentId: 2,
        wholeGroupId: 595444,
        limit: 20,
        offset: 0,
      });
      expect(data.lastDoneAt).toBe('2026-12-10T15:00:00Z');
      expect(data.preventives[0]).toMatchObject({
        id: 11,
        status: 'Completed',
      });
      expect(meta.total).toBe(2);
    });

    it('un área común busca por CommonArea y sin grupo', async () => {
      gateway.findTarget.mockResolvedValue({ _id: 5, Description: 'BBQ' });

      await service.getTargetHistory(SID, 'common-area', 5, 10);

      expect(preventives.findByEquipment).toHaveBeenCalledWith(
        SID,
        expect.objectContaining({
          equipmentAttr: 'CommonArea',
          wholeGroupId: null,
        }),
      );
    });

    it('400 con un tipo desconocido y 404 si no existe', async () => {
      await expect(
        service.getTargetHistory(SID, 'room', 5, 10),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.getTargetHistory(SID, 'unit', 5, 10),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('errores de openMAINT', () => {
    it('un 401 es sesión caducada y el resto, 502', async () => {
      gateway.findPlans.mockRejectedValueOnce({ response: { status: 401 } });
      await expect(service.listPlans(SID)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      gateway.findPlans.mockRejectedValueOnce(new Error('caído'));
      await expect(service.listPlans(SID)).rejects.toBeInstanceOf(
        BadGatewayException,
      );
    });
  });

  describe('getCatalogs con sistemas', () => {
    it('da los activos del edificio con su grupo y su sistema', async () => {
      gateway.findSystems.mockResolvedValue([
        {
          _id: 70,
          _type: 'SistemaDeAgua',
          Code: 'SSAP',
          Description: 'Agua potable',
        },
      ]);
      gateway.findSystemAssetIds.mockResolvedValue([4, 999]);

      const { data } = await service.getCatalogs(SID, 564939);

      expect(data.systems).toEqual([
        {
          id: 70,
          code: 'SSAP',
          name: 'Agua potable',
          className: 'SistemaDeAgua',
          assetIds: [4],
        },
      ]);
      expect(data.assets.find((item) => item.id === 4)).toEqual(
        expect.objectContaining({
          className: 'WaterPump',
          groupId: null,
          systemId: 70,
        }),
      );
      expect(data.assets.find((item) => item.id === 1)?.systemId).toBeNull();
      expect(gateway.findSystemAssetIds).toHaveBeenCalledWith(
        SID,
        expect.objectContaining({ _id: 70, _type: 'SistemaDeAgua' }),
      );
    });
  });

  describe('createChecklist', () => {
    const dto = {
      name: 'Bombas',
      activities: [
        { name: 'Presión', kind: 'number' as const },
        { name: 'Fugas', kind: 'posneg' as const },
      ],
    };

    it('crea la cabecera y las actividades en orden', async () => {
      gateway.findChecklist.mockResolvedValue({
        _id: 1001,
        Description: 'Bombas',
      });

      await service.createChecklist(SID, dto);

      expect(gateway.createCard.mock.calls).toEqual([
        [SID, PREV_MAINT_DEF_CLASS, { Description: 'Bombas' }],
        [
          SID,
          PREV_MAINT_TASK_CLASS,
          {
            PrevMaintDef: 1001,
            Description: 'Presión',
            ExecOrder: 1,
            Type: CHECKLIST_FIELD_TYPES.NUMBER,
          },
        ],
        [
          SID,
          PREV_MAINT_TASK_CLASS,
          {
            PrevMaintDef: 1001,
            Description: 'Fugas',
            ExecOrder: 2,
            Type: CHECKLIST_FIELD_TYPES.POS_NEG,
          },
        ],
      ]);
    });

    it('si una actividad falla, borra lo creado del último al primero', async () => {
      gateway.createCard
        .mockResolvedValueOnce(1001)
        .mockResolvedValueOnce(1002)
        .mockRejectedValueOnce(new Error('caído'));

      await expect(service.createChecklist(SID, dto)).rejects.toBeInstanceOf(
        BadGatewayException,
      );
      expect(gateway.deleteCard.mock.calls).toEqual([
        [SID, PREV_MAINT_TASK_CLASS, 1002],
        [SID, PREV_MAINT_DEF_CLASS, 1001],
      ]);
    });
  });

  describe('updateChecklist', () => {
    beforeEach(() => {
      gateway.findChecklist.mockResolvedValue({
        _id: 7,
        Description: 'Bombas',
      });
      gateway.findActivities.mockResolvedValue([
        {
          _id: 10,
          Description: 'Presión',
          ExecOrder: 1,
          Type: CHECKLIST_FIELD_TYPES.NUMBER,
        },
        {
          _id: 11,
          Description: 'Fugas',
          ExecOrder: 2,
          Type: CHECKLIST_FIELD_TYPES.POS_NEG,
        },
      ]);
    });

    it('cambia, crea y borra según la lista completa', async () => {
      await service.updateChecklist(SID, 7, {
        name: 'Bombas',
        activities: [
          { id: 11, name: 'Fugas', kind: 'posneg' },
          { name: 'Ruido', kind: 'text' },
        ],
      });

      expect(gateway.updateCard.mock.calls).toEqual([
        [
          SID,
          PREV_MAINT_TASK_CLASS,
          11,
          {
            Description: 'Fugas',
            Type: CHECKLIST_FIELD_TYPES.POS_NEG,
            ExecOrder: 1,
          },
        ],
      ]);
      expect(gateway.createCard).toHaveBeenCalledWith(
        SID,
        PREV_MAINT_TASK_CLASS,
        {
          PrevMaintDef: 7,
          Description: 'Ruido',
          ExecOrder: 2,
          Type: CHECKLIST_FIELD_TYPES.TEXT,
        },
      );
      expect(gateway.deleteCard.mock.calls).toEqual([
        [SID, PREV_MAINT_TASK_CLASS, 10],
      ]);
    });

    it('sin tipo, una actividad existente conserva el suyo (p. ej., fecha)', async () => {
      gateway.findActivities.mockResolvedValue([
        { _id: 12, Description: 'Fecha de revisión', ExecOrder: 1, Type: 999 },
      ]);

      await service.updateChecklist(SID, 7, {
        activities: [
          { name: 'Inicio', kind: 'flag' },
          { id: 12, name: 'Fecha de revisión' },
        ],
      });

      expect(gateway.updateCard).toHaveBeenCalledWith(
        SID,
        PREV_MAINT_TASK_CLASS,
        12,
        { Description: 'Fecha de revisión', Type: 999, ExecOrder: 2 },
      );
    });

    it('400 con una actividad nueva sin tipo, sin escribir nada', async () => {
      await expect(
        service.updateChecklist(SID, 7, {
          activities: [{ name: 'Sin tipo' }],
        }),
      ).rejects.toThrow('Elige el tipo de respuesta');
      expect(gateway.createCard).not.toHaveBeenCalled();
    });

    it('400 con una actividad de otro checklist, sin escribir nada', async () => {
      await expect(
        service.updateChecklist(SID, 7, {
          activities: [{ id: 99, name: 'Ajena', kind: 'text' }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(gateway.createCard).not.toHaveBeenCalled();
      expect(gateway.updateCard).not.toHaveBeenCalled();
    });
  });

  describe('createPlan', () => {
    const dto = (overrides: Record<string, unknown> = {}) => ({
      name: 'Colectores',
      siteId: 564939,
      groupId: 595444,
      checklistId: 7,
      teamId: 2397132,
      frequency: { every: 2, unit: 'months' as const },
      firstDueDate: '2027-01-31',
      endDate: null,
      targets: [
        { type: 'asset' as const, id: 1 },
        { type: 'asset' as const, id: 5 },
      ],
      ...overrides,
    });

    beforeEach(() => {
      gateway.findGroups.mockResolvedValue([
        { _id: 595444, Code: 'R-SolarThermal' },
        { _id: 2, Code: 'R-Units' },
      ]);
      gateway.findChecklist.mockResolvedValue({
        _id: 7,
        Description: 'Colectores',
      });
    });

    it('con quien lo crea, lo marca como puntual', async () => {
      await service.createPlan(SID, dto(), 'supervisor');

      expect(oneOffs.rows).toEqual([
        expect.objectContaining({ configId: '1001', createdBy: 'supervisor' }),
      ]);
    });

    it('crea el plan inactivo en KeepManual y guarda su lista, aunque un activo no sea del grupo', async () => {
      await service.createPlan(SID, dto());

      expect(gateway.createCard).toHaveBeenCalledWith(
        SID,
        PREV_MAINT_CONFIG_CLASS,
        {
          Name: 'Colectores',
          Active: false,
          ModifyAction: MODIFY_ACTION_KEEP_MANUAL,
          Site: 564939,
          CISubset: 595444,
          PrevMaintDef: 7,
          Team: 2397132,
          Forewarn: 0,
          Duration: 1,
          Frequency: 2,
          FrequencyUM: FREQUENCY_UNIT_IDS.MONTHS,
          FirstDueExecDate: '2027-01-31T12:00:00-05:00',
          EndValidityDate: null,
        },
      );
      expect(
        planTargets.rows.map((row) => [
          row.configId,
          row.targetType,
          row.targetId,
        ]),
      ).toEqual([
        ['1001', 'asset', '1'],
        ['1001', 'asset', '5'],
      ]);
    });

    it('400 si mezcla clases de activo, o si el tipo no es el del grupo', async () => {
      await expect(
        service.createPlan(
          SID,
          dto({
            targets: [
              { type: 'asset', id: 1 },
              { type: 'asset', id: 4 },
            ],
          }),
        ),
      ).rejects.toThrow('mismo tipo');
      await expect(
        service.createPlan(SID, dto({ targets: [{ type: 'unit', id: 1 }] })),
      ).rejects.toThrow('solo admite activos');
      await expect(
        service.createPlan(SID, dto({ targets: [{ type: 'asset', id: 404 }] })),
      ).rejects.toThrow('404');
      expect(gateway.createCard).not.toHaveBeenCalled();
    });

    it('400 si la fecha de fin es anterior al primer tramo', async () => {
      await expect(
        service.createPlan(SID, dto({ endDate: '2027-01-01' })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('si no se guarda la lista, borra el plan', async () => {
      planTargets.insert.mockRejectedValueOnce(new Error('db caída'));

      await expect(service.createPlan(SID, dto())).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      expect(gateway.deleteCard).toHaveBeenCalledWith(
        SID,
        PREV_MAINT_CONFIG_CLASS,
        1001,
      );
    });
  });

  describe('updatePlan', () => {
    it('con preventivos, no cambia la frecuencia ni acorta el fin', async () => {
      await expect(
        service.updatePlan(SID, 100, {
          frequency: { every: 1, unit: 'months' },
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        service.updatePlan(SID, 100, { endDate: '2027-05-31' }),
      ).rejects.toThrow('solo se puede alargar');
      expect(gateway.updateCard).not.toHaveBeenCalled();
    });

    it('con preventivos, cambia nombre y equipo, y alarga el fin', async () => {
      await service.updatePlan(SID, 100, {
        name: 'Colectores H5',
        teamId: 9,
        endDate: '2027-12-31',
      });

      expect(gateway.updateCard).toHaveBeenCalledWith(
        SID,
        PREV_MAINT_CONFIG_CLASS,
        100,
        {
          Name: 'Colectores H5',
          Team: 9,
          Frequency: 2,
          FrequencyUM: FREQUENCY_UNIT_IDS.MONTHS,
          FirstDueExecDate: '2027-01-13T12:00:00-05:00',
          EndValidityDate: '2027-12-31T12:00:00-05:00',
        },
      );
    });

    it('409 si el plan no está en KeepManual', async () => {
      gateway.findPlan.mockResolvedValue(plan({ ModifyAction: 1 }));
      await expect(
        service.updatePlan(SID, 100, { name: 'X' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('un plan que cubría su grupo pasa a lista: lo previo vale desde siempre', async () => {
      await service.updatePlan(SID, 100, {
        targets: [
          { type: 'asset', id: 1 },
          { type: 'asset', id: 2 },
          { type: 'asset', id: 5 },
        ],
      });

      const byTarget = new Map(
        planTargets.rows.map((row) => [row.targetId, row]),
      );
      expect([...byTarget.keys()].sort()).toEqual(['1', '2', '3', '5']);
      expect(byTarget.get('1')?.addedAt).toEqual(new Date(0));
      expect(byTarget.get('3')?.removedAt).toBeInstanceOf(Date);
      expect(byTarget.get('5')?.removedAt).toBeNull();
    });
  });

  describe('getPlanTargets con lista', () => {
    it('cuenta cada activo en los tramos en que estuvo en la lista', async () => {
      planTargets.rows.push(
        {
          id: '1',
          configId: '100',
          targetType: 'asset',
          targetId: '1',
          addedAt: new Date(0),
          removedAt: null,
        },
        // Quitado hoy: aún cuenta en el tramo actual.
        {
          id: '2',
          configId: '100',
          targetType: 'asset',
          targetId: '3',
          addedAt: new Date(0),
          removedAt: new Date('2026-12-14T15:00:00Z'),
        },
        // Agregado en el segundo tramo.
        {
          id: '3',
          configId: '100',
          targetType: 'asset',
          targetId: '5',
          addedAt: new Date('2027-02-01T15:00:00Z'),
          removedAt: null,
        },
      );

      const current = await service.getPlanTargets(SID, 100, 0);
      const next = await service.getPlanTargets(SID, 100, 1);

      expect(current.data.targets.map((target) => target.id).sort()).toEqual([
        1, 3,
      ]);
      expect(next.data.targets.map((target) => target.id).sort()).toEqual([
        1, 5,
      ]);
      expect(gateway.findGroupAssets).not.toHaveBeenCalled();
    });
  });
});
