import { Prisma } from '../../generated/prisma/client.js';
import type { MediaUrl } from '../storage/storage.service.js';
import type { PublicRequestDto } from './dto/public-event.dto.js';
import type { RequestItemResponseDto, RequestResponseDto } from './dto/request-response.dto.js';
import { toDonationReceipt } from '../donation/donation.mappers.js';
import type { ItemProgress, ItemView, PublicRequestView, RequestView } from './request.repository.js';

// Prisma returns Decimals and Dates; the API sends exact decimal strings, plain coordinates and ISO dates.

const ZERO = new Prisma.Decimal(0);
const NO_PROGRESS: ItemProgress = { completed: ZERO, committed: ZERO, pending: ZERO, hasContribution: false, completedPortions: 0, photoCount: 0, receipts: [] };

function location({ latitude, longitude, ...place }: RequestView['location']) {
  return { ...place, latitude: latitude.toNumber(), longitude: longitude.toNumber() };
}

function requester(organization: { id: string; name: string; logoKey: string | null } | null, media: MediaUrl) {
  if (!organization) return { type: 'MEMBER' as const, organization: null };
  const { logoKey, ...org } = organization;
  return { type: 'ORGANIZATION' as const, organization: { ...org, logoUrl: media(logoKey) } };
}

function item({ fundsRecipientWalletId: _recipient, targetQuantity, ...rest }: ItemView, progress: ItemProgress = NO_PROGRESS): RequestItemResponseDto {
  // Never below zero, even if a target was raised and later commitments overshoot it.
  const available = Prisma.Decimal.max(ZERO, targetQuantity.minus(progress.completed).minus(progress.committed).minus(progress.pending));
  return {
    ...rest,
    targetQuantity: targetQuantity.toString(),
    hasContribution: progress.hasContribution,
    progress: {
      completedQuantity: progress.completed.toString(),
      committedQuantity: progress.committed.toString(),
      pendingQuantity: progress.pending.toString(),
      availableQuantity: available.toString(),
    },
    proof: { completedPortions: progress.completedPortions, photoCount: progress.photoCount, label: 'contributor-submitted' },
    receipts: progress.receipts.map(toDonationReceipt),
  };
}

function request(view: RequestView, progress: Map<string, ItemProgress>, media: MediaUrl): RequestResponseDto {
  return {
    id: view.id,
    event: view.event,
    title: view.title,
    description: view.description,
    status: view.status,
    location: location(view.location),
    requester: requester(view.requestingOrganization, media),
    submittedBy: { id: view.submittedBy.id, displayName: view.submittedBy.displayName, avatarUrl: media(view.submittedBy.avatarKey) },
    items: view.items.map((row) => item(row, progress.get(row.id))),
    createdAt: view.createdAt.toISOString(),
    updatedAt: view.updatedAt.toISOString(),
  };
}

// The public projection: no submitter, no wallet, no editing state.
function publicRequest(view: PublicRequestView, progress: Map<string, ItemProgress>, media: MediaUrl): PublicRequestDto {
  return {
    id: view.id,
    title: view.title,
    description: view.description,
    status: view.status,
    location: location(view.location),
    requester: requester(view.requestingOrganization, media),
    items: view.items.map((row) => {
      const { hasContribution: _locked, ...shown } = item({ ...row, fundsRecipientWalletId: null }, progress.get(row.id));
      return shown;
    }),
    createdAt: view.createdAt.toISOString(),
  };
}

export const toRequestResponse = { item, request, publicRequest };
