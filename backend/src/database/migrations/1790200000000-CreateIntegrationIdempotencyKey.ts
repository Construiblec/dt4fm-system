import { MigrationInterface, QueryRunner } from 'typeorm';

/** Claves de idempotencia de la API de integraciones (se ignoran pasadas 24 h). */
export class CreateIntegrationIdempotencyKey1790200000000 implements MigrationInterface {
  name = 'CreateIntegrationIdempotencyKey1790200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "integration_idempotency_key" (
      "client" text NOT NULL,
      "key" text NOT NULL,
      "route" text NOT NULL,
      "body_hash" text NOT NULL,
      "status" text NOT NULL DEFAULT 'pending',
      "response" jsonb,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_integration_idempotency_key" PRIMARY KEY ("client", "key")
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_integration_idempotency_key_created_at" ON "integration_idempotency_key" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "IDX_integration_idempotency_key_created_at"`,
    );
    await queryRunner.query(`DROP TABLE "integration_idempotency_key"`);
  }
}
