import { QueryFailedError } from 'typeorm';

/** Postgres rechazó la fila por un índice único. */
export const isUniqueViolation = (error: unknown) =>
  error instanceof QueryFailedError &&
  (error.driverError as { code?: string } | undefined)?.code === '23505';
