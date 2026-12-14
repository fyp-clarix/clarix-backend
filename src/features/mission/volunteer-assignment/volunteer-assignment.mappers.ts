import type { MyVolunteerAssignmentView } from '../mission.repository.js';
import type { MyVolunteerAssignmentDto } from './dto/my-volunteer-assignments.dto.js';
import { eventOf } from '../../request/request-event.js';

// One offer as the volunteer sees it: enough of the mission to decide, without the other volunteers or proof.
export function toMyVolunteerAssignment(
  view: MyVolunteerAssignmentView,
): MyVolunteerAssignmentDto {
  const { mission } = view;
  const { item } = mission.commitment;
  const { request } = item;

  return {
    id: view.id,
    status: view.status,
    offeredAt: view.offeredAt.toISOString(),
    acceptedAt: view.acceptedAt?.toISOString() ?? null,
    mission: {
      id: mission.id,
      status: mission.status,
      quantity: mission.commitment.acceptedQuantity.toString(),
      item: { description: item.description, unit: item.unit },
      request: { title: request.title, location: request.location },
      event: eventOf(request.event),
    },
  };
}
