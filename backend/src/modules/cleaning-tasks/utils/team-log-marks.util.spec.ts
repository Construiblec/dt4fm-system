import { extractCleaningEvents } from './cleaning-events.util';
import { formatLogTimestamp, parseLogMarks } from './team-log-marks.util';

// Las horas de la bitácora son de Guayaquil (UTC-5).
const local = (h: number, m: number, d = 19) =>
  new Date(Date.UTC(2026, 7, d, h + 5, m)).toISOString();

describe('parseLogMarks', () => {
  it('lee pausa con motivo, reanudación y reinicio con minutos, en orden', () => {
    const notes = [
      'Nota 1',
      '[Pausado: 2026-08-19 | 10:20]: se acabó el detergente',
      '',
      'Nota 2',
      '[Reanudado: 2026-08-19 | 10:34]',
      '',
      'Nota 3',
      '[Reiniciado: 2026-08-19 | 14:05 | 25.5min]',
    ].join('\n');

    expect(parseLogMarks(notes)).toEqual([
      expect.objectContaining({
        kind: 'pause',
        at: new Date(local(10, 20)),
        precision: 'minute',
        reason: 'se acabó el detergente',
      }),
      expect.objectContaining({
        kind: 'resume',
        at: new Date(local(10, 34)),
        precision: 'minute',
        reason: null,
      }),
      expect.objectContaining({
        kind: 'restart',
        at: new Date(local(14, 5)),
        precision: 'minute',
        reason: null,
      }),
    ]);
  });

  it('una pausa sin motivo da reason null', () => {
    const [mark] = parseLogMarks('[Pausado: 2026-08-19 | 9:05]: ');

    expect(mark).toMatchObject({ kind: 'pause', reason: null });
    expect(mark.at.toISOString()).toBe(local(9, 5));
  });

  it('admite el formato anterior con fecha ISO y descarta el que no la trae', () => {
    const marks = parseLogMarks(
      [
        '[Pausado]: se acabó el jabón',
        '[Pausado]: 2026-08-19T15:20:10.000Z termino el turno',
        '[Reanudado]: 2026-08-19T15:40:00.000Z',
      ].join('\n'),
    );

    expect(marks).toEqual([
      expect.objectContaining({
        kind: 'pause',
        at: new Date('2026-08-19T15:20:10.000Z'),
        precision: 'second',
        reason: 'termino el turno',
      }),
      expect.objectContaining({
        kind: 'resume',
        at: new Date('2026-08-19T15:40:00.000Z'),
        precision: 'second',
      }),
    ]);
  });

  it.each([
    '[Pausado: 2026-13-19 | 10:20]: mes',
    '[Pausado: 2026-00-19 | 10:20]: mes cero',
    '[Pausado: 2026-02-30 | 10:20]: día',
    '[Pausado: 2026-08-00 | 10:20]: día cero',
    '[Pausado: 2026-08-19 | 24:00]: hora',
    '[Reanudado: 2026-08-19 | 10:60]',
    '[Reiniciado: 2025-02-29 | 10:20 | 5min]',
  ])('ignora la marca con fecha u hora imposible: %s', (note) => {
    expect(parseLogMarks(note)).toEqual([]);
  });

  it('una marca inválida no tapa a las válidas', () => {
    const marks = parseLogMarks(
      '[Pausado: 2026-02-30 | 10:20]: x\n[Reanudado: 2026-08-19 | 23:59]',
    );

    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ kind: 'resume' });
  });

  it('un motivo de varias líneas se queda en la primera', () => {
    const [mark] = parseLogMarks(
      '[Pausado: 2026-08-19 | 10:20]: primera\nsegunda línea',
    );

    expect(mark.reason).toBe('primera');
  });

  it('ignora fechas inválidas y texto sin marcas', () => {
    expect(parseLogMarks('[Reanudado]: ayer')).toEqual([]);
    expect(parseLogMarks('Nota 1\ntodo bien')).toEqual([]);
    expect(parseLogMarks(null)).toEqual([]);
  });
});

// Marca legible en hora de Guayaquil para un instante UTC de ese día.
const stamp = (h: number, m: number) =>
  formatLogTimestamp(new Date(Date.UTC(2026, 7, 19, h, m)).toISOString());

