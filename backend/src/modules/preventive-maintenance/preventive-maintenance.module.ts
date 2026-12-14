import { Module } from '@nestjs/common';
import { OpenmaintModule } from '../../integrations/openmaint/openmaint.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { PushNotificationsModule } from '../push-notifications/push-notifications.module';
import { PreventiveChecklistService } from './preventive-checklist.service';
import { PreventiveCorrectiveService } from './preventive-corrective.service';
import { PreventiveMaintenanceController } from './preventive-maintenance.controller';
import { PreventiveMaintenanceOpenmaintService } from './preventive-maintenance.openmaint.service';
import { PreventiveMaintenanceService } from './preventive-maintenance.service';

@Module({
  imports: [OpenmaintModule, PushNotificationsModule, IncidentsModule],
  controllers: [PreventiveMaintenanceController],
  providers: [
    PreventiveMaintenanceService,
    PreventiveMaintenanceOpenmaintService,
    PreventiveChecklistService,
    PreventiveCorrectiveService,
  ],
  // Para que la API de integraciones lea el avance del checklist.
  exports: [PreventiveChecklistService],
})
export class PreventiveMaintenanceModule {}
