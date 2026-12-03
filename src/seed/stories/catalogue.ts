// Lookup ids from prisma/seed-lookup.sql, and the stock every demo organization can hold.

export const CATEGORY = {
  FOOD: '019a4b00-0000-7000-8000-000000000001',
  WATER: '019a4b00-0000-7000-8000-000000000002',
  MEDICAL_SUPPLIES: '019a4b00-0000-7000-8000-000000000003',
  SHELTER_SUPPLIES: '019a4b00-0000-7000-8000-000000000004',
  CLOTHING: '019a4b00-0000-7000-8000-000000000005',
  HYGIENE: '019a4b00-0000-7000-8000-000000000006',
  CLEANUP: '019a4b00-0000-7000-8000-000000000007',
  TRANSPORT: '019a4b00-0000-7000-8000-000000000008',
  PHYSICAL_ASSISTANCE: '019a4b00-0000-7000-8000-000000000009',
  MEDICAL_ASSISTANCE: '019a4b00-0000-7000-8000-000000000010',
  MONETARY: '019a4b00-0000-7000-8000-000000000011',
} as const;
export type CategoryCode = keyof typeof CATEGORY;

// Real public places only (prisma/seed-lookup.sql), never a household address. Requests and organization stock
// sit at different places, so serving a request always needs a delivery (2026-12-03): the two kinds are separate
// maps, and the types keep a request from using a stock site and the reverse.
export const REQUEST_PLACE = {
  bukitJalil: '019a4b00-0000-7000-8000-000000000101',
  kotaBharu: '019a4b00-0000-7000-8000-000000000102',
  kualaNerus: '019a4b00-0000-7000-8000-000000000103',
  kuantan: '019a4b00-0000-7000-8000-000000000104',
  kbTradeCentre: '019a4b00-0000-7000-8000-000000000105',
  kbHospital: '019a4b00-0000-7000-8000-000000000106',
  kbMosque: '019a4b00-0000-7000-8000-000000000107',
  kbAirport: '019a4b00-0000-7000-8000-000000000108',
  tumpat: '019a4b00-0000-7000-8000-000000000109',
  pasirMas: '019a4b00-0000-7000-8000-000000000110',
  kualaKrai: '019a4b00-0000-7000-8000-000000000111',
  seberangTakir: '019a4b00-0000-7000-8000-000000000116',
  kualaTerengganu: '019a4b00-0000-7000-8000-000000000117',
  tanjungLumpur: '019a4b00-0000-7000-8000-000000000118',
  kuantanTown: '019a4b00-0000-7000-8000-000000000119',
  klang: '019a4b00-0000-7000-8000-000000000120',
  shahAlam: '019a4b00-0000-7000-8000-000000000121',
} as const;
export type RequestPlace = keyof typeof REQUEST_PLACE;

export const STOCK_SITE = {
  wakafBharu: '019a4b00-0000-7000-8000-000000000112',
  kubangKerian: '019a4b00-0000-7000-8000-000000000113',
  bachok: '019a4b00-0000-7000-8000-000000000114',
  pengkalanKubor: '019a4b00-0000-7000-8000-000000000115',
  umt: '019a4b00-0000-7000-8000-000000000122',
  terengganuAirport: '019a4b00-0000-7000-8000-000000000123',
  marang: '019a4b00-0000-7000-8000-000000000124',
  inderaMahkota: '019a4b00-0000-7000-8000-000000000125',
  gambang: '019a4b00-0000-7000-8000-000000000126',
  pekan: '019a4b00-0000-7000-8000-000000000127',
  klSentral: '019a4b00-0000-7000-8000-000000000128',
  puchong: '019a4b00-0000-7000-8000-000000000129',
  petalingJaya: '019a4b00-0000-7000-8000-000000000130',
} as const;
export type StockSite = keyof typeof STOCK_SITE;

const requestIds = new Set<string>(Object.values(REQUEST_PLACE));
const shared = Object.values(STOCK_SITE).filter((id) => requestIds.has(id));
if (shared.length) throw new Error(`A place is both a request place and a stock site: ${shared.join(', ')}`);

/** Units are the category's allowed units; `image` names an illustration in prisma/seed-media. */
export type StockKind = { key: string; name: string; code: CategoryCode; unit: string; image: string; quantity: [number, number] };

export const STOCK: Record<string, StockKind> = {
  foodPack: { key: 'foodPack', name: 'Family food pack', code: 'FOOD', unit: 'pack', image: 'family-food-pack', quantity: [200, 600] },
  rice: { key: 'rice', name: 'Rice', code: 'FOOD', unit: 'kg', image: 'rice', quantity: [500, 2000] },
  noodles: { key: 'noodles', name: 'Instant noodles', code: 'FOOD', unit: 'pack', image: 'instant-noodles', quantity: [600, 2400] },
  water: { key: 'water', name: 'Bottled water 1.5 L', code: 'WATER', unit: 'bottle', image: 'bottled-water', quantity: [400, 1500] },
  bulkWater: { key: 'bulkWater', name: 'Bulk drinking water', code: 'WATER', unit: 'litre', image: 'bulk-drinking-water', quantity: [3000, 10000] },
  paracetamol: { key: 'paracetamol', name: 'Paracetamol 500 mg', code: 'MEDICAL_SUPPLIES', unit: 'box', image: 'paracetamol', quantity: [60, 200] },
  bandages: { key: 'bandages', name: 'Sterile bandages', code: 'MEDICAL_SUPPLIES', unit: 'box', image: 'sterile-bandages', quantity: [50, 150] },
  firstAid: { key: 'firstAid', name: 'First aid kit', code: 'MEDICAL_SUPPLIES', unit: 'kit', image: 'first-aid-kit', quantity: [30, 100] },
  tarpaulin: { key: 'tarpaulin', name: 'Tarpaulin sheet', code: 'SHELTER_SUPPLIES', unit: 'piece', image: 'tarpaulin', quantity: [100, 400] },
  tent: { key: 'tent', name: 'Family tent', code: 'SHELTER_SUPPLIES', unit: 'set', image: 'family-tent', quantity: [20, 80] },
  tshirt: { key: 'tshirt', name: 'Adult T-shirt', code: 'CLOTHING', unit: 'piece', image: 't-shirt', quantity: [300, 900] },
  pads: { key: 'pads', name: 'Sanitary pads', code: 'HYGIENE', unit: 'pack', image: 'sanitary-pads', quantity: [200, 600] },
  hygieneKit: { key: 'hygieneKit', name: 'Family hygiene kit', code: 'HYGIENE', unit: 'kit', image: 'hygiene-kit', quantity: [80, 300] },
  cleanupCrew: { key: 'cleanupCrew', name: 'Flood cleanup crew', code: 'CLEANUP', unit: 'person', image: 'cleanup-crew', quantity: [12, 40] },
  truck: { key: 'truck', name: '4WD supply truck', code: 'TRANSPORT', unit: 'truck', image: '4wd-truck', quantity: [2, 6] },
  boat: { key: 'boat', name: 'Aluminium flood boat', code: 'TRANSPORT', unit: 'boat', image: 'flood-boat', quantity: [2, 8] },
};
export type StockKey = keyof typeof STOCK;
