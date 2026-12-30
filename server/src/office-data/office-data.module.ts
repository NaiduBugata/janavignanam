import { Module } from '@nestjs/common';
import { OfficeDataController } from './office-data.controller';
import { OfficeDataExtractorService } from './office-data.extractor';
import { OfficeDataService } from './office-data.service';

@Module({
  controllers: [OfficeDataController],
  providers: [OfficeDataService, OfficeDataExtractorService],
  exports: [OfficeDataService],
})
export class OfficeDataModule {}
