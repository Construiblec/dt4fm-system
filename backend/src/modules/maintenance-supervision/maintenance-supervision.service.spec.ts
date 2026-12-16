import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CM_STATUS_IDS,
  type CmStatusId,
} from './constants/corrective-maint.constants';
import { PM_STATUS_IDS } from '../preventive-maintenance/constants/preventive-maint.constants';
import { createTestDataVisibilityMock } from '../../../test/mocks/gateways.mock';
import { MaintenanceSupervisionService } from './maintenance-supervision.service';

const employee = (
  id: number,
  team: number | null,
  type = 'InternalEmployee',
) => ({
  _id: id,
  _type: type,
  Description: `E${id}`,
  Team: team,
  _Team_description: team === null ? null : `Equipo ${team}`,
});

const EMPLOYEES = [
  employee(1, 501),
  employee(2, 502),
  employee(3, null),
  employee(4, 501, 'SupplierEmployee'),
  employee(5, 501, 'CustomerEmployee'),
];

describe('MaintenanceSupervisionService (asignación)', () => {
  const corrective = {
    findWithTasklist: jest.fn(),
    findById: jest.fn(),
    advance: jest.fn(),
    saveFields: jest.fn(),
  };
  const preventive = {
    findWithTasklist: jest.fn(),
    findById: jest.fn(),
    advance: jest.fn(),
    saveFields: jest.fn(),
  };
  const openmaint = { getEmployees: jest.fn() };
  const checklist = { getChecklist: jest.fn() };
  const pushDispatch = {
    notifyCorrectiveAssigned: jest.fn(),
    notifyPreventiveAssigned: jest.fn(),
  };
  const testData = createTestDataVisibilityMock();
  const categories = {
    list: jest.fn().mockResolvedValue([
      { id: 10, code: 'MNT' },
      { id: 20, code: 'LIM' },
    ]),
    resolve: jest.fn().mockResolvedValue({
      category: { id: 10 },
      subcategory: { id: 11, name: 'Agua', isOther: false },
    }),
  };
  let service: MaintenanceSupervisionService;

  const cmCard = (status: CmStatusId, over: Record<string, unknown> = {}) => ({
    _id: 100,
    ProcessStatus: status,
    Priority: 1,
    Category: 10,
    Subcategory: 11,
    ExpExecStartDate: '2026-12-10T15:00:00Z',
    ExecStartDate: null,
    Team: null,
    Assignee: null,
    _tasklist: [{ _id: 'act-1' }],
    ...over,
  });

  const useCorrective = (status: CmStatusId, over = {}) => {
    const card = cmCard(status, over);
    corrective.findWithTasklist.mockResolvedValue({ data: card });
    // Tras el avance la fuente deja el correctivo en ejecución.
    corrective.findById.mockResolvedValue({
      data: { ...card, ProcessStatus: CM_STATUS_IDS.EXECUTION },
    });
  };

  const teamWritten = (call: jest.Mock) =>
    ((call.mock.calls as unknown[][])[0][2] as { fields: { Team?: number } })
      .fields.Team;

  beforeEach(() => {
    jest.clearAllMocks();
    openmaint.getEmployees.mockResolvedValue({ data: EMPLOYEES });
    corrective.advance.mockResolvedValue({});
    corrective.saveFields.mockResolvedValue({});
    preventive.advance.mockResolvedValue({});
    service = new MaintenanceSupervisionService(
      corrective as never,
      preventive as never,
      openmaint as never,
      pushDispatch as never,
      {} as never,
      categories as never,
      testData as never,
      checklist as never,
    );
  });

  describe('getDetail de un preventivo', () => {
    const pmCard = {
      _id: 200,
      ProcessStatus: PM_STATUS_IDS.EXECUTION,
      CISubset: 77,
      _CISubset_description: 'I-Shower',
      PrevMaintConfig: 28,
      _PrevMaintConfig_description: 'PMC.0028',
      Register: null,
    };

    beforeEach(() => {
      preventive.findById.mockResolvedValue({ data: pmCard });
    });

    it('trae equipo, plan y la lista de operación con valores legibles', async () => {
      checklist.getChecklist.mockResolvedValue([
        {
          order: 1,
          label: 'Revisar presión',
          kind: 'posneg',
          value: 5,
          isResolved: true,
          equipment: 'Ducha 101',
          ci: 501,
          options: [{ id: '5', label: 'Positivo' }],
        },
      ]);

      const { data } = await service.getDetail('sid', 'preventive', 200);

      expect(data).toMatchObject({
        asset: { id: 77, name: 'I-Shower' },
        plan: { id: 28, name: 'PMC.0028' },
        log: [],
        checklist: [{ value: 'Positivo', ci: 501, equipment: 'Ducha 101' }],
      });
    });

    it('si la lista falla, el detalle sale sin ella', async () => {
      checklist.getChecklist.mockRejectedValue(new Error('boom'));

      const { data } = await service.getDetail('sid', 'preventive', 200);

      expect(data).toMatchObject({ checklist: null });
    });
  });

  describe('listAssignees', () => {
    it('excluye proveedores y clientes', async () => {
      const { data, meta } = await service.listAssignees('sid');
      expect(data.map((e) => e.id)).toEqual([1, 2, 3]);
      expect(meta.supplierIds).toEqual([4, 5]);
    });

    it.each([
      [undefined, 'maintenance'],
      [10, 'maintenance'],
      [20, 'cleaning'],
    ])('con la categoría %s pide el área %s', async (categoryId, area) => {
      await service.listAssignees('sid', undefined, categoryId);
      expect(testData.filterByArea.mock.calls[0][1]).toBe(area);
    });
  });

  describe('assignCorrective', () => {
    beforeEach(() => useCorrective(CM_STATUS_IDS.ASSIGNMENT));

    it.each([4, 5])(
      '409 si el destino %i es proveedor o cliente',
      async (id) => {
        await expect(
          service.assignCorrective('sid', 100, { assigneeId: id }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(corrective.advance).not.toHaveBeenCalled();
      },
    );

    it('400 si el responsable no es del área', async () => {
      testData.filterByArea.mockResolvedValueOnce([]);
      await expect(
        service.assignCorrective('sid', 100, { assigneeId: 1 }),
      ).rejects.toThrow('equipo de mantenimiento');
      expect(corrective.advance).not.toHaveBeenCalled();
    });

    it('404 si el empleado no existe', async () => {
      await expect(
        service.assignCorrective('sid', 100, { assigneeId: 99 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('400 si el teamId no existe entre los equipos', async () => {
      await expect(
        service.assignCorrective('sid', 100, { assigneeId: 1, teamId: 999 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(corrective.advance).not.toHaveBeenCalled();
    });

    it('409 si lo atiende un proveedor', async () => {
      useCorrective(CM_STATUS_IDS.ASSIGNMENT, { Assignee: 4 });
      await expect(
        service.assignCorrective('sid', 100, { assigneeId: 1 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('sin teamId y sin equipo en la orden, escribe el del empleado', async () => {
      await service.assignCorrective('sid', 100, { assigneeId: 2 });
      expect(teamWritten(corrective.advance)).toBe(502);
    });

    it('sin teamId, el equipo de la orden pasa al del responsable', async () => {
      useCorrective(CM_STATUS_IDS.ASSIGNMENT, { Team: 501 });
      await service.assignCorrective('sid', 100, { assigneeId: 2 });
      expect(teamWritten(corrective.advance)).toBe(502);
    });

    it('un teamId explícito gana', async () => {
      useCorrective(CM_STATUS_IDS.ASSIGNMENT, { Team: 501 });
      await service.assignCorrective('sid', 100, {
        assigneeId: 2,
        teamId: 501,
      });
      expect(teamWritten(corrective.advance)).toBe(501);
    });
  });

  describe('assignPreventive', () => {
    beforeEach(() => {
      preventive.findWithTasklist.mockResolvedValue({
        data: {
          _id: 200,
          ProcessStatus: PM_STATUS_IDS.PLANNING,
          _tasklist: [{ _id: 'act-2' }],
        },
      });
      preventive.findById.mockResolvedValue({
        data: { _id: 200, ProcessStatus: PM_STATUS_IDS.ACCEPTANCE },
      });
    });

    it.each([4, 5])(
      '409 si el destino %i es proveedor o cliente',
      async (id) => {
        await expect(
          service.assignPreventive('sid', 200, { assigneeId: id }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(preventive.advance).not.toHaveBeenCalled();
      },
    );

    it('asigna a un empleado de otro equipo', async () => {
      await service.assignPreventive('sid', 200, { assigneeId: 2 });
      expect(preventive.advance).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateAssignee', () => {
    it('409 si el destino es proveedor o cliente', async () => {
      for (const id of [4, 5]) {
        await expect(
          service.updateAssignee('sid', 'corrective', 100, id),
        ).rejects.toBeInstanceOf(ConflictException);
      }
    });

    it('400 si el teamId no existe', async () => {
      useCorrective(CM_STATUS_IDS.MANAGEMENT);
      await expect(
        service.updateAssignee('sid', 'corrective', 100, 1, 999),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(corrective.saveFields).not.toHaveBeenCalled();
    });

    it('409 si lo atiende un proveedor', async () => {
      useCorrective(CM_STATUS_IDS.MANAGEMENT, { Assignee: 4 });
      await expect(
        service.updateAssignee('sid', 'corrective', 100, 1),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('en gestión sin equipo en la orden escribe el del empleado', async () => {
      useCorrective(CM_STATUS_IDS.MANAGEMENT);
      await service.updateAssignee('sid', 'corrective', 100, 2);
      expect(teamWritten(corrective.saveFields)).toBe(502);
    });

    it('el equipo sigue al responsable, salvo teamId explícito', async () => {
      useCorrective(CM_STATUS_IDS.MANAGEMENT, { Team: 501 });
      await service.updateAssignee('sid', 'corrective', 100, 2);
      expect(teamWritten(corrective.saveFields)).toBe(502);

      corrective.saveFields.mockClear();
      await service.updateAssignee('sid', 'corrective', 100, 2, 501);
      expect(teamWritten(corrective.saveFields)).toBe(501);
    });

    it('en ejecución no escribe equipo', async () => {
      useCorrective(CM_STATUS_IDS.EXECUTION);
      await service.updateAssignee('sid', 'corrective', 100, 2);
      expect(teamWritten(corrective.saveFields)).toBeUndefined();
    });
  });
});
