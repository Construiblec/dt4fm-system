import {
  addDays,
  addMonths,
  daysBetween,
  isLocalDate,
  toLocalDate,
} from './local-date.util';

describe('local-date.util', () => {
  it('pasa un instante UTC a la fecha de Ecuador', () => {
    // 23:00 del 31 de enero en Ecuador se guarda como 04:00 UTC del 1 de febrero.
    expect(toLocalDate('2027-02-01T04:00:00Z', 'America/Guayaquil')).toBe(
      '2027-01-31',
    );
    expect(toLocalDate('2027-02-01T05:00:00Z', 'America/Guayaquil')).toBe(
      '2027-02-01',
    );
    expect(toLocalDate('2027-01-31T23:00:00-05:00', 'America/Guayaquil')).toBe(
      '2027-01-31',
    );
  });

  it('devuelve null con un instante vacío o inválido', () => {
    expect(toLocalDate(null)).toBeNull();
    expect(toLocalDate('')).toBeNull();
    expect(toLocalDate('no es fecha')).toBeNull();
  });

  it('suma meses quedándose en el último día cuando el mes es más corto', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2027-03-15', -3)).toBe('2026-12-15');
    expect(addMonths('2027-12-01', 1)).toBe('2028-01-01');
  });

  it('suma días y cuenta días entre fechas, cruzando años', () => {
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(daysBetween('2027-01-01', '2027-12-31')).toBe(364);
    expect(daysBetween('2027-01-02', '2027-01-01')).toBe(-1);
  });

  it('valida el formato YYYY-MM-DD y que la fecha exista', () => {
    expect(isLocalDate('2027-02-28')).toBe(true);
    expect(isLocalDate('2027-02-30')).toBe(false);
    expect(isLocalDate('2027-2-3')).toBe(false);
    expect(isLocalDate(20270228)).toBe(false);
  });
});
