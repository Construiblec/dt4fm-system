import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { PreventiveTargetType } from '../../preventive-maintenance/utils/preventive-target.util';

export const SKIP_REASONS = ['occupied', 'no_access', 'other'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** «No ejecutado» de un activo o espacio en un tramo, sin preventivo. Deshacerlo sella `removedAt`. */
@Entity('preventive_skip')
@Index('IDX_preventive_skip_config', ['configId'])
export class PreventiveSkip {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'config_id', type: 'bigint' })
  configId: string;

  @Column({ name: 'target_type', type: 'text' })
  targetType: PreventiveTargetType;

  @Column({ name: 'target_id', type: 'bigint' })
  targetId: string;

  @Column({ name: 'period_end', type: 'date' })
  periodEnd: string;

  @Column({ type: 'text' })
  reason: SkipReason;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'created_by', type: 'text' })
  createdBy: string;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ name: 'removed_at', type: 'timestamptz', nullable: true })
  removedAt: Date | null;

  @Column({ name: 'removed_by', type: 'text', nullable: true })
  removedBy: string | null;
}
