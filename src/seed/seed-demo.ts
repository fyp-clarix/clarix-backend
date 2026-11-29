// Fills the database with one synthetic flood-relief scenario (docs/design-plan.md, reference
// scenario), so every table except AuthSession has realistic rows. Sessions come only from signing in.
// Usage: npm run db:seed:demo   (needs SEED_PASSWORD and the lookup data from npm run db:seed:lookup)
//
// All-or-nothing, and refuses to run twice: ActivityLog is append-only, so a seeded database
// cannot be cleaned up and reseeded in place. Tables for slices not built yet (S2 onwards) hold
// rows no feature reads. Transaction hashes are made up and do not exist on Sepolia, so never
// use these rows as evaluation evidence.
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { z } from 'zod';
import { AppModule } from '../app.module.js';
import { recordActivityLogSchema, type RecordActivityLogInput } from '../features/activity-log/activity-log.types.js';
import { notificationKinds, notifySpecSchema } from '../features/notification/notification.types.js';
import { PasswordService } from '../features/auth/services/password.service.js';
import { WalletService } from '../features/wallet/wallet.service.js';
import { generatedWalletSchema } from '../features/wallet/wallet.types.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Tx = Prisma.TransactionClient;

const RULE_VERSION = 'seed-demo-v1';
const MARKER_EMAIL = 'demo.admin@example.com';
// A placeholder: npm run db:seed:media stores the proof photo and replaces every "seed/" reference.
const SEED_PROOF_REF = 'seed/proofs/food-handover.jpg';

// The ids prisma/seed-lookup.sql gives its places.
const PLACE = {
  bukitJalil: '019a4b00-0000-7000-8000-000000000101',
  kotaBharu: '019a4b00-0000-7000-8000-000000000102',
  kualaNerus: '019a4b00-0000-7000-8000-000000000103',
  kuantan: '019a4b00-0000-7000-8000-000000000104',
};

const PEOPLE = {
  admin: { email: MARKER_EMAIL, displayName: 'Demo System Admin', platformRole: 'SYSTEM_ADMIN' },
  leadAdmin: { email: 'demo.lead.admin@example.com', displayName: 'Demo Lead Org Admin' },
  leadCoordinator: { email: 'demo.lead.coordinator@example.com', displayName: 'Demo Lead Coordinator' },
  leadVolunteer: { email: 'demo.lead.volunteer@example.com', displayName: 'Demo Lead Volunteer' },
  partnerAdmin: { email: 'demo.partner.admin@example.com', displayName: 'Demo Partner Org Admin' },
  partnerCoordinator: { email: 'demo.partner.coordinator@example.com', displayName: 'Demo Partner Coordinator' },
  partnerVolunteer: { email: 'demo.partner.volunteer@example.com', displayName: 'Demo Partner Volunteer' },
  donor: { email: 'demo.donor@example.com', displayName: 'Demo Donor' },
  requester: { email: 'demo.requester@example.com', displayName: 'Demo Requester' },
  applicant: { email: 'demo.applicant@example.com', displayName: 'Demo Pending Applicant' },
  rejected: { email: 'demo.rejected@example.com', displayName: 'Demo Rejected Applicant' },
} as const;
type Person = keyof typeof PEOPLE;

