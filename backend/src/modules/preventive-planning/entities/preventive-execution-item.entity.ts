import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { PreventiveTargetType } from '../../preventive-maintenance/utils/preventive-target.util';

/**
 * - `pending` / `creating`: en cola o en curso.
 * - `assigned`: preventivo creado y con responsable.
 * - `duplicate`: ya había uno vivo en el tramo; no se crea.
 * - `failed` / `interrupted`: se puede reintentar.
 * - `canceled`: el supervisor canceló su preventivo.
 */
export type ExecutionItemStatus =
  | 'pending'
  | 'creating'
  | 'assigned'
  | 'duplicate'
  | 'failed'
  | 'interrupted'
  | 'canceled';

/** Estados que ocupan el activo en el tramo: no puede haber dos a la vez. */
export const LIVE_ITEM_STATUSES: ExecutionItemStatus[] = [
  'pending',
  'creating',
  'assigned',
];

/** Un activo o espacio de una ejecución y su preventivo. */
@Entity('preventive_execution_item')
@Index('IDX_preventive_execution_item_execution', ['executionId'])
export class PreventiveExecutionItem {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'execution_id', type: 'bigint' })
  executionId: string;

  @Column({ name: 'config_id', type: 'bigint' })
  configId: string;

  @Column({ name: 'target_type', type: 'text' })
  targetType: PreventiveTargetType;

  @Column({ name: 'target_id', type: 'bigint' })
  targetId: string;

  @Column({ name: 'period_end', type: 'date' })
  periodEnd: string;

  /** Preventivo de openMAINT; existe desde que se crea, aunque aún no tenga responsable. */
  @Column({ name: 'pm_id', type: 'bigint', nullable: true })
  pmId: string | null;

  @Column({ name: 'pm_number', type: 'text', nullable: true })
  pmNumber: string | null;

  @Column({ type: 'text', default: 'pending' })
  status: ExecutionItemStatus;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
