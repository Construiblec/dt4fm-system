import { Test, TestingModule } from '@nestjs/testing';
import { OpenmaintClient } from './openmaint.client';
import { OpenmaintService } from './openmaint.service';

describe('OpenmaintService', () => {
  let service: OpenmaintService;
  let client: jest.Mocked<OpenmaintClient>;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpenmaintService,
        {
          provide: OpenmaintClient,
          useValue: {
            get: jest.fn(),
            post: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<OpenmaintService>(OpenmaintService);
    client = module.get(OpenmaintClient);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should resolve employee id from the first matching employee', async () => {
    client.get.mockResolvedValue({
      success: true,
      data: [{ _id: 629039 }],
    });

    await expect(service.resolveEmployeeId(628914, 'session-id')).resolves.toBe(
      629039,
    );
  });

  describe('getIncidentsByAssignee', () => {
    const filterOf = () => {
      const path = client.get.mock.calls[0][0];
      const raw = new URL(path, 'http://x').searchParams.get('filter') ?? '';
      return JSON.parse(raw) as unknown;
    };

    it('sin statusIds filtra solo por cesionario', async () => {
      client.get.mockResolvedValue({ data: [] });
      await service.getIncidentsByAssignee('s', 7);
      expect(filterOf()).toEqual({
        attribute: {
          simple: { attribute: 'Assignee', operator: 'equal', value: [7] },
        },
      });
    });

    it('con statusIds compone Assignee y un or de estados', async () => {
      client.get.mockResolvedValue({ data: [] });
      await service.getIncidentsByAssignee('s', 7, [1, 2]);
      expect(filterOf()).toEqual({
        attribute: {
          and: [
            {
              simple: { attribute: 'Assignee', operator: 'equal', value: [7] },
            },
            {
              or: [
                {
                  simple: {
                    attribute: 'ProcessStatus',
                    operator: 'equal',
                    value: ['1'],
                  },
                },
                {
                  simple: {
                    attribute: 'ProcessStatus',
                    operator: 'equal',
                    value: ['2'],
                  },
                },
              ],
            },
          ],
        },
      });
    });
  });

  it('should return null when employee lookup fails', async () => {
    client.get.mockRejectedValue(new Error('OpenMAINT error'));

    await expect(
      service.resolveEmployeeId(628914, 'session-id'),
    ).resolves.toBeNull();
  });

  describe('getEmployees', () => {
    const rows = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ _id: from + i }));

    it('pagina con offset hasta meta.total', async () => {
      client.get
        .mockResolvedValueOnce({ data: rows(0, 500), meta: { total: 620 } })
        .mockResolvedValueOnce({ data: rows(500, 120), meta: { total: 620 } });

      const response = await service.getEmployees('sid');

      expect(response.data).toHaveLength(620);
      expect(response.meta?.total).toBe(620);
      expect(client.get.mock.calls).toHaveLength(2);
      expect(String(client.get.mock.calls[1][0])).toContain('offset=500');
    });

    it('una sola página sin meta: una llamada', async () => {
      client.get.mockResolvedValue({ data: rows(0, 3) });

      const response = await service.getEmployees('sid', 501);

      expect(response.data).toHaveLength(3);
      expect(client.get.mock.calls).toHaveLength(1);
      expect(String(client.get.mock.calls[0][0])).toContain('filter=');
    });
  });
});
