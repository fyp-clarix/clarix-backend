import { Module } from '@nestjs/common';
import { DomainEventModule } from '../domain-event/domain-event.module.js';
import { LookupModule } from '../lookup/lookup.module.js';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { AppealController } from './controllers/appeal.controller.js';
import { PublicAppealController } from './public-appeal/controllers/public-appeal.controller.js';
import { PublicAppealService } from './public-appeal/public-appeal.service.js';
import { EventRequestController } from './controllers/event-request.controller.js';
import { OrganizationRequestController } from './controllers/organization-request.controller.js';
import { PublicEventController } from './public-event/controllers/public-event.controller.js';
import { PublicEventService } from './public-event/public-event.service.js';
import { RequestController } from './controllers/request.controller.js';
import { RequestRepository } from './request.repository.js';
import { RequestService } from './request.service.js';

// S3 aid requests inside events, appeals outside them (2026-12-01), and the public event and appeal views. LookupModule validates categories, units
// and places; MembershipModule provides @OrgRoles and the organization-requester check.
@Module({
  imports: [MembershipModule, LookupModule, DomainEventModule],
  controllers: [EventRequestController, AppealController, RequestController, OrganizationRequestController, PublicEventController, PublicAppealController],
  providers: [RequestService, PublicEventService, PublicAppealService, RequestRepository],
  exports: [RequestService, PublicEventService, PublicAppealService],
})
export class RequestModule {}
