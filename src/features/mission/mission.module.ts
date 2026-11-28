import { Module } from '@nestjs/common';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { EventAssignmentController } from './event-assignment/controllers/event-assignment.controller.js';
import { EventAssignmentRepository } from './event-assignment/event-assignment.repository.js';
import { EventAssignmentService } from './event-assignment/event-assignment.service.js';
import { OwnerEventAssignmentController } from './event-assignment/controllers/owner-event-assignment.controller.js';
import { EventMissionController } from './controllers/event-mission.controller.js';
import { MissionController } from './controllers/mission.controller.js';
import { MissionRepository } from './mission.repository.js';
import { MissionService } from './mission.service.js';
import { OrganizationMissionController } from './controllers/organization-mission.controller.js';
import { RequestMissionController } from './controllers/request-mission.controller.js';
import { VolunteerAssignmentController } from './volunteer-assignment/controllers/volunteer-assignment.controller.js';
import { VolunteerAssignmentService } from './volunteer-assignment/volunteer-assignment.service.js';

@Module({
  imports: [MembershipModule, ActivityLogModule],
  controllers: [
    EventAssignmentController,
    OwnerEventAssignmentController,
    MissionController,
    OrganizationMissionController,
    EventMissionController,
    RequestMissionController,
    VolunteerAssignmentController,
  ],
  providers: [EventAssignmentService, EventAssignmentRepository, MissionService, VolunteerAssignmentService, MissionRepository],
})
export class MissionModule {}
