import { NotFoundException } from '@nestjs/common';
import { createTestDataVisibilityMock } from '../../../test/mocks/gateways.mock';
import { OwnersService } from './owners.service';

describe('OwnersService — datos de prueba', () => {
  const build = () => {
    const testData = createTestDataVisibilityMock();
    testData.filterCards.mockImplementation(
      (
        cards: unknown[],
        _include: boolean,
        pick: (c: unknown) => { siteId?: number },
      ) => Promise.resolve(cards.filter((c) => pick(c).siteId !== 2)),
    );
    testData.isHiddenSite.mockImplementation((id: number) =>
      Promise.resolve(id === 2),
    );
    const openmaintService = {
      getBuildings: jest.fn().mockResolvedValue({
        data: [
          { _id: 1, Code: 'A', Name: 'A', Description: '' },
          { _id: 2, Code: 'T', Name: 'T', Description: '' },
        ],
      }),
    };
    const client = { get: jest.fn() };
    const service = new OwnersService(
      {} as never,
      {} as never,
      openmaintService as never,
      client as never,
      { get: jest.fn().mockResolvedValue('svc') } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      testData as never,
    );
    return { service, client };
  };

  it('/owners/buildings no lista edificios de prueba', async () => {
    const { service } = build();
    const result = await service.getBuildings();
    expect(result.map((b) => b.id)).toEqual([1]);
  });

  it('las áreas comunes de un edificio de prueba no se listan', async () => {
    const { service, client } = build();
    client.get.mockResolvedValue({
      data: [
        { _id: 10, Name: 'Sala', Building: 1 },
        { _id: 11, Name: 'Sala T', Building: 2 },
      ],
    });
    const areas = await service.getCommonAreas();
    expect(areas.map((a) => a.id)).toEqual([10]);
  });

  it('el detalle de un área de un edificio de prueba da 404', async () => {
    const { service, client } = build();
    client.get.mockResolvedValue({ data: { _id: 11, Name: 'T', Building: 2 } });
    await expect(service.getCommonAreaById(11)).rejects.toThrow(
      NotFoundException,
    );
  });
});
