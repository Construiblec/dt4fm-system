import { MigrationInterface, QueryRunner } from 'typeorm';

/** Marca qué configuraciones de openMAINT son preventivos puntuales. */
export class CreatePreventiveOneOff1790600000000 implements MigrationInterface {
  name = 'CreatePreventiveOneOff1790600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "preventive_one_off" (
      "config_id" bigint NOT NULL,
      "created_by" text NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_preventive_one_off" PRIMARY KEY ("config_id")
    )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "preventive_one_off"`);
  }
}
