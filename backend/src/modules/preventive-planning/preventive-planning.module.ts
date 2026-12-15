import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OpenmaintModule } from '../../integrations/openmaint/openmaint.module';
import { PreventiveMaintenanceOpenmaintService } from '../preventive-maintenance/preventive-maintenance.openmaint.service';
import { PushNotificationsModule } from '../push-notifications/push-notifications.module';
import { PreventiveExecutionItem } from './entities/preventive-execution-item.entity';
import { PreventiveExecution } from './entities/preventive-execution.entity';
import { PreventiveOneOff } from './entities/preventive-one-off.entity';
import { PreventivePlanTarget } from './entities/preventive-plan-target.entity';
import { PreventiveSkip } from './entities/preventive-skip.entity';
import { PreventiveExecutionService } from './preventive-execution.service';
import { PreventivePlanningController } from './preventive-planning.controller';
import { PreventivePlanningOpenmaintService } from './preventive-planning.openmaint.service';
import { PreventivePlanningService } from './preventive-planning.service';

/** Planes de preventivos por activo o espacio: la app crea las órdenes, no openMAINT. */
@Module({
  imports: [
    OpenmaintModule,
    PushNotificationsModule,
    TypeOrmModule.forFeature([
      PreventivePlanTarget,
      PreventiveExecution,
      PreventiveExecutionItem,
      PreventiveSkip,
      PreventiveOneOff,
    ]),
  ],
  controllers: [PreventivePlanningController],
  providers: [
    PreventivePlanningService,
    PreventiveExecutionService,
    PreventivePlanningOpenmaintService,
    PreventiveMaintenanceOpenmaintService,
  ],
})
export class PreventivePlanningModule {}
