import type { MediaUrl } from '../storage/storage.service.js';
import type { DonationReceiptDto, DonationResponseDto } from './dto/donation-response.dto.js';
import type { DonationView, ReceiptView } from './donation.repository.js';

// Stored decimals carry trailing zeros ("150.000000000000000000"); responses don't.
const trim = (amount: { toFixed(): string }) => {
  const fixed = amount.toFixed();
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
};

export function toDonationResponse(view: DonationView, media: MediaUrl): DonationResponseDto {
  const { item, transfer } = view;
  const organization = item.fundsRecipientWallet?.organization;
  return {
    id: view.id,
    status: view.status,
    tokenAmount: trim(view.tokenAmount),
    network: transfer.recipientWallet.network,
    chainTxHash: transfer.chainTxHash,
    item: { id: item.id, description: item.description, request: item.request },
    // A member recipient is never named (2026-11-26).
    recipient: organization
      ? { type: 'ORGANIZATION', organization: { id: organization.id, name: organization.name, logoUrl: media(organization.logoKey) } }
      : { type: 'MEMBER' },
    createdAt: view.createdAt.toISOString(),
    confirmedAt: view.confirmedAt?.toISOString() ?? null,
  };
}

// Only confirmed donations become receipts, so the hash and time are always set.
export function toDonationReceipt(view: ReceiptView): DonationReceiptDto {
  return {
    id: view.id,
    tokenAmount: trim(view.tokenAmount),
    network: view.transfer.recipientWallet.network,
    chainTxHash: view.transfer.chainTxHash!,
    confirmedAt: view.confirmedAt!.toISOString(),
  };
}
