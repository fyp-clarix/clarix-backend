// The demo organizations. Every name is invented for this project; none is a real organization.
import type { StockKey, StockSite } from './catalogue.js';

export type OrgSpec = {
  key: string;
  name: string;
  type: 'NGO' | 'GOVERNMENT_AGENCY';
  /** Where its stock is kept: never a place a request uses. */
  home: StockSite;
  /** VERIFIED orgs get members and stock; PENDING and REJECTED stay as applications. */
  review: { outcome: 'VERIFIED'; reason: string } | { outcome: 'REJECTED'; reason: string } | { outcome: 'PENDING' };
  coordinators?: number;
  staff?: number;
  stock?: StockKey[];
  /** Logo colours: background, accent, light. */
  palette?: [string, string, string];
};

const verified = (reason = 'Registration certificate and office address checked.') => ({ outcome: 'VERIFIED' as const, reason });

export const ORGANIZATIONS: OrgSpec[] = [
  { key: 'kasih', name: 'Kasih Monsun Relief Society', type: 'NGO', home: 'wakafBharu', review: verified(), coordinators: 2, staff: 6, stock: ['foodPack', 'rice', 'water', 'tarpaulin', 'tshirt', 'cleanupCrew', 'hygieneKit'], palette: ['#4a6a5c', '#c9a66b', '#e6e2d8'] },
  { key: 'pantai', name: 'Pantai Timur Disaster Response Unit', type: 'GOVERNMENT_AGENCY', home: 'umt', review: verified('Agency appointment letter checked.'), coordinators: 2, staff: 5, stock: ['bulkWater', 'tent', 'truck', 'boat', 'firstAid', 'noodles'], palette: ['#1f2a33', '#c9a66b', '#7f9a8e'] },
  { key: 'rimba', name: 'Rimba Hijau Volunteers', type: 'NGO', home: 'inderaMahkota', review: verified(), coordinators: 1, staff: 5, stock: ['foodPack', 'water', 'cleanupCrew', 'pads', 'tarpaulin'], palette: ['#3d5a45', '#e0b45a', '#f1ede4'] },
  { key: 'lembah', name: 'Lembah Klang Community Kitchen', type: 'NGO', home: 'klSentral', review: verified(), coordinators: 1, staff: 4, stock: ['foodPack', 'rice', 'noodles', 'water', 'cleanupCrew'], palette: ['#7e5f2a', '#f1ede4', '#4f667b'] },
  { key: 'teratai', name: 'Teratai Medical Volunteers', type: 'NGO', home: 'kubangKerian', review: verified('Medical practitioner registrations checked.'), coordinators: 1, staff: 4, stock: ['paracetamol', 'bandages', 'firstAid', 'hygieneKit'], palette: ['#8a4f5d', '#f3e6e0', '#5c6f7a'] },
  { key: 'jambatan', name: 'Jambatan Logistics Collective', type: 'NGO', home: 'terengganuAirport', review: verified(), coordinators: 1, staff: 4, stock: ['truck', 'boat', 'water', 'noodles'], palette: ['#2f4858', '#f6ae2d', '#e6e2d8'] },
  { key: 'pelangi', name: 'Pelangi Youth Aid Club', type: 'NGO', home: 'puchong', review: verified(), coordinators: 1, staff: 4, stock: ['tshirt', 'pads', 'hygieneKit', 'noodles'], palette: ['#5b4b8a', '#f2c14e', '#f1ede4'] },
  { key: 'seri', name: 'Seri Pahang Civil Defence Office', type: 'GOVERNMENT_AGENCY', home: 'gambang', review: verified('Agency appointment letter checked.'), coordinators: 1, staff: 4, stock: ['boat', 'truck', 'tent', 'bulkWater', 'firstAid'], palette: ['#22333b', '#c6ac8f', '#eae0d5'] },
  { key: 'nur', name: 'Nur Iman Surau Welfare Committee', type: 'NGO', home: 'bachok', review: verified(), coordinators: 1, staff: 3, stock: ['foodPack', 'rice', 'tshirt'], palette: ['#2d6a4f', '#d8f3dc', '#b7a57a'] },
  { key: 'harmoni', name: 'Harmoni Interfaith Relief Circle', type: 'NGO', home: 'pekan', review: verified(), coordinators: 1, staff: 3, stock: ['noodles', 'water', 'pads', 'tarpaulin'], palette: ['#6d597a', '#eaac8b', '#f4ede4'] },
  { key: 'tangan', name: 'Tangan Bersatu Shelter Network', type: 'NGO', home: 'marang', review: verified(), coordinators: 1, staff: 3, stock: ['tent', 'tarpaulin', 'tshirt', 'hygieneKit'], palette: ['#3a506b', '#5bc0be', '#f1ede4'] },
  { key: 'bayu', name: 'Bayu Rescue Boat Club', type: 'NGO', home: 'pengkalanKubor', review: verified(), coordinators: 1, staff: 3, stock: ['boat', 'firstAid', 'water'], palette: ['#14213d', '#fca311', '#e5e5e5'] },
  { key: 'cahaya', name: 'Cahaya Hygiene Drive', type: 'NGO', home: 'petalingJaya', review: verified(), coordinators: 1, staff: 3, stock: ['pads', 'hygieneKit', 'bandages'], palette: ['#9c6644', '#ede0d4', '#7f5539'] },
  { key: 'ombak', name: 'Ombak Kecil Neighbourhood Group', type: 'NGO', home: 'marang', review: { outcome: 'PENDING' } },
  { key: 'sungai', name: 'Sungai Biru Parents Association', type: 'NGO', home: 'gambang', review: { outcome: 'PENDING' } },
  { key: 'pantas', name: 'Pantas Flood Fund Collectors', type: 'NGO', home: 'puchong', review: { outcome: 'REJECTED', reason: 'No registration number, and the bank details belong to a private person.' } },
];
