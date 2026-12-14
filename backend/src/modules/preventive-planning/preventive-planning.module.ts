import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OpenmaintModule } from '../../integrations/openmaint/openmaint.module';
import { PreventiveMaintenanceOpenmaintService } from '../preventive-maintenance/preventive-maintenance.openmaint.service';
import { PreventivePlanTarget } from './entities/preventive-plan-target.entity';
import { PreventivePlanningController } from './preventive-planning.controller';
import { PreventivePlanningOpenmaintService } from './preventive-planning.openmaint.service';
import { PreventivePlanningService } from './preventive-planning.service';

/** Planes de preventivos por activo o espacio: la app crea las órdenes, no openMAINT. */
@Module({
  imports: [OpenmaintModule, TypeOrmModule.forFeature([PreventivePlanTarget])],
  controllers: [PreventivePlanningController],
  providers: [
    PreventivePlanningService,
    PreventivePlanningOpenmaintService,
    PreventiveMaintenanceOpenmaintService,
  ],
})
export class PreventivePlanningModule {}
