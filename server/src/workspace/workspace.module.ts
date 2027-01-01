import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { NewsModule } from '../news/news.module';
import { ScheduleController } from './schedule.controller';
import { ScheduleService } from './schedule.service';
import {
  ProgressController,
  WorkspaceController,
} from './workspace.controller';
import { WorkspaceService } from './workspace.service';
import { GrokScannerService } from './grok-scanner.service';

@Module({
  imports: [NewsModule, AdminModule],
  controllers: [WorkspaceController, ProgressController, ScheduleController],
  providers: [WorkspaceService, GrokScannerService, ScheduleService],
  exports: [WorkspaceService, GrokScannerService, ScheduleService],
})
export class WorkspaceModule {}
