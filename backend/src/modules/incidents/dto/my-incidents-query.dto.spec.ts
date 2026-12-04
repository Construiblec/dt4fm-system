import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MyIncidentsQueryDto } from './my-incidents-query.dto';

const toDto = (raw: Record<string, unknown>) =>
  plainToInstance(MyIncidentsQueryDto, raw);

describe('MyIncidentsQueryDto', () => {
  it('convierte "true" y "false" a booleano', () => {
    expect(toDto({ hideClosed: 'true' }).hideClosed).toBe(true);
    expect(toDto({ hideClosed: 'false' }).hideClosed).toBe(false);
  });

  it('es opcional y trata otros valores como omitido', () => {
    expect(validateSync(toDto({}))).toHaveLength(0);
    expect(toDto({ hideClosed: 'x' }).hideClosed).toBeUndefined();
  });
});
