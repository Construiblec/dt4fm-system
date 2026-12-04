import { NotFoundException } from '@nestjs/common';
import { BuildingsService } from './buildings.service';

describe('BuildingsService — datos de prueba', () => {
  const card = (_id: number) => ({
    _id,
    Code: `B${_id}`,
    Name: `E${_id}`,
    Description: '',
  });

  const build = (canSee: boolean) => {
    const openmaint = {
      getBuildings: jest.fn().mockResolvedValue({ data: [card(1), card(2)] }),
      getFloorsByBuilding: jest.fn().mockResolvedValue({ data: [] }),
      getUnitsByBuilding: jest.fn().mockResolvedValue({ data: [] }),
      getCommonAreasByBuilding: jest.fn().mockResolvedValue({ data: [] }),
    };
    const testData = {
      canSeeTestData: jest.fn().mockResolvedValue(canSee),
      isHiddenSite: jest.fn((id: number) => Promise.resolve(id === 2)),
      filterCards: jest.fn(
        (
          cards: { _id: number }[],
          include: boolean,
          pick: (c: { _id: number }) => { siteId: number },
        ) =>
          Promise.resolve(
            include ? cards : cards.filter((c) => pick(c).siteId !== 2),
          ),
      ),
    };
    return {
      openmaint,
      service: new BuildingsService(openmaint as never, testData as never),
    };
  };

  it('un usuario real no ve el edificio de prueba', async () => {
    const { service } = build(false);
    const result = await service.getBuildings('s');
    expect(result.map((b) => b.id)).toEqual([1]);
  });

  it('un usuario de prueba lo ve', async () => {
    const { service } = build(true);
    const result = await service.getBuildings('s');
    expect(result.map((b) => b.id)).toEqual([1, 2]);
  });

  it('las ubicaciones de un edificio de prueba dan 404 a un usuario real', async () => {
    const { service, openmaint } = build(false);
    await expect(service.getBuildingLocations(2, 's')).rejects.toThrow(
      NotFoundException,
    );
    expect(openmaint.getFloorsByBuilding).not.toHaveBeenCalled();
    await expect(service.getBuildingLocations(1, 's')).resolves.toBeDefined();
  });

  it('un usuario de prueba lee las ubicaciones', async () => {
    const { service } = build(true);
    await expect(service.getBuildingLocations(2, 's')).resolves.toBeDefined();
  });
});
