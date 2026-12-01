import {
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { LessThan, QueryFailedError, Repository } from 'typeorm';
import { describeError } from '../../common/logging/describe-error.util';
import { IntegrationIdempotencyKey } from './entities/integration-idempotency-key.entity';

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const UNIQUE_VIOLATION = '23505';
const noop = () => undefined;

export type IdempotentOutcome<T> = { replayed: boolean; value: T };

/** JSON con las claves ordenadas: el mismo cuerpo da siempre el mismo hash. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, child: unknown) =>
    child && typeof child === 'object' && !Array.isArray(child)
      ? Object.fromEntries(
          Object.entries(child).sort(([a], [b]) => a.localeCompare(b)),
        )
      : child,
  );

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(
    @InjectRepository(IntegrationIdempotencyKey)
    private readonly keys: Repository<IntegrationIdempotencyKey>,
  ) {}

  /**
   * Sin clave ejecuta la acción tal cual; con clave, la ejecuta una sola vez por (cliente, clave).
   * La acción llama a `markSent` justo antes de la escritura: un fallo anterior libera la
   * clave, uno posterior la deja `pending` porque pudo haberse creado algo.
   */
  async run<T>(
    client: string,
    key: string | undefined,
    route: string,
    body: unknown,
    action: (markSent: () => void) => Promise<T>,
  ): Promise<IdempotentOutcome<T>> {
    if (key === undefined)
      return { replayed: false, value: await action(noop) };

    const bodyHash = createHash('sha256').update(canonical(body)).digest('hex');
    const existing = await this.claim(client, key, route, bodyHash);

    if (existing) {
      if (existing.route !== route || existing.bodyHash !== bodyHash) {
        throw new UnprocessableEntityException(
          'La Idempotency-Key ya se usó con otra petición',
        );
      }
      if (existing.status === 'done') {
        return { replayed: true, value: existing.response as T };
      }
      throw new ConflictException(
        'Hay una petición en curso con esa Idempotency-Key: comprobar antes de repetir',
      );
    }

    let sent = false;
    let value: T;
    try {
      value = await action(() => {
        sent = true;
      });
    } catch (error) {
      if (!sent) await this.release(client, key);
      throw error;
    }

    await this.save(client, key, value);
    return { replayed: false, value };
  }

  /** `null` si la clave es nueva y quedó registrada; si no, la fila que ya existía. */
  private async claim(
    client: string,
    key: string,
    route: string,
    bodyHash: string,
  ): Promise<IntegrationIdempotencyKey | null> {
    // Limpieza perezosa: las claves de más de 24 h se ignoran y se borran aquí.
    await this.keys.delete({
      createdAt: LessThan(new Date(Date.now() - IDEMPOTENCY_TTL_MS)),
    });

    try {
      await this.keys.insert({
        client,
        key,
        route,
        bodyHash,
        status: 'pending',
      });
      return null;
    } catch (error) {
      const code = (
        error as QueryFailedError & { driverError?: { code?: string } }
      ).driverError?.code;
      if (!(error instanceof QueryFailedError) || code !== UNIQUE_VIOLATION) {
        throw error;
      }
    }

    const row = await this.keys.findOneBy({ client, key });
    if (row) return row;
    // Se borró entre el insert y la lectura: otra petición con la clave está en curso.
    throw new ConflictException(
      'Hay una petición en curso con esa Idempotency-Key: comprobar antes de repetir',
    );
  }

  /** Un reintento: si tampoco se guarda, repetir daría 409 aunque ya se creó. */
  private async save(client: string, key: string, value: unknown) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await this.keys.update(
          { client, key },
          { status: 'done', response: value as object },
        );
        return;
      } catch (error) {
        if (attempt === 2) {
          this.logger.warn(
            `No se pudo guardar la respuesta de la clave de ${client} — ${describeError(error)}`,
          );
        }
      }
    }
  }

  private async release(client: string, key: string): Promise<void> {
    await this.keys
      .delete({ client, key })
      .catch((error: unknown) =>
        this.logger.warn(
          `No se pudo liberar la clave de ${client} — ${describeError(error)}`,
        ),
      );
  }
}
