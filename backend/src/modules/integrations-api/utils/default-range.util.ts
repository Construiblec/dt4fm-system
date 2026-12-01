export type Range = { from: string; to: string };

const DAY_MS = 24 * 60 * 60 * 1000;
// America/Guayaquil: UTC-5 todo el año.
const OFFSET_MS = 5 * 60 * 60 * 1000;
const DEFAULT_DAYS = 2;

/** Sin extremos: desde hoy 00:00 hasta `days` días después, hora local (2 por defecto). */
export const resolveDefaultRange = (
  query: Partial<Range>,
  days = DEFAULT_DAYS,
): Range => {
  const today =
    Math.floor((Date.now() - OFFSET_MS) / DAY_MS) * DAY_MS + OFFSET_MS;

  return {
    from: new Date(query.from ?? today).toISOString(),
    to: new Date(query.to ?? today + days * DAY_MS).toISOString(),
  };
};
