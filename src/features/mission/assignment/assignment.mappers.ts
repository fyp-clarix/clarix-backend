import type { MediaUrl } from '../../storage/storage.service.js';
import type { AssignmentResponseDto } from '../dto/assignment-response.dto.js';
import type { AssignmentView } from './assignment.repository.js';

// Prisma returns Decimals, Dates and media keys; the API sends exact decimal strings, ISO dates and URLs.
// Decisions are the organizations' (2026-11-25), so the stock owner is named, never the person who decided.
export function toAssignmentResponse(view: AssignmentView, media: MediaUrl): AssignmentResponseDto {
  const { item, stockContribution } = view;
  const owner = stockContribution.participation.organization;
  const { inventory } = stockContribution;

  return {
    id: view.id,
    status: view.status,
    quantity: view.quantity.toString(),
    eventId: item.request.eventId,
    // Only what the DTO declares: the request's eventId moves to the top level.
    item: {
      id: item.id,
      description: item.description,
      unit: item.unit,
      category: item.category,
      request: { id: item.request.id, title: item.request.title },
    },
    stock: {
      contributionId: stockContribution.id,
      owner: { id: owner.id, name: owner.name, logoUrl: media(owner.logoKey) },
      inventory: { id: inventory.id, name: inventory.name, unit: inventory.unit, imageUrl: media(inventory.imageKey) },
    },
    // Set once the owner accepted: the assignment points at its commitment, which has the mission.
    missionId: view.commitment?.mission?.id ?? null,
    createdAt: view.createdAt.toISOString(),
    ownerDecidedAt: view.ownerDecidedAt?.toISOString() ?? null,
  };
}