// [owner, name, category code, unit, place, free quantity, low-stock threshold]. Contributed stock is already
// moved out of the free quantity. Some rows sit at or below their threshold, and a null threshold means no alert.
const STOCK = [
  ['lead', 'Family food pack', 'FOOD', 'pack', PLACE.kotaBharu, '60', '80'],
  ['lead', 'Rice', 'FOOD', 'kg', PLACE.kotaBharu, '850', '200'],
  ['lead', 'Bottled water 1.5 L', 'WATER', 'bottle', PLACE.kotaBharu, '200', '100'],
  ['lead', 'Bulk drinking water', 'WATER', 'litre', PLACE.kuantan, '5000', null],
  ['lead', 'Paracetamol 500 mg', 'MEDICAL_SUPPLIES', 'box', PLACE.kotaBharu, '60', '20'],
  ['lead', 'Sterile bandages', 'MEDICAL_SUPPLIES', 'box', PLACE.kotaBharu, '45', '50'],
  ['lead', 'First aid kit', 'MEDICAL_SUPPLIES', 'kit', PLACE.bukitJalil, '35', '10'],
  ['lead', 'Tarpaulin sheet', 'SHELTER_SUPPLIES', 'piece', PLACE.kualaNerus, '150', null],
  ['lead', 'Adult T-shirt', 'CLOTHING', 'piece', PLACE.bukitJalil, '500', null],
  ['lead', 'Sanitary pads', 'HYGIENE', 'pack', PLACE.kuantan, '320', null],
  ['lead', 'Flood cleanup crew', 'CLEANUP', 'person', PLACE.kotaBharu, '4', '3'],
  ['lead', 'Aluminium flood boat', 'TRANSPORT', 'boat', PLACE.kualaNerus, '2', null],
  ['partner', 'Family food pack', 'FOOD', 'pack', PLACE.kualaNerus, '80', null],
  ['partner', 'Instant noodles', 'FOOD', 'pack', PLACE.kualaNerus, '1200', '300'],
  ['partner', 'Bottled water 1.5 L', 'WATER', 'bottle', PLACE.kualaNerus, '100', '150'],
  ['partner', 'Family tent', 'SHELTER_SUPPLIES', 'set', PLACE.kualaNerus, '40', '10'],
  ['partner', 'Family hygiene kit', 'HYGIENE', 'kit', PLACE.kuantan, '90', null],
  ['partner', '4WD supply truck', 'TRANSPORT', 'truck', PLACE.kotaBharu, '3', '1'],
] as const;

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
const fakeHash = (label: string) => `0x${createHash('sha256').update(`clarix-seed:${label}`).digest('hex')}`;

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data with NODE_ENV=production');
  const password = z.string().min(12).safeParse(process.env.SEED_PASSWORD);
  if (!password.success) throw new Error('Set SEED_PASSWORD (at least 12 characters): every demo account signs in with it');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const prisma = app.get(PrismaService, { strict: false });
    const passwords = app.get(PasswordService, { strict: false });
    const wallets = app.get(WalletService, { strict: false });

    console.log(`Target database host: ${new URL(process.env.DATABASE_URL ?? '').hostname}`);

    if (await prisma.account.findUnique({ where: { email: MARKER_EMAIL }, select: { id: true } })) {
      console.log('Demo data is already present; nothing changed.');
      return;
    }

    const walletData = () => {
      const { address, keyVersion, encryptedPrivateKey: key } = generatedWalletSchema.parse(wallets.generateWallet());
      return {
        address,
        keyVersion,
        // Database format, as in WalletService: nonce(12 bytes) || ciphertext || authentication tag(16 bytes).
        encryptedPrivateKey: Buffer.concat([Buffer.from(key.iv, 'hex'), Buffer.from(key.encryptedKey, 'hex'), Buffer.from(key.authTag, 'hex')]),
      };
    };

    // Slow work happens before the transaction opens.
    const prepared = [] as { person: Person; passwordHash: string; wallet: ReturnType<typeof walletData> }[];
    for (const person of Object.keys(PEOPLE) as Person[]) {
      prepared.push({ person, passwordHash: await passwords.hash(password.data), wallet: walletData() });
    }
    // Every organization gets its wallet when it is created, pending and rejected ones included (2026-11-26).
    const orgWallets = { lead: walletData(), partner: walletData(), pending: walletData(), refused: walletData() };

    await prisma.$transaction((tx) => seed(tx, prepared, orgWallets), { maxWait: 20_000, timeout: 180_000 });

    console.log(`Seeded ${prepared.length} demo accounts, all using SEED_PASSWORD:`);
    for (const { person } of prepared) console.log(`  ${PEOPLE[person].email}`);
  } finally {
    await app.close();
  }
}

type WalletRow = { address: string; keyVersion: number; encryptedPrivateKey: Buffer<ArrayBuffer> };

