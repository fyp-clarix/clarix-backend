import { Prisma } from '../../generated/prisma/client.js';
import type { PublicRequestDto } from './dto/public-event.dto.js';
import type { RequestItemResponseDto, RequestResponseDto } from './dto/request-response.dto.js';
import type { ItemProgress, ItemView, PublicRequestView, RequestView } from './request.repository.js';

// Prisma returns Decimals and Dates; the API sends exact decimal strings, plain coordinates and ISO dates.

const ZERO = new Prisma.Decimal(0);
const NO_PROGRESS: ItemProgress = { completed: ZERO, committed: ZERO, hasContribution: false };

function location({ latitude, longitude, ...place }: RequestView['location']) {
  return { ...place, latitude: latitude.toNumber(), longitude: longitude.toNumber() };
}

function requester(organization: { id: string; name: string } | null) {
  return { type: organization ? ('ORGANIZATION' as const) : ('MEMBER' as const), organization };
}

function item({ fundsRecipientWalletId: _recipient, targetQuantity, ...rest }: ItemView, progress: ItemProgress = NO_PROGRESS): RequestItemResponseDto {
  // Never below zero, even if a target was raised and later commitments overshoot it.
  const available = Prisma.Decimal.max(ZERO, targetQuantity.minus(progress.completed).minus(progress.committed));
  return {
    ...rest,
    targetQuantity: targetQuantity.toString(),
    hasContribution: progress.hasContribution,
    progress: {
      completedQuantity: progress.completed.toString(),
      committedQuantity: progress.committed.toString(),
      availableQuantity: available.toString(),
    },
  };
}

function request(view: RequestView, progress: Map<string, ItemProgress>): RequestResponseDto {
  return {
    id: view.id,
    event: view.event,
    title: view.title,
    description: view.description,
    status: view.status,
    location: location(view.location),
    requester: requester(view.requestingOrganization),
    submittedBy: view.submittedBy,
    items: view.items.map((row) => item(row, progress.get(row.id))),
    createdAt: view.createdAt.toISOString(),
    updatedAt: view.updatedAt.toISOString(),
  };
}

// The public projection: no submitter, no wallet, no editing state.
function publicRequest(view: PublicRequestView, progress: Map<string, ItemProgress>): PublicRequestDto {
  return {
    id: view.id,
    title: view.title,
    description: view.description,
    status: view.status,
    location: location(view.location),
    requester: requester(view.requestingOrganization),
    items: view.items.map((row) => {
      const { hasContribution: _locked, ...shown } = item({ ...row, fundsRecipientWalletId: null }, progress.get(row.id));
      return shown;
    }),
    createdAt: view.createdAt.toISOString(),
  };
}

export const toRequestResponse = { item, request, publicRequest };
