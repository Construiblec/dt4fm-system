import { MigrationInterface, QueryRunner } from 'typeorm';

/** «No ejecutado» de un activo o espacio en un tramo de un plan, sin preventivo. */
export class CreatePreventiveSkip1790500000000 implements MigrationInterface {
  name = 'CreatePreventiveSkip1790500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "preventive_skip" (
      "id" BIGSERIAL NOT NULL,
      "config_id" bigint NOT NULL,
      "target_type" text NOT NULL,
      "target_id" bigint NOT NULL,
      "period_end" date NOT NULL,
      "reason" text NOT NULL,
      "notes" text,
      "created_by" text NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "removed_at" TIMESTAMP WITH TIME ZONE,
      "removed_by" text,
      CONSTRAINT "PK_preventive_skip" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_preventive_skip_type" CHECK ("target_type" IN ('asset', 'unit', 'common_area')),
      CONSTRAINT "CHK_preventive_skip_reason" CHECK ("reason" IN ('occupied', 'no_access', 'other'))
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_preventive_skip_config" ON "preventive_skip" ("config_id")`,
    );
    // Uno vigente por activo o espacio y tramo.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_preventive_skip_current" ON "preventive_skip" ("config_id", "target_type", "target_id", "period_end") WHERE "removed_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_preventive_skip_current"`);
    await queryRunner.query(`DROP INDEX "IDX_preventive_skip_config"`);
    await queryRunner.query(`DROP TABLE "preventive_skip"`);
  }
}
