import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ListMaintenancesQueryDto } from './dto/list-maintenances-query.dto';
import {
  CM_OPEN_STATUS_IDS,
  CM_STATUS_IDS,
} from './constants/corrective-maint.constants';
import {
  PM_OPEN_STATUS_IDS,
  PM_STATUS_IDS,
} from '../preventive-maintenance/constants/preventive-maint.constants';
import { createTestDataVisibilityMock } from '../../../test/mocks/gateways.mock';
import { MaintenanceSupervisionService } from './maintenance-supervision.service';

const statusIdsOf = (mock: jest.Mock): unknown =>
  ((mock.mock.calls[0] as unknown[])[1] as { statusIds?: unknown }).statusIds;

const toDto = (raw: Record<string, unknown>) =>
  plainToInstance(ListMaintenancesQueryDto, raw);

describe('ListMaintenancesQueryDto.hideClosed', () => {
  it('convierte "true" y "false" a booleano', () => {
    expect(toDto({ hideClosed: 'true' }).hideClosed).toBe(true);
    expect(toDto({ hideClosed: 'false' }).hideClosed).toBe(false);
    expect(validateSync(toDto({ hideClosed: 'true' }))).toHaveLength(0);
  });

  it('es opcional y trata valores no booleanos como omitido', () => {
    expect(validateSync(toDto({}))).toHaveLength(0);
    expect(toDto({ hideClosed: 'quizas' }).hideClosed).toBeUndefined();
  });
});

describe('MaintenanceSupervisionService hideClosed', () => {
  const emptyPage = { data: [], meta: { total: 0 } };
  let corrective: { findAll: jest.Mock; count: jest.Mock };
  let preventive: { findAll: jest.Mock; count: jest.Mock };
  let service: MaintenanceSupervisionService;

  beforeEach(() => {
    corrective = {
      findAll: jest.fn().mockResolvedValue(emptyPage),
      count: jest.fn().mockResolvedValue(0),
    };
    preventive = {
      findAll: jest.fn().mockResolvedValue(emptyPage),
      count: jest.fn().mockResolvedValue(0),
    };
    service = new MaintenanceSupervisionService(
      corrective as never,
      preventive as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      createTestDataVisibilityMock() as never,
      {} as never,
    );
  });

  it('las listas de abiertos excluyen Completed y Canceled', () => {
    expect(CM_OPEN_STATUS_IDS).not.toContain(CM_STATUS_IDS.COMPLETED);
    expect(CM_OPEN_STATUS_IDS).not.toContain(CM_STATUS_IDS.CANCELED);
    expect(CM_OPEN_STATUS_IDS).toContain(CM_STATUS_IDS.ACCOUNTING);
    expect(PM_OPEN_STATUS_IDS).not.toContain(PM_STATUS_IDS.COMPLETED);
    expect(PM_OPEN_STATUS_IDS).not.toContain(PM_STATUS_IDS.CANCELED);
  });

  it('las listas de abiertos contienen todos los demás estados', () => {
    const closedCm: number[] = [
      CM_STATUS_IDS.COMPLETED,
      CM_STATUS_IDS.CANCELED,
    ];
    const closedPm: number[] = [
      PM_STATUS_IDS.COMPLETED,
      PM_STATUS_IDS.CANCELED,
    ];
    expect([...CM_OPEN_STATUS_IDS].sort()).toEqual(
      Object.values(CM_STATUS_IDS)
        .filter((id) => !closedCm.includes(id))
        .sort(),
    );
    expect([...PM_OPEN_STATUS_IDS].sort()).toEqual(
      Object.values(PM_STATUS_IDS)
        .filter((id) => !closedPm.includes(id))
        .sort(),
    );
  });

  it('correctivo: sin status y con hideClosed pasa los estados abiertos', async () => {
    await service.listCorrective('s', { hideClosed: true });
    expect(statusIdsOf(corrective.findAll)).toEqual(CM_OPEN_STATUS_IDS);
  });

  it('correctivo: sin hideClosed no filtra por estado', async () => {
    await service.listCorrective('s', {});
    expect(statusIdsOf(corrective.findAll)).toBeUndefined();
  });

  it('correctivo: un status explícito gana sobre hideClosed', async () => {
    await service.listCorrective('s', {
      hideClosed: true,
      status: 'Completed',
    });
    expect(statusIdsOf(corrective.findAll)).toEqual([CM_STATUS_IDS.COMPLETED]);
  });

  it('preventivo: sin status y con hideClosed pasa los estados abiertos', async () => {
    await service.listPreventive('s', { hideClosed: true });
    expect(statusIdsOf(preventive.findAll)).toEqual(PM_OPEN_STATUS_IDS);
  });

  it('preventivo: un status explícito gana sobre hideClosed', async () => {
    await service.listPreventive('s', { hideClosed: true, status: 'Canceled' });
    expect(statusIdsOf(preventive.findAll)).toEqual([PM_STATUS_IDS.CANCELED]);
  });

  it('meta.total refleja el total filtrado de OpenMAINT', async () => {
    corrective.findAll.mockResolvedValue({ data: [], meta: { total: 7 } });
    const result = await service.listCorrective('s', { hideClosed: true });
    expect(result.meta.total).toBe(7);
  });
});
