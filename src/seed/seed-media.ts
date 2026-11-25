// Gives the demo rows from seed-demo.ts their pictures: profile pictures, the two verified organizations'
// logos, the event covers, the inventory item pictures and the completed mission's proof photo.
// Usage: npm run db:seed:media (after db:seed:demo).
//
// Goes through MediaService, so every file is checked, stripped of metadata, resized and stored by the
// configured driver (local disk, or Supabase Storage with STORAGE_DRIVER=s3). Fills only empty picture
// columns, so it can run again safely. Every picture is a flat illustration made for this project
// (prisma/seed-media/*.svg): no photos of people, no real places or disasters, no real organization's branding.
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import sharp from 'sharp';
import { AppModule } from '../app.module.js';
import { MediaService } from '../features/storage/media/media.service.js';
import { ProofStorageService } from '../features/storage/proof-storage.service.js';
import type { MediaTarget } from '../features/storage/media/media.repository.js';
import { PrismaService } from '../prisma/prisma.service.js';

const MARKER_EMAIL = 'demo.admin@example.com';
const DIR = new URL('../../prisma/seed-media/', import.meta.url);

// Demo account email → illustration. The rejected applicant keeps the placeholder, so the demo shows one.
const AVATARS: Record<string, string> = {
  'demo.admin@example.com': 'avatar-mountain',
  'demo.lead.admin@example.com': 'avatar-hibiscus',
  'demo.lead.coordinator@example.com': 'avatar-kingfisher',
  'demo.lead.volunteer@example.com': 'avatar-paddy',
  'demo.partner.admin@example.com': 'avatar-orchid',
  'demo.partner.coordinator@example.com': 'avatar-hornbill',
  'demo.partner.volunteer@example.com': 'avatar-turtle',
  'demo.donor@example.com': 'avatar-butterfly',
  'demo.requester@example.com': 'avatar-lotus',
  'demo.applicant@example.com': 'avatar-beach',
};

// Inventory item name → illustration; both demo organizations use the same names.
const ITEMS: Record<string, string> = {
  'Family food pack': 'family-food-pack',
  Rice: 'rice',
  'Bottled water 1.5 L': 'bottled-water',
  'Bulk drinking water': 'bulk-drinking-water',
  'Paracetamol 500 mg': 'paracetamol',
  'Sterile bandages': 'sterile-bandages',
  'First aid kit': 'first-aid-kit',
  'Tarpaulin sheet': 'tarpaulin',
  'Adult T-shirt': 't-shirt',
  'Sanitary pads': 'sanitary-pads',
  'Flood cleanup crew': 'cleanup-crew',
  'Instant noodles': 'instant-noodles',
  'Family tent': 'family-tent',
  'Family hygiene kit': 'hygiene-kit',
  '4WD supply truck': '4wd-truck',
  'Aluminium flood boat': 'flood-boat',
};

// Placeholder proof references written by seed-demo.ts → illustration. The photo goes to the private
// proofs bucket through ProofStorageService, exactly as a volunteer's upload would.
const PROOFS: Record<string, string> = {
  'seed/proofs/food-handover.jpg': 'proof-food-handover',
};

const COVERS: Record<string, string> = {
  'Simulated flood relief: Kota Bharu': 'cover-kota-bharu',
  'Simulated flood relief: Kuantan': 'cover-kuantan',
};

