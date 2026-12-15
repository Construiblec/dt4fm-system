import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** `running` mientras crea; `partial` si algo falló o se interrumpió; `stopped` si openMAINT no tiene los cambios. */
export type ExecutionStatus = 'running' | 'done' | 'partial' | 'stopped';

/** Una pulsación de «Crear preventivos»: varios activos o espacios de un plan en un tramo. */
@Entity('preventive_execution')
@Index('IDX_preventive_execution_plan_period', ['configId', 'periodEnd'])
export class PreventiveExecution {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  /** `PrevMaintConfig` de openMAINT. bigint llega como texto. */
  @Column({ name: 'config_id', type: 'bigint' })
  configId: string;

  /** Fin del tramo, fecha local `YYYY-MM-DD`. */
  @Column({ name: 'period_end', type: 'date' })
  periodEnd: string;

  @Column({ name: 'assignee_id', type: 'bigint' })
  assigneeId: string;

  @Column({ name: 'planned_start', type: 'timestamptz' })
  plannedStart: Date;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'text', default: 'running' })
  status: ExecutionStatus;

  /** Mensaje del motivo cuando la ejecución se detuvo entera. */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ name: 'created_by', type: 'text' })
  createdBy: string;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
