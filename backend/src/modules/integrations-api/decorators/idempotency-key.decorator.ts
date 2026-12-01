import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

const VALID_KEY = /^[A-Za-z0-9_-]{1,200}$/;

/** Cabecera `Idempotency-Key` opcional: de 1 a 200 caracteres `[A-Za-z0-9_-]`. */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const value = context.switchToHttp().getRequest<Request>().headers[
      'idempotency-key'
    ];

    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !VALID_KEY.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key debe tener de 1 a 200 caracteres: letras, números, guion y guion bajo',
      );
    }
    return value;
  },
);