describe('parseLogMarks con corte UTC', () => {
  const note = '[Reanudado: 2026-08-19 | 10:20]';
  const at = (cutoff?: string) =>
    parseLogMarks(
      note,
      cutoff ? new Date(cutoff) : undefined,
    )[0].at.toISOString();

  it('sin corte lee todo como Guayaquil', () => {
    expect(at()).toBe('2026-08-19T15:20:00.000Z');
  });

  it('marca anterior al corte se lee como UTC', () => {
    expect(at('2026-08-20T00:00:00Z')).toBe('2026-08-19T10:20:00.000Z');
  });

  it('marca posterior al corte se lee como Guayaquil', () => {
    expect(at('2026-08-19T10:00:00Z')).toBe('2026-08-19T15:20:00.000Z');
  });

  it('con el corte en deploy-5h: marca nueva se lee bien y la vieja como UTC', () => {
    const deploy = Date.parse('2026-08-19T20:00:00Z');
    const cutoff = new Date(deploy - 5 * 3600_000);
    const written = (offsetH: number) =>
      new Date(deploy + offsetH * 3600_000).toISOString();
    // Nueva: escrita en hora de Guayaquil en D+1h.
    const [fresh] = parseLogMarks(
      `[Reanudado: ${formatLogTimestamp(written(1))}]`,
      cutoff,
    );
    expect(fresh.at.toISOString()).toBe(written(1));
    // Vieja: escrita en UTC en D-6h.
    const utcStamp = written(-6).slice(0, 16).replace('T', ' | ');
    const [old] = parseLogMarks(`[Reanudado: ${utcStamp}]`, cutoff);
    expect(old.at.toISOString()).toBe(written(-6));
  });

  it('cruce de medianoche en Guayaquil', () => {
    const [m] = parseLogMarks('[Pausado: 2026-08-19 | 23:50]: x');
    expect(m.at.toISOString()).toBe('2026-08-20T04:50:00.000Z');
  });
});

describe('formatLogTimestamp', () => {
  it('formatea en hora de Guayaquil sin depender de la zona del proceso', () => {
    expect(formatLogTimestamp('2026-08-19T15:20:00Z')).toBe(
      '2026-08-19 | 10:20',
    );
    expect(formatLogTimestamp('2026-08-20T03:05:00Z')).toBe(
      '2026-08-19 | 22:05',
    );
    expect(formatLogTimestamp('2026-08-19T05:00:00Z')).toBe(
      '2026-08-19 | 00:00',
    );
  });

  it('la marca escrita se lee de vuelta al mismo instante', () => {
    const iso = '2026-08-19T15:20:00.000Z';
    const [mark] = parseLogMarks(`[Pausado: ${formatLogTimestamp(iso)}]: x`);
    expect(mark.at.toISOString()).toBe(iso);
  });
});

describe('extractCleaningEvents', () => {
  const START = '2026-08-19T14:00:07.000Z';
  const END = '2026-08-19T16:30:00.000Z';

  it('start sale solo de ActualStartTime, sin duplicarlo con las reanudaciones', () => {
    const events = extractCleaningEvents(
      {
        ActualStartTime: START,
        TeamObservations: '[Reanudado: 2026-08-19 | 10:34]',
      },
      'InExecution',
    );

    expect(events.map((e) => e.type)).toEqual(['start', 'resume']);
    expect(events[0]).toMatchObject({
      at: START,
      precision: 'second',
      reason: null,
    });
  });

  it('end solo con la fase terminada', () => {
    const card = { ActualStartTime: START, ActualEndTime: END };

    expect(extractCleaningEvents(card, 'Completed').at(-1)).toEqual({
      type: 'end',
      at: END,
      precision: 'second',
      reason: null,
    });
    expect(extractCleaningEvents(card, 'Reviewed').at(-1)?.type).toBe('end');
    expect(extractCleaningEvents(card, 'Assigned').map((e) => e.type)).toEqual([
      'start',
    ]);
  });

  it('el borrador entre llaves no cuenta, ni sus marcas falsas', () => {
    const notes = [
      'Nota 1',
      '[Pausado: 2026-08-19 | 10:20]: lluvia',
      '',
      '{[Pausado: 2026-08-19 | 11:00]: falsa}',
    ].join('\n');

    const events = extractCleaningEvents(
      { TeamObservations: notes },
      'Assigned',
    );

    expect(events).toEqual([
      {
        type: 'pause',
        at: local(10, 20),
        precision: 'minute',
        reason: 'lluvia',
      },
    ]);
  });

  it('una marca del mismo minuto que el start o el end no sale antes', () => {
    const events = extractCleaningEvents(
      {
        ActualStartTime: '2026-08-19T15:00:07.000Z',
        ActualEndTime: '2026-08-19T15:00:50.000Z',
        TeamObservations: `[Pausado: ${stamp(15, 0)}]: x\n[Reiniciado: ${stamp(15, 0)} | 1min]`,
      },
      'Completed',
    );

    expect(events.map((e) => [e.type, e.at, e.precision])).toEqual([
      ['start', '2026-08-19T15:00:07.000Z', 'second'],
      ['pause', '2026-08-19T15:00:07.000Z', 'minute'],
      ['restart', '2026-08-19T15:00:07.000Z', 'minute'],
      ['end', '2026-08-19T15:00:50.000Z', 'second'],
    ]);
  });

  it('sin datos no hay eventos', () => {
    expect(extractCleaningEvents({}, 'Assigned')).toEqual([]);
  });
});
