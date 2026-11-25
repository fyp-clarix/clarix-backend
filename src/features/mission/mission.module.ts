import { Module } from '@nestjs/common';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { EventAssignmentController } from './event-assignment/event-assignment.controller.js';
import { EventAssignmentRepository } from './event-assignment/event-assignment.repository.js';
import { EventAssignmentService } from './event-assignment/event-assignment.service.js';
import { OwnerEventAssignmentController } from './event-assignment/owner-event-assignment.controller.js';
import { MissionRepository } from './mission.repository.js';

// S4 manual allocation and missions: proposed portions of event stock, the owner's decision, the
// commitment and mission it creates, volunteers, completion with proof, and cancellation.
// MembershipModule provides @OrgRoles; StorageModule (global) provides StorageService and ProofStorageService.
// TODO: add MissionService and its controllers.
@Module({
  imports: [MembershipModule, ActivityLogModule],
  controllers: [EventAssignmentController, OwnerEventAssignmentController],
  providers: [EventAssignmentService, EventAssignmentRepository, MissionRepository],
})
export class MissionModule {}
