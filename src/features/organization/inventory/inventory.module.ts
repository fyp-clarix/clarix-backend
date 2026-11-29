import { Module } from '@nestjs/common';
import { MembershipModule } from '../membership/membership.module.js';
import { InventoryController } from './controllers/inventory.controller.js';
import { InventoryRepository } from './inventory.repository.js';
import { InventoryService } from './inventory.service.js';
import { LookupModule } from '../../lookup/lookup.module.js';
import { DomainEventModule } from '../../domain-event/domain-event.module.js';

// Organization inventory on organizations/:orgId/inventory. MembershipModule provides what
// @OrgRoles needs; LookupModule validates categories, units and locations. Exports InventoryService
// so events can take declared stock out of an organization's inventory.
@Module({
  imports: [MembershipModule, LookupModule, DomainEventModule],
  controllers: [InventoryController],
  providers: [InventoryService, InventoryRepository],
  exports: [InventoryService],
})
export class InventoryModule {}
