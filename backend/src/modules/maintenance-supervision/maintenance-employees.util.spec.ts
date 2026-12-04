import type { ConfigService } from '@nestjs/config';
import type { OpenmaintService } from '../../integrations/openmaint/openmaint.service';
import {
  loadMaintenanceEmployees,
  parseTeamIds,
} from './maintenance-employees.util';

const card = (id: number, type: string, team: number | null = 501) => ({
  _id: id,
  _type: type,
  Description: `E${id}`,
  Team: team,
  _Team_description: team === null ? null : 'Campo',
});

describe('maintenance-employees.util', () => {
  it('marca proveedores y clientes como no asignables y conserva el resto', async () => {
    const openmaint = {
      getEmployees: jest.fn().mockResolvedValue({
        data: [
          card(1, 'InternalEmployee'),
          card(2, 'ExternalEmployee'),
          card(3, 'Employee', null),
          card(4, 'SupplierEmployee'),
          card(5, 'CustomerEmployee'),
        ],
      }),
    } as unknown as OpenmaintService;

    const list = await loadMaintenanceEmployees(openmaint, 'sid');

    expect(list.map((e) => [e.id, e.isSupplier])).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, true],
      [5, true],
    ]);
    expect(list[2].team).toBeNull();
  });

  it('una lista incompleta es un error', async () => {
    const openmaint = {
      getEmployees: jest.fn().mockResolvedValue({
        data: [card(1, 'InternalEmployee')],
        meta: { total: 2 },
      }),
    } as unknown as OpenmaintService;

    await expect(loadMaintenanceEmployees(openmaint, 'sid')).rejects.toThrow();
  });

  it.each([
    [undefined, []],
    ['', []],
    ['501,502', [501, 502]],
    ['501,x,0', [501]],
  ])('parseTeamIds(%p) = %p', (value, expected) => {
    const config = { get: () => value } as unknown as ConfigService;
    expect(parseTeamIds(config)).toEqual(expected);
  });
});
