import { MigrationInterface, QueryRunner } from 'typeorm';

/** Ejecuciones de «Crear preventivos» y sus elementos. */
export class CreatePreventiveExecution1790400000000 implements MigrationInterface {
  name = 'CreatePreventiveExecution1790400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "preventive_execution" (
      "id" BIGSERIAL NOT NULL,
      "config_id" bigint NOT NULL,
      "period_end" date NOT NULL,
      "assignee_id" bigint NOT NULL,
      "planned_start" TIMESTAMP WITH TIME ZONE NOT NULL,
      "notes" text,
      "status" text NOT NULL DEFAULT 'running',
      "error" text,
      "created_by" text NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "finished_at" TIMESTAMP WITH TIME ZONE,
      CONSTRAINT "PK_preventive_execution" PRIMARY KEY ("id"),
      CONSTRAINT "CHK_preventive_execution_status" CHECK ("status" IN ('running', 'done', 'partial', 'stopped'))
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_preventive_execution_plan_period" ON "preventive_execution" ("config_id", "period_end")`,
    );

    await queryRunner.query(`CREATE TABLE "preventive_execution_item" (
      "id" BIGSERIAL NOT NULL,
      "execution_id" bigint NOT NULL,
      "config_id" bigint NOT NULL,
      "target_type" text NOT NULL,
      "target_id" bigint NOT NULL,
      "period_end" date NOT NULL,
      "pm_id" bigint,
      "pm_number" text,
      "status" text NOT NULL DEFAULT 'pending',
      "error" text,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_preventive_execution_item" PRIMARY KEY ("id"),
      CONSTRAINT "FK_preventive_execution_item_execution" FOREIGN KEY ("execution_id") REFERENCES "preventive_execution"("id") ON DELETE CASCADE,
      CONSTRAINT "CHK_preventive_execution_item_type" CHECK ("target_type" IN ('asset', 'unit', 'common_area')),
      CONSTRAINT "CHK_preventive_execution_item_status" CHECK ("status" IN ('pending', 'creating', 'assigned', 'duplicate', 'failed', 'interrupted', 'canceled'))
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_preventive_execution_item_execution" ON "preventive_execution_item" ("execution_id")`,
    );
    // Un activo o espacio tiene como mucho un preventivo vivo por tramo.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_preventive_execution_item_live" ON "preventive_execution_item" ("config_id", "target_type", "target_id", "period_end") WHERE "status" IN ('pending', 'creating', 'assigned')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "preventive_execution_item"`);
    await queryRunner.query(`DROP TABLE "preventive_execution"`);
  }
}
