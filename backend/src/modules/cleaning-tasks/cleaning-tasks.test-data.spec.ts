import { NotFoundException } from '@nestjs/common';
import { createTestDataVisibilityMock } from '../../../test/mocks/gateways.mock';
import { CleaningReadService } from './cleaning-read.service';
import { CleaningTasksService } from './cleaning-tasks.service';

const HIDDEN_UNIT = 900;

/** Visibilidad que oculta la unidad 900; `canSee` decide si el usuario es de prueba. */
const visibility = (canSee: boolean) => {
  const mock = createTestDataVisibilityMock();
  mock.canSeeTestData.mockResolvedValue(canSee);
  mock.getSets.mockResolvedValue({
    sites: new Set<number>(),
    employees: new Set<number>(),
    teams: new Set<number>(),
    units: new Set([HIDDEN_UNIT]),
  });
  mock.isHiddenUnit.mockImplementation((id: number) =>
    Promise.resolve(id === HIDDEN_UNIT),
  );
  mock.filterCards.mockImplementation(
    (
      cards: { Unit?: number }[],
      include: boolean,
      pick: (c: { Unit?: number }) => { unitId?: number },
    ) =>
      Promise.resolve(
        include ? cards : cards.filter((c) => pick(c).unitId !== HIDDEN_UNIT),
      ),
  );
  return mock;
};

describe('CleaningTasksService — datos de prueba', () => {
  const build = (canSee: boolean) => {
    const gateway = {
      getAllTasks: jest
        .fn()
        .mockResolvedValue({ data: [], meta: { total: 0 } }),
      getCleaningTasks: jest.fn().mockResolvedValue({
        data: [
          { _id: 1, Unit: 10, TaskNumber: 'A' },
          { _id: 2, Unit: HIDDEN_UNIT, TaskNumber: 'B' },
        ],
      }),
      getTaskById: jest.fn().mockResolvedValue({
        data: { _id: 2, Unit: HIDDEN_UNIT },
      }),
      listUnitsWithListing: jest.fn().mockResolvedValue({
        data: [
          { _id: HIDDEN_UNIT, HostawayListingID: 'L-test' },
          { _id: 901, HostawayListingID: 'L-shared' },
          { _id: HIDDEN_UNIT, HostawayListingID: 'L-shared' },
          { _id: 11, HostawayListingID: 'L-real' },
        ],
      }),
    };
    const hostaway = {
      getCheckouts: jest.fn().mockResolvedValue({
        result: ['L-test', 'L-shared', 'L-real'].map((listingId, i) => ({
          reservationId: String(i),
          guestName: 'g',
          listingName: listingId,
          listingId,
          checkoutDate: '2026-12-04',
          checkoutTime: 11,
        })),
      }),
    };
    const supervisions = {
      summariesByTask: jest.fn().mockResolvedValue(new Map()),
      summaryForTask: jest.fn().mockResolvedValue(null),
    };
    const testData = visibility(canSee);
    const service = new CleaningTasksService(
      hostaway as never,
      gateway as never,
      {} as never,
      { get: jest.fn() } as never,
      supervisions as never,
      {} as never,
      testData as never,
    );
    return { service, gateway };
  };

  it('getAllTasks pide ocultar a un usuario real y no a uno de prueba', async () => {
    const real = build(false);
    await real.service.getAllTasks('s', {});
    expect(real.gateway.getAllTasks).toHaveBeenCalledWith(
      expect.objectContaining({ hideTestData: true }),
    );

    const test = build(true);
    await test.service.getAllTasks('s', {});
    expect(test.gateway.getAllTasks).toHaveBeenCalledWith(
      expect.objectContaining({ hideTestData: false }),
    );
  });

  it('getCleaningTasks filtra por unidad de prueba', async () => {
    const real = await build(false).service.getCleaningTasks('2026-12-04', 's');
    expect(real.tasks.map((t) => t.id)).toEqual([1]);
    const test = await build(true).service.getCleaningTasks('2026-12-04', 's');
    expect(test.tasks.map((t) => t.id)).toEqual([1, 2]);
  });

  it('getCheckouts oculta solo listings exclusivos de unidades de prueba', async () => {
    const real = await build(false).service.getCheckouts({}, 's');
    expect(real.checkouts.map((c) => c.listingId)).toEqual([
      'L-real',
      'L-shared',
    ]);
    expect(real.count).toBe(2);

    const test = await build(true).service.getCheckouts({}, 's');
    expect(test.count).toBe(3);
  });

  it('getTaskDetailAsSupervisor da 404 a un usuario real', async () => {
    await expect(
      build(false).service.getTaskDetailAsSupervisor(2, 's'),
    ).rejects.toThrow(NotFoundException);
  });

  it('assertTaskVisible da 404 a un usuario real y deja pasar a uno de prueba', async () => {
    await expect(
      build(false).service.assertTaskVisible(2, 's'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      build(true).service.assertTaskVisible(2, 's'),
    ).resolves.toBeUndefined();
  });
});

describe('CleaningReadService — datos de prueba', () => {
  it('requireTask da 404 si la unidad es de prueba (API sin usuario)', async () => {
    const gateway = {
      getTaskByIdWithSession: jest
        .fn()
        .mockResolvedValue({ data: { _id: 2, Unit: HIDDEN_UNIT } }),
    };
    const session = {
      isCoolingDown: jest.fn().mockReturnValue(false),
      getSessionId: jest.fn().mockResolvedValue('svc'),
    };
    const service = new CleaningReadService(
      {} as never,
      gateway as never,
      {} as never,
      {} as never,
      session as never,
      { get: jest.fn() } as never,
      visibility(false) as never,
    );

    await expect(service.item(2)).rejects.toThrow(NotFoundException);
  });
});
