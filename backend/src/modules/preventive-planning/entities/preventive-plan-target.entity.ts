import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { PreventiveTargetType } from '../../preventive-maintenance/utils/preventive-target.util';

/**
 * Activo o espacio que atiende un plan. openMAINT no guarda esta lista: sin
 * filas, el plan cubre todo su grupo. Quitar uno solo sella `removedAt`, para
 * que los tramos en los que estuvo sigan contándolo.
 */
@Entity('preventive_plan_target')
@Index('IDX_preventive_plan_target_config', ['configId'])
export class PreventivePlanTarget {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  /** `PrevMaintConfig` de openMAINT. bigint llega como texto. */
  @Column({ name: 'config_id', type: 'bigint' })
  configId: string;

  @Column({ name: 'target_type', type: 'text' })
  targetType: PreventiveTargetType;

  @Column({ name: 'target_id', type: 'bigint' })
  targetId: string;

  /** Al pasar a lista un plan que cubría su grupo entero, vale desde su inicio. */
  @Column({ name: 'added_at', type: 'timestamptz', default: () => 'now()' })
  addedAt: Date;

  @Column({ name: 'removed_at', type: 'timestamptz', nullable: true })
  removedAt: Date | null;
}