// Drawn logos in the Monsoon Slate palette: shapes only, no text, so they render the same on any host.
const LOGOS: Record<string, string> = {
  'Pertubuhan Bantuan Contoh Kelantan (demo)': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <rect width="512" height="512" fill="#4a6a5c"/>
    <circle cx="256" cy="230" r="132" fill="#e6e2d8"/>
    <path d="M124 300 C 180 260 220 340 276 300 S 372 260 388 300 L388 330 C 340 300 300 370 248 330 S 160 300 124 330 Z" fill="#4f667b"/>
    <path d="M256 120 L292 214 L256 196 L220 214 Z" fill="#7e5f2a"/>
    <rect x="96" y="404" width="320" height="18" rx="9" fill="#e6e2d8"/>
  </svg>`,
  'Agensi Bantuan Contoh Terengganu (demo)': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <rect width="512" height="512" fill="#1f2a33"/>
    <path d="M256 84 L420 176 L420 336 L256 428 L92 336 L92 176 Z" fill="none" stroke="#c9a66b" stroke-width="26"/>
    <path d="M176 300 L256 220 L336 300" fill="none" stroke="#7f9a8e" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M176 360 L256 280 L336 360" fill="none" stroke="#e6e2d8" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,
};

// Rendered to PNG first: the upload pipeline accepts JPEG, PNG and WebP, the same as a real upload.
const illustration = async (slug: string) => sharp(await readFile(new URL(`${slug}.svg`, DIR))).png().toBuffer();

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo pictures with NODE_ENV=production');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const prisma = app.get(PrismaService, { strict: false });
    const media = app.get(MediaService, { strict: false });
    const proofStorage = app.get(ProofStorageService, { strict: false });
    console.log(`Target database host: ${new URL(process.env.DATABASE_URL ?? '').hostname}; storage: ${process.env.STORAGE_DRIVER ?? 'local'}`);

    if (!(await prisma.account.findUnique({ where: { email: MARKER_EMAIL }, select: { id: true } }))) {
      throw new Error('No demo data: run npm run db:seed:demo first');
    }

    let added = 0;
    // Only rows that have no picture yet, so a re-run or a user's own upload is never replaced.
    const attach = async (target: MediaTarget, id: string, current: string | null, bytes: () => Promise<Buffer>, label: string) => {
      if (current) return;
      await media.replace(target, id, await bytes(), `${label} not found`);
      added += 1;
      console.log(`  ${target.padEnd(6)} ${label}`);
    };

    for (const account of await prisma.account.findMany({ where: { email: { in: Object.keys(AVATARS) } }, select: { id: true, email: true, avatarKey: true } })) {
      await attach('avatar', account.id, account.avatarKey, () => illustration(AVATARS[account.email]), account.email);
    }
    for (const org of await prisma.organization.findMany({ where: { name: { in: Object.keys(LOGOS) } }, select: { id: true, name: true, logoKey: true } })) {
      await attach('logo', org.id, org.logoKey, () => sharp(Buffer.from(LOGOS[org.name])).png().toBuffer(), org.name);
    }
    for (const event of await prisma.event.findMany({ where: { title: { in: Object.keys(COVERS) } }, select: { id: true, title: true, coverKey: true } })) {
      await attach('cover', event.id, event.coverKey, () => illustration(COVERS[event.title]), event.title);
    }
    const demoOrgs = Object.keys(LOGOS);
    for (const row of await prisma.organizationInventory.findMany({
      where: { name: { in: Object.keys(ITEMS) }, organization: { name: { in: demoOrgs } } },
      select: { id: true, name: true, imageKey: true },
    })) {
      await attach('item', row.id, row.imageKey, () => illustration(ITEMS[row.name]), row.name);
    }

    // A placeholder reference has no file yet; once stored, the row points at the real file and is skipped.
    for (const proof of await prisma.proofArtifact.findMany({ where: { privateObjectRef: { in: Object.keys(PROOFS) } }, select: { id: true, privateObjectRef: true } })) {
      const stored = await proofStorage.store(await illustration(PROOFS[proof.privateObjectRef]));
      await prisma.proofArtifact.update({ where: { id: proof.id }, data: stored });
      added += 1;
      console.log(`  proof  ${proof.privateObjectRef}`);
    }

    console.log(added ? `Added ${added} demo pictures.` : 'Every demo row already has its picture; nothing changed.');
  } finally {
    await app.close();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
