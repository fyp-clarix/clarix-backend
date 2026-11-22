import { Module } from '@nestjs/common';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { InventoryModule } from '../organization/inventory/inventory.module.js';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { AdminEventController } from './admin-event.controller.js';
import { EventParticipationService } from './event-participation.service.js';
import { EventController } from './event.controller.js';
import { EventRepository } from './event.repository.js';
import { EventService } from './event.service.js';
import { OrganizationEventController } from './organization-event.controller.js';

// S2 official events. MembershipModule provides @OrgRoles and the named-lead check;
// InventoryModule moves declared stock out of an organization's inventory.
@Module({
  imports: [MembershipModule, InventoryModule, ActivityLogModule],
  controllers: [AdminEventController, EventController, OrganizationEventController],
  providers: [EventService, EventParticipationService, EventRepository],
})
export class EventModule {}
