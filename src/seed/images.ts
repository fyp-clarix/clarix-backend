// Pictures for the demo: the flat illustrations in prisma/seed-media, logos drawn from each org's palette, and flood
// photos for event covers (2026-12-04). The photos are news pictures, so they stay in the workspace's floods-photos
// folder, outside this repository.
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const DIR = new URL('../../prisma/seed-media/', import.meta.url);
const PHOTOS = new URL('../../../../../floods-photos/', import.meta.url);
const cache = new Map<string, Buffer>();

export type Upload = { bytes: Buffer; name: string; type: string };

export async function illustration(slug: string): Promise<Upload> {
  let bytes = cache.get(slug);
  if (!bytes) {
    bytes = await sharp(await readFile(new URL(`${slug}.svg`, DIR))).png().toBuffer();
    cache.set(slug, bytes);
  }
  return { bytes, name: `${slug}.png`, type: 'image/png' };
}

/** An event cover: its flood photo, or the illustration when it has none or the photo isn't on this machine. */
export async function eventCover(event: { cover: string; photo?: string }): Promise<Upload> {
  if (!event.photo) return illustration(event.cover);
  const photo = await readFile(new URL(event.photo, PHOTOS)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!photo) {
    console.warn(`  floods-photos/${event.photo} not found; using the illustration`);
    return illustration(event.cover);
  }
  const bytes = await sharp(photo).rotate().resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  return { bytes, name: 'cover.jpg', type: 'image/jpeg' };
}

/** A proof photo: the handover illustration, its tint shifted so each mission's photos differ. */
export async function proofPhoto(variant: number): Promise<Upload> {
  const base = await illustration('proof-food-handover');
  const bytes = await sharp(base.bytes)
    .modulate({ hue: (variant * 47) % 360, brightness: 0.9 + (variant % 5) * 0.05 })
    .jpeg({ quality: 82 })
    .toBuffer();
  return { bytes, name: `proof-${variant}.jpg`, type: 'image/jpeg' };
}

const SHAPES = [
  (a: string, c: string) => `<circle cx="256" cy="236" r="128" fill="${c}"/><path d="M124 300 C 180 260 220 340 276 300 S 372 260 388 300 L388 330 C 340 300 300 370 248 330 S 160 300 124 330 Z" fill="${a}"/>`,
  (a: string, c: string) => `<path d="M256 84 L420 176 L420 336 L256 428 L92 336 L92 176 Z" fill="none" stroke="${a}" stroke-width="26"/><path d="M176 330 L256 230 L336 330" fill="none" stroke="${c}" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>`,
  (a: string, c: string) => `<rect x="126" y="126" width="260" height="260" rx="56" fill="${c}"/><path d="M256 170 C 300 230 330 260 330 300 A 74 74 0 0 1 182 300 C 182 260 212 230 256 170 Z" fill="${a}"/>`,
  (a: string, c: string) => `<path d="M96 340 Q 176 200 256 340 T 416 340" fill="none" stroke="${c}" stroke-width="30" stroke-linecap="round"/><circle cx="256" cy="190" r="54" fill="${a}"/>`,
  (a: string, c: string) => `<path d="M256 110 L300 220 L410 220 L322 288 L356 400 L256 332 L156 400 L190 288 L102 220 L212 220 Z" fill="${c}"/><circle cx="256" cy="262" r="40" fill="${a}"/>`,
];

/** A logo of shapes only, no text, in the organization's palette. */
export async function logo(index: number, [background, accent, light]: [string, string, string]): Promise<Upload> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${background}"/>${SHAPES[index % SHAPES.length](accent, light)}</svg>`;
  return { bytes: await sharp(Buffer.from(svg)).png().toBuffer(), name: `logo-${index}.png`, type: 'image/png' };
}
