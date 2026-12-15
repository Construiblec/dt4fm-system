import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Configuración de openMAINT que es un preventivo puntual: un plan oculto de un solo tramo. */
@Entity('preventive_one_off')
export class PreventiveOneOff {
  @PrimaryColumn({ name: 'config_id', type: 'bigint' })
  configId: string;

  @Column({ name: 'created_by', type: 'text' })
  createdBy: string;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
