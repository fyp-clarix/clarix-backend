import { Module } from '@nestjs/common';
import { DomainEventModule } from '../domain-event/domain-event.module.js';
import { InventoryModule } from '../organization/inventory/inventory.module.js';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { AdminEventController } from './controllers/admin-event.controller.js';
import { EventParticipationService } from './event-participation.service.js';
import { EventController } from './controllers/event.controller.js';
import { EventRepository } from './event.repository.js';
import { EventService } from './event.service.js';
import { OrganizationEventController } from './controllers/organization-event.controller.js';

// S2 official events. MembershipModule provides @OrgRoles and the named-lead check;
// InventoryModule moves declared stock out of an organization's inventory.
@Module({
  imports: [MembershipModule, InventoryModule, DomainEventModule],
  controllers: [AdminEventController, EventController, OrganizationEventController],
  providers: [EventService, EventParticipationService, EventRepository],
  exports: [EventService, EventParticipationService],
})
export class EventModule {}
