import { Global, Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { IamController } from './iam.controller';
import { IamAuthGuard } from './iam.guard';
import { IamService } from './iam.service';

@Global()
@Module({
  imports: [AdminModule],
  controllers: [IamController],
  providers: [IamService, IamAuthGuard],
  exports: [IamService, IamAuthGuard],
})
export class IamModule {}
