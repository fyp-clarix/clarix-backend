import { Module } from '@nestjs/common';
import { ActivityLogModule } from '../activity-log/activity-log.module.js';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { AssignmentRepository } from './assignment/assignment.repository.js';
import { MissionRepository } from './mission.repository.js';
import { AssignmentService } from './assignment/assignment.service.js';
import { StorageModule } from '../storage/storage.module.js';

// S4 manual allocation and missions: proposed portions of event stock, the owner's decision, the
// commitment and mission it creates, volunteers, completion with proof, and cancellation.
// MembershipModule provides @OrgRoles; StorageModule (global) provides ProofStorageService.
// TODO: add AssignmentService, MissionService and their controllers to providers and controllers.
@Module({
  imports: [MembershipModule, ActivityLogModule, StorageModule],
  providers: [AssignmentService, AssignmentRepository, MissionRepository],
})
export class MissionModule {}