async function seed(tx: Tx, prepared: { person: Person; passwordHash: string; wallet: WalletRow }[], orgWallets: Record<'lead' | 'partner' | 'pending' | 'refused', WalletRow>) {
  const log = (input: RecordActivityLogInput, occurredAt: Date) =>
    tx.activityLog.create({ data: { ...recordActivityLogSchema.parse(input), occurredAt } });

  // For actions of slices not built yet, which the registry does not know.
  const logPlanned = (action: string, actorId: string, subjectType: string, subjectId: string, occurredAt: Date) =>
    tx.activityLog.create({ data: { action, actorId, subjectType, subjectId, occurredAt } });

  // ── Lookups ──
  const categories = await tx.resourceCategory.findMany({ select: { id: true, code: true } });
  const places = await tx.location.count({ where: { id: { in: Object.values(PLACE) } } });
  if (categories.length === 0 || places !== Object.keys(PLACE).length) throw new Error('Lookup data is missing: run npm run db:seed:lookup first');
  const category = (code: string) => {
    const row = categories.find((c) => c.code === code);
    if (!row) throw new Error(`Missing category ${code}: run npm run db:seed:lookup first`);
    return row.id;
  };

  // ── Accounts and personal wallets ──
  const id = {} as Record<Person, string>;
  const wallet = {} as Record<Person, string>;
  for (const { person, passwordHash, wallet: walletRow } of prepared) {
    const { email, displayName, ...rest } = PEOPLE[person];
    const createdAt = daysAgo(30);
    const account = await tx.account.create({
      data: { email, displayName, passwordHash, createdAt, ...rest, personalWallet: { create: { ...walletRow, createdAt } } },
      select: { id: true, platformRole: true, personalWallet: { select: { id: true } } },
    });
    id[person] = account.id;
    wallet[person] = account.personalWallet!.id;
    await log(
      { action: 'ACCOUNT_REGISTERED', actorId: account.id, subjectType: 'Account', subjectId: account.id, safeAfter: { platformRole: account.platformRole, status: 'ACTIVE' } },
      createdAt,
    );
  }

  // ── Organizations: one lead, one partner, one still pending, one rejected ──
  const reviewedAt = daysAgo(25);
  const applied = async (applicantId: string, createdAt: Date, org: { id: string; type: 'NGO' | 'GOVERNMENT_AGENCY' }) =>
    log({ action: 'ORGANIZATION_APPLIED', actorId: applicantId, subjectType: 'Organization', subjectId: org.id, safeAfter: { type: org.type, verificationStatus: 'PENDING' } }, createdAt);

  const verified = async (name: string, type: 'NGO' | 'GOVERNMENT_AGENCY', applicantId: string, walletRow: WalletRow, reason: string) => {
    const createdAt = daysAgo(28);
    const org = await tx.organization.create({
      data: {
        name, type, applicantId, createdAt, reviewedAt, verificationStatus: 'VERIFIED', reviewReason: reason,
        verificationEvidenceRef: 'seed/evidence/registration-certificate.pdf',
        wallet: { create: { ...walletRow, createdAt } },
      },
      select: { id: true, type: true, wallet: { select: { id: true } } },
    });
    await applied(applicantId, createdAt, org);
    await log(
      { action: 'ORGANIZATION_APPROVED', actorId: id.admin, subjectType: 'Organization', subjectId: org.id, reason, safeBefore: { verificationStatus: 'PENDING' }, safeAfter: { verificationStatus: 'VERIFIED' } },
      reviewedAt,
    );
    return org;
  };

  const lead = await verified('Pertubuhan Bantuan Contoh Kelantan (demo)', 'NGO', id.leadAdmin, orgWallets.lead, 'Synthetic registration evidence checked for the demo.');
  const partner = await verified('Agensi Bantuan Contoh Terengganu (demo)', 'GOVERNMENT_AGENCY', id.partnerAdmin, orgWallets.partner, 'Synthetic agency letter checked for the demo.');
  const org = { lead, partner };

  const pending = await tx.organization.create({
    data: {
      name: 'Kumpulan Sukarela Contoh Pahang (demo)', type: 'NGO', applicantId: id.applicant, createdAt: daysAgo(2), verificationEvidenceRef: 'seed/evidence/pending-application.pdf',
      wallet: { create: { ...orgWallets.pending, createdAt: daysAgo(2) } },
    },
    select: { id: true, type: true },
  });
  await applied(id.applicant, daysAgo(2), pending);

  const rejectReason = 'The synthetic evidence does not show a registered organization.';
  const refused = await tx.organization.create({
    data: {
      name: 'Persatuan Contoh Ditolak (demo)', type: 'NGO', applicantId: id.rejected, createdAt: daysAgo(20), verificationStatus: 'REJECTED', reviewReason: rejectReason, reviewedAt: daysAgo(18), verificationEvidenceRef: 'seed/evidence/rejected-application.pdf',
      wallet: { create: { ...orgWallets.refused, createdAt: daysAgo(20) } },
    },
    select: { id: true, type: true },
  });
  await applied(id.rejected, daysAgo(20), refused);
  await log(
    { action: 'ORGANIZATION_REJECTED', actorId: id.admin, subjectType: 'Organization', subjectId: refused.id, reason: rejectReason, safeBefore: { verificationStatus: 'PENDING' }, safeAfter: { verificationStatus: 'REJECTED' } },
    daysAgo(18),
  );

  // ── Memberships ──
  const member = async (organizationId: string, person: Person, role: 'ORG_ADMIN' | 'LEAD_COORDINATOR' | 'COORDINATOR' | 'STAFF', actor: Person, volunteerEnabled = false) => {
    const row = await tx.organizationMembership.create({ data: { organizationId, accountId: id[person], role, volunteerEnabled, joinedAt: reviewedAt }, select: { id: true } });
    await log(
      { action: 'MEMBERSHIP_ADDED', actorId: id[actor], subjectType: 'OrganizationMembership', subjectId: row.id, safeAfter: { organizationId, accountId: id[person], role, status: 'ACTIVE' } },
      reviewedAt,
    );
    return row.id;
  };
  await member(lead.id, 'leadAdmin', 'ORG_ADMIN', 'admin');
  await member(lead.id, 'leadCoordinator', 'LEAD_COORDINATOR', 'leadAdmin');
  const leadVolunteerMembership = await member(lead.id, 'leadVolunteer', 'STAFF', 'leadAdmin', true);
  await member(partner.id, 'partnerAdmin', 'ORG_ADMIN', 'admin');
  await member(partner.id, 'partnerCoordinator', 'COORDINATOR', 'partnerAdmin');
  const partnerVolunteerMembership = await member(partner.id, 'partnerVolunteer', 'STAFF', 'partnerAdmin', true);

  const former = await tx.organizationMembership.create({
    data: { organizationId: partner.id, accountId: id.rejected, role: 'STAFF', status: 'INACTIVE', joinedAt: daysAgo(24), endedAt: daysAgo(12) },
    select: { id: true },
  });
  await log({ action: 'MEMBERSHIP_DEACTIVATED', actorId: id.partnerAdmin, subjectType: 'OrganizationMembership', subjectId: former.id, safeBefore: { status: 'ACTIVE' }, safeAfter: { status: 'INACTIVE' } }, daysAgo(12));

  // ── Inventory ──
  const inventory = new Map<string, string>();
  for (const [owner, name, code, unit, locationId, availableQuantity, lowStockThreshold] of STOCK) {
    const categoryId = category(code);
    const row = await tx.organizationInventory.create({ data: { organizationId: org[owner].id, categoryId, locationId, name, unit, availableQuantity, lowStockThreshold }, select: { id: true } });
    inventory.set(`${owner}:${name}`, row.id);
    await log(
      {
        action: 'INVENTORY_CREATED',
        actorId: id[owner === 'lead' ? 'leadAdmin' : 'partnerAdmin'],
        subjectType: 'OrganizationInventory',
        subjectId: row.id,
        safeAfter: { organizationId: org[owner].id, categoryId, locationId, name, unit, availableQuantity, lowStockThreshold },
      },
      daysAgo(22),
    );
  }

  // ── Events: one running, one still waiting for a lead ──
  const event = await tx.event.create({
    data: { createdById: id.admin, title: 'Simulated flood relief: Kota Bharu', description: 'Synthetic demonstration event. Not a real disaster or live request for aid.', status: 'ACTIVE', createdAt: daysAgo(14) },
    select: { id: true },
  });
  const waiting = await tx.event.create({
    data: { createdById: id.admin, title: 'Simulated flood relief: Kuantan', description: 'Synthetic demonstration event awaiting its lead organization.', createdAt: daysAgo(1) },
    select: { id: true },
  });
  const leadInvitation = await tx.eventParticipation.create({ data: { eventId: waiting.id, organizationId: partner.id, invitedById: id.admin, role: 'LEAD', invitedAt: daysAgo(1) }, select: { id: true } });

  const leadParticipation = await tx.eventParticipation.create({
    data: { eventId: event.id, organizationId: lead.id, invitedById: id.admin, acceptedById: id.leadCoordinator, acceptedLeadId: id.leadCoordinator, role: 'LEAD', status: 'ACTIVE', invitedAt: daysAgo(14), acceptedAt: daysAgo(13) },
    select: { id: true },
  });
  const partnerParticipation = await tx.eventParticipation.create({
    data: { eventId: event.id, organizationId: partner.id, invitedById: id.leadCoordinator, acceptedById: id.partnerAdmin, role: 'PARTICIPANT', status: 'ACTIVE', invitedAt: daysAgo(13), acceptedAt: daysAgo(12) },
    select: { id: true },
  });

  const contribute = async (owner: 'lead' | 'partner', name: string, contributedQuantity: string, remainingQuantity: string) => {
    const row = await tx.eventStockContribution.create({
      data: {
        participationId: owner === 'lead' ? leadParticipation.id : partnerParticipation.id,
        inventoryId: inventory.get(`${owner}:${name}`)!,
        contributedQuantity, remainingQuantity, createdAt: daysAgo(12),
      },
      select: { id: true },
    });
    return row.id;
  };
  const stock = {
    leadFood: await contribute('lead', 'Family food pack', '100', '60'),
    partnerFood: await contribute('partner', 'Family food pack', '120', '60'),
    leadWater: await contribute('lead', 'Bottled water 1.5 L', '400', '400'), // its 200-bottle portion was cancelled and released
    partnerWater: await contribute('partner', 'Bottled water 1.5 L', '300', '300'),
    leadCleanup: await contribute('lead', 'Flood cleanup crew', '12', '9'),
  };

  // ── Requests: a member's, the partner organization's shortfall, the lead organization's ──
  const request = (data: Omit<Prisma.AidRequestUncheckedCreateInput, 'eventId'>) => tx.aidRequest.create({ data: { ...data, eventId: event.id }, select: { id: true } });
  const item = (requestId: string, data: Omit<Prisma.RequestItemUncheckedCreateInput, 'requestId'>) => tx.requestItem.create({ data: { ...data, requestId }, select: { id: true } }).then((row) => row.id);

  const memberRequest = await request({ submittedById: id.requester, locationId: PLACE.kotaBharu, title: 'Food packs for evacuees at the stadium relief point', description: 'Synthetic request: families sheltering at the public relief point need food packs.', createdAt: daysAgo(11) });
  const partnerRequest = await request({ submittedById: id.partnerCoordinator, requestingOrganizationId: partner.id, locationId: PLACE.kualaNerus, title: 'Drinking water shortfall at the agency depot', description: 'Synthetic request: the agency cannot cover its own water distribution.', createdAt: daysAgo(10) });
  const leadRequest = await request({ submittedById: id.leadCoordinator, requestingOrganizationId: lead.id, locationId: PLACE.kuantan, title: 'Cleanup help and basic medicine', description: 'Synthetic request: post-flood cleanup at a public site and restocking of basic medicine.', createdAt: daysAgo(9) });

  const foodItem = await item(memberRequest.id, { categoryId: category('FOOD'), type: 'GOODS', description: 'Family food packs', targetQuantity: '100', unit: 'pack', createdAt: daysAgo(11) });
  const memberFunds = await item(memberRequest.id, { categoryId: category('MONETARY'), type: 'FUNDS', description: 'Funds for cooking fuel', targetQuantity: '150', unit: 'TRNSK', fundsRecipientWalletId: wallet.requester, status: 'TARGET_MET', createdAt: daysAgo(11) });
  const waterItem = await item(partnerRequest.id, { categoryId: category('WATER'), type: 'GOODS', description: 'Bottled drinking water', targetQuantity: '500', unit: 'bottle', createdAt: daysAgo(10) });
  const partnerFunds = await item(partnerRequest.id, { categoryId: category('MONETARY'), type: 'FUNDS', description: 'Funds for water transport', targetQuantity: '2000', unit: 'TRNSK', fundsRecipientWalletId: partner.wallet!.id, createdAt: daysAgo(10) });
  const cleanupItem = await item(leadRequest.id, { categoryId: category('CLEANUP'), type: 'SERVICE', description: 'Mud clearing at a public site (8 people for two days)', targetQuantity: '8', unit: 'person', createdAt: daysAgo(9) });
  const medicineItem = await item(leadRequest.id, { categoryId: category('MEDICAL_SUPPLIES'), type: 'GOODS', description: 'Paracetamol 500 mg', targetQuantity: '20', unit: 'box', createdAt: daysAgo(9) });

  // ── Allocations: the 40/60 food split, a cancelled portion, one awaiting the owner, one refused ──
  const allocate = async (input: {
    stockContributionId: string; itemId: string; contributor: string; quantity: string; decider: Person; day: number;
    commitment?: Partial<Prisma.CommitmentUncheckedCreateInput>; mission: 'CREATED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  }) => {
    const ownerDecidedAt = daysAgo(input.day);
    const commitment = await tx.commitment.create({ data: { itemId: input.itemId, contributorOrganizationId: input.contributor, acceptedQuantity: input.quantity, createdAt: ownerDecidedAt, ...input.commitment }, select: { id: true } });
    const mission = await tx.mission.create({ data: { commitmentId: commitment.id, status: input.mission, createdAt: ownerDecidedAt }, select: { id: true } });
    const assignment = await tx.eventAssignment.create({
      data: { stockContributionId: input.stockContributionId, itemId: input.itemId, proposedById: id.leadCoordinator, ownerDecidedById: id[input.decider], commitmentId: commitment.id, quantity: input.quantity, status: 'OWNER_ACCEPTED', createdAt: daysAgo(input.day + 1), ownerDecidedAt },
      select: { id: true },
    });
    return { commitmentId: commitment.id, missionId: mission.id, assignmentId: assignment.id };
  };

  const foodLead = await allocate({ stockContributionId: stock.leadFood, itemId: foodItem, contributor: lead.id, quantity: '40', decider: 'leadCoordinator', day: 8, mission: 'COMPLETED', commitment: { status: 'COMPLETED', completedAt: daysAgo(4) } });
  const foodPartner = await allocate({ stockContributionId: stock.partnerFood, itemId: foodItem, contributor: partner.id, quantity: '60', decider: 'partnerCoordinator', day: 7, mission: 'IN_PROGRESS' });
  const waterCancelled = await allocate({
    stockContributionId: stock.leadWater, itemId: waterItem, contributor: lead.id, quantity: '200', decider: 'leadCoordinator', day: 7, mission: 'CANCELLED',
    commitment: { status: 'CANCELLED', cancelledQuantity: '200', cancelledById: id.leadCoordinator, cancelledAt: daysAgo(5), cancellationReason: 'The transport booked for this portion became unavailable.' },
  });
  const cleanup = await allocate({ stockContributionId: stock.leadCleanup, itemId: cleanupItem, contributor: lead.id, quantity: '3', decider: 'leadCoordinator', day: 3, mission: 'CREATED' });

  await tx.eventAssignment.create({ data: { stockContributionId: stock.partnerWater, itemId: waterItem, proposedById: id.leadCoordinator, quantity: '150', createdAt: daysAgo(2) } });
  await tx.eventAssignment.create({ data: { stockContributionId: stock.partnerFood, itemId: foodItem, proposedById: id.leadCoordinator, ownerDecidedById: id.partnerCoordinator, quantity: '20', status: 'OWNER_REJECTED', createdAt: daysAgo(9), ownerDecidedAt: daysAgo(8) } });

  const declaration = await tx.completionDeclaration.create({ data: { commitmentId: foodLead.commitmentId, submittedById: id.leadVolunteer, claimedQuantity: '40', submittedAt: daysAgo(4) }, select: { id: true } });
  await tx.proofArtifact.create({ data: { declarationId: declaration.id, privateObjectRef: SEED_PROOF_REF, contentType: 'image/jpeg', byteSize: 204800, sha256: fakeHash('proof').slice(2), uploadedAt: daysAgo(4) } });

  await tx.volunteerAssignment.createMany({
    data: [
      { missionId: foodLead.missionId, membershipId: leadVolunteerMembership, status: 'ACCEPTED', offeredAt: daysAgo(8), acceptedAt: daysAgo(7) },
      { missionId: foodPartner.missionId, membershipId: partnerVolunteerMembership, status: 'ACCEPTED', offeredAt: daysAgo(7), acceptedAt: daysAgo(6) },
      { missionId: waterCancelled.missionId, membershipId: leadVolunteerMembership, status: 'ACCEPTED', offeredAt: daysAgo(7), acceptedAt: daysAgo(6) },
      { missionId: cleanup.missionId, membershipId: leadVolunteerMembership, offeredAt: daysAgo(1) },
    ],
  });

  // ── Agent output and human decisions ──
  const breakdown = (people: number, severity: number) => ({ peopleAffected: people, severity });
  await tx.urgencyAssessment.createMany({
    data: [
      { requestId: memberRequest.id, ruleVersion: RULE_VERSION, safeInputSnapshot: { itemCount: 2, category: 'FOOD' }, score: '82.50', scoreBreakdown: breakdown(50, 32.5), explanation: 'Food need at a public relief point with no earlier coverage.', assessedAt: daysAgo(11) },
      { requestId: partnerRequest.id, ruleVersion: RULE_VERSION, safeInputSnapshot: { itemCount: 2, category: 'WATER' }, score: '74.00', scoreBreakdown: breakdown(40, 34), explanation: 'Drinking water shortfall reported by a participating organization.', assessedAt: daysAgo(10) },
      {
        requestId: leadRequest.id, ruleVersion: RULE_VERSION, safeInputSnapshot: { itemCount: 2, category: 'CLEANUP' }, score: '45.25', scoreBreakdown: breakdown(20, 25.25), explanation: 'Cleanup is lower priority than food and water.', assessedAt: daysAgo(9),
        overrideById: id.leadCoordinator, overrideScore: '60.00', overrideReason: 'The site must be cleared before the next distribution.', overriddenAt: daysAgo(8),
      },
    ],
  });

  const recommend = (data: Omit<Prisma.AgentRecommendationUncheckedCreateInput, 'eventId' | 'ruleVersion' | 'type' | 'safeInputSnapshot'>) =>
    tx.agentRecommendation.create({ data: { ...data, eventId: event.id, ruleVersion: RULE_VERSION, type: 'RESOURCE_MATCH', safeInputSnapshot: { source: 'seed' } }, select: { id: true } });

  const approved = await recommend({ itemId: foodItem, status: 'APPROVED', proposedAction: { assignQuantity: '40', unit: 'pack' }, scoreBreakdown: { categoryMatch: 1, distance: 0 }, explanation: 'Lead stock of food packs is at the same public place as the need.', createdAt: daysAgo(10) });
  const refusedMatch = await recommend({ itemId: waterItem, status: 'REJECTED', proposedAction: { assignQuantity: '500', unit: 'bottle' }, explanation: 'One organization could cover the whole item.', createdAt: daysAgo(9) });
  await recommend({ itemId: medicineItem, status: 'PENDING', proposedAction: { assignQuantity: '20', unit: 'box' }, explanation: 'No medicine has been contributed to this event; flagged as a shortage.', createdAt: daysAgo(1) });

  const decision = await tx.humanDecision.create({ data: { recommendationId: approved.id, reviewerId: id.leadCoordinator, outcome: 'APPROVED', reason: 'Matches the stock on site.', decidedAt: daysAgo(9) }, select: { id: true } });
  await tx.humanDecision.create({ data: { recommendationId: refusedMatch.id, reviewerId: id.leadCoordinator, outcome: 'REJECTED', reason: 'Would use up one organization\'s entire stock.', decidedAt: daysAgo(8) } });
  await tx.recommendationExecution.create({ data: { decisionId: decision.id, assignmentId: foodLead.assignmentId, status: 'SUCCEEDED', outcomeRef: `assignment:${foodLead.assignmentId}`, createdAt: daysAgo(9), completedAt: daysAgo(8) } });

  // ── Donations: labelled simulation only ──
  const donate = async (itemId: string, recipientWalletId: string, tokenAmount: string, label: string, day: number, status: 'CONFIRMED' | 'PENDING' = 'CONFIRMED') => {
    const createdAt = daysAgo(day);
    const confirmed = status === 'CONFIRMED';
    const transfer = await tx.tokenTransfer.create({
      data: { senderWalletId: wallet.donor, recipientWalletId, tokenAmount, status, createdAt, chainTxHash: confirmed ? fakeHash(label) : null, confirmedAt: confirmed ? createdAt : null },
      select: { id: true },
    });
    const donation = await tx.donation.create({ data: { itemId, donorId: id.donor, transferId: transfer.id, tokenAmount, status, createdAt, confirmedAt: confirmed ? createdAt : null }, select: { id: true } });
    return donation.id;
  };
  const personalDonation = await donate(memberFunds, wallet.requester, '150', 'donation-personal', 6);
  const orgDonation = await donate(partnerFunds, partner.wallet!.id, '400', 'donation-organization', 5);
  await donate(partnerFunds, partner.wallet!.id, '250', 'donation-pending', 0, 'PENDING');

  await tx.providerOrder.createMany({
    data: [
      { accountId: id.donor, walletId: wallet.donor, donationId: personalDonation, purpose: 'ON_RAMP', mode: 'SIMULATED_FALLBACK', provider: 'simulation', externalOrderRef: 'seed-on-ramp-1', status: 'CONFIRMED', providerStatus: 'COMPLETED', fiatAmount: '700.00', fiatCurrency: 'MYR', tokenAmount: '150', createdAt: daysAgo(6) },
      { accountId: id.donor, walletId: wallet.donor, donationId: orgDonation, purpose: 'ON_RAMP', mode: 'SIMULATED_FALLBACK', provider: 'simulation', externalOrderRef: 'seed-on-ramp-2', status: 'CONFIRMED', providerStatus: 'COMPLETED', fiatAmount: '1850.00', fiatCurrency: 'MYR', tokenAmount: '400', createdAt: daysAgo(5) },
      { accountId: id.partnerAdmin, walletId: partner.wallet!.id, purpose: 'OFF_RAMP', mode: 'SIMULATED_FALLBACK', provider: 'simulation', externalOrderRef: 'seed-off-ramp-1', status: 'PENDING', providerStatus: 'AWAITING_PAYMENT_FROM_USER', fiatAmount: '900.00', fiatCurrency: 'MYR', tokenAmount: '200', createdAt: daysAgo(1) },
    ],
  });

  // ── Outbox, audit and notifications ──
  const allocationApproved = await logPlanned('ALLOCATION_APPROVED', id.leadCoordinator, 'EventAssignment', foodLead.assignmentId, daysAgo(8));
  const missionCompleted = await logPlanned('MISSION_COMPLETED', id.leadVolunteer, 'Commitment', foodLead.commitmentId, daysAgo(4));
  const donationRecorded = await logPlanned('DONATION_RECORDED', id.donor, 'Donation', personalDonation, daysAgo(6));

  await tx.auditSubmission.createMany({
    data: [
      { activityId: allocationApproved.id, eventType: 'ALLOCATION_APPROVED', payloadHash: fakeHash('audit-allocation'), status: 'SUCCEEDED', chainTxHash: fakeHash('audit-allocation-tx'), createdAt: daysAgo(8), confirmedAt: daysAgo(8) },
      { activityId: missionCompleted.id, eventType: 'MISSION_COMPLETED', payloadHash: fakeHash('audit-mission'), status: 'PENDING', createdAt: daysAgo(4) },
      { activityId: donationRecorded.id, eventType: 'DONATION_RECORDED', payloadHash: fakeHash('audit-donation'), status: 'FAILED', createdAt: daysAgo(6) },
    ],
  });
  await tx.outboxEvent.createMany({
    data: [
      { activityId: allocationApproved.id, type: 'AUDIT_SUBMISSION', safePayload: { eventType: 'ALLOCATION_APPROVED' }, status: 'SUCCEEDED', attempts: 1, createdAt: daysAgo(8), processedAt: daysAgo(8) },
      { activityId: missionCompleted.id, type: 'AUDIT_SUBMISSION', safePayload: { eventType: 'MISSION_COMPLETED' }, createdAt: daysAgo(4) },
      { activityId: donationRecorded.id, type: 'AUDIT_SUBMISSION', safePayload: { eventType: 'DONATION_RECORDED' }, status: 'FAILED', attempts: 3, lastError: 'Simulated chain outage', createdAt: daysAgo(6) },
      { activityId: allocationApproved.id, type: 'NOTIFICATION', safePayload: { kind: 'MISSION_PROGRESS' }, status: 'SUCCEEDED', attempts: 1, createdAt: daysAgo(8), processedAt: daysAgo(8) },
      { activityId: missionCompleted.id, type: 'AGENT_JOB', safePayload: { job: 'recompute-urgency' }, createdAt: daysAgo(4) },
    ],
  });
  // Notifications as DomainEventService writes them: the text comes from `type` and `params`, and `sourceKey`
  // makes each fire once.
  const fromActivity = (activity: { id: string }) => ({ activityId: activity.id, sourceKey: `activity:${activity.id}` });
  const leadName = 'Pertubuhan Bantuan Contoh Kelantan (demo)';
  // Validated like the app's own, so the demo rows match the registered types (notification.types.ts).
  const portion = { itemDescription: 'Family food packs', requestTitle: 'Food packs for evacuees at the stadium relief point', quantity: '40', unit: 'pack', organizationName: leadName };
  const mission = { subjectType: 'Mission', subjectId: foodLead.missionId } as const;
  const rows = [
    { recipientId: id.requester, ...fromActivity(allocationApproved), type: 'ASSIGNMENT_ACCEPTED', ...mission, params: portion, createdAt: daysAgo(8), readAt: daysAgo(7) },
    { recipientId: id.leadVolunteer, sourceKey: 'seed:volunteer-offer', type: 'VOLUNTEER_OFFERED', ...mission, params: portion, createdAt: daysAgo(8) },
    { recipientId: id.requester, ...fromActivity(missionCompleted), type: 'MISSION_COMPLETED', ...mission, params: { ...portion, photoCount: 1 }, createdAt: daysAgo(4) },
    { recipientId: id.partnerAdmin, sourceKey: 'seed:lead-invitation', type: 'EVENT_INVITATION_SENT', subjectType: 'EventParticipation', subjectId: leadInvitation.id, params: { eventTitle: 'Simulated flood relief: Kuantan', role: 'LEAD' }, createdAt: daysAgo(1) },
    { recipientId: id.rejected, sourceKey: 'seed:organization-rejected', type: 'ORGANIZATION_REJECTED', subjectType: 'Organization', subjectId: refused.id, params: { organizationName: 'Persatuan Contoh Ditolak (demo)' }, createdAt: daysAgo(18), readAt: daysAgo(17) },
  ] as const;
  await tx.notification.createMany({
    data: rows.map(({ recipientId, createdAt, ...row }) => {
      const spec = notifySpecSchema.parse({ type: row.type, to: [{ accountId: recipientId }], subjectType: row.subjectType, subjectId: row.subjectId, params: row.params });
      return { ...row, recipientId, createdAt, kind: notificationKinds[spec.type], params: spec.params };
    }),
  });
}

await main();
