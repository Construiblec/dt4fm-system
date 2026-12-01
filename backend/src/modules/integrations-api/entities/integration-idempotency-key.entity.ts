import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/** Clave `Idempotency-Key` de un cliente de la API: evita crear dos veces lo mismo al repetir. */
@Entity('integration_idempotency_key')
export class IntegrationIdempotencyKey {
  @PrimaryColumn({ type: 'text' })
  client: string;

  @PrimaryColumn({ type: 'text' })
  key: string;

  @Column({ type: 'text' })
  route: string;

  @Column({ name: 'body_hash', type: 'text' })
  bodyHash: string;

  /** `pending` = la acción empezó y no se sabe si terminó. */
  @Column({ type: 'text', default: 'pending' })
  status: 'pending' | 'done';

  @Column({ type: 'jsonb', nullable: true })
  response: unknown;

  @Index('IDX_integration_idempotency_key_created_at')
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
