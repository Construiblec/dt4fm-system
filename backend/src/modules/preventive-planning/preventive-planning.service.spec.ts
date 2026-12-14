import {
  BadGatewayException,
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createTestDataVisibilityMock } from '../../../test/mocks/gateways.mock';
import { CHECKLIST_FIELD_TYPES } from '../preventive-maintenance/constants/checklist.constants';
import {
  FREQUENCY_UNIT_IDS,
  MODIFY_ACTION_KEEP_MANUAL,
  PM_STATUS_IDS,
} from '../preventive-maintenance/constants/preventive-maint.constants';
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

const asset = (_id: number, Description: string) => ({
  _id,
  Code: String(_id),
  Description,
  Building: 564939,
  _Floor_description: 'R-TZ - Terraza',
  CISubset: 595444,
});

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
    service = new PreventivePlanningService(
      gateway as never,
      preventives as never,
      openmaint as never,
      testData as never,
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
      expect(meta).toEqual({ total: 1, activePlans: 1 });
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
});
