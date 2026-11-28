import { Module } from '@nestjs/common';
import { LookupController } from './controllers/lookup.controller.js';
import { LookupRepository } from './lookup.repository.js';
import { LookupService } from './lookup.service.js';

// Seeded reference data shared by features: resource categories and public places.
// Imported by inventory now and by requests in S3.
@Module({
  controllers: [LookupController],
  providers: [LookupService, LookupRepository],
  exports: [LookupService],
})
export class LookupModule {}
