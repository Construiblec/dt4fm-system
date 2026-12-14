import { MigrationInterface, QueryRunner } from 'typeorm';

/** Lista de activos o espacios de cada plan de preventivos. */
export class CreatePreventivePlanTarget1790300000000 implements MigrationInterface {
  name = 'CreatePreventivePlanTarget1790300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "preventive_plan_target" (
      "id" BIGSERIAL NOT NULL,
      "config_id" bigint NOT NULL,
      "target_type" text NOT NULL,
      "target_id" bigint NOT NULL,
      "added_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "removed_at" TIMESTAMP WITH TIME ZONE,
      CONSTRAINT "PK_preventive_plan_target" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_preventive_plan_target_type" CHECK ("target_type" IN ('asset', 'unit', 'common_area'))
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_preventive_plan_target_config" ON "preventive_plan_target" ("config_id")`,
    );
    // Un activo o espacio está una sola vez a la vez en cada plan.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_preventive_plan_target_current" ON "preventive_plan_target" ("config_id", "target_type", "target_id") WHERE "removed_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_preventive_plan_target_current"`);
    await queryRunner.query(`DROP INDEX "IDX_preventive_plan_target_config"`);
    await queryRunner.query(`DROP TABLE "preventive_plan_target"`);
  }
}
