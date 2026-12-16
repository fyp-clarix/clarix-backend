// The demo organizations. Every name is invented for this project; none is a real organization.
import type { StockKey } from './catalogue.js';

export type OrgSpec = {
  key: string;
  name: string;
  type: 'NGO' | 'GOVERNMENT_AGENCY';
  /**
   * Its own sites, declared when it applies (2026-12-14): invented warehouses and halls near real towns, never a place a
   * request uses. Its stock is spread over them, most at the first.
   */
  sites: SiteSpec[];
  /** VERIFIED orgs get members and stock; PENDING and REJECTED stay as applications. */
  review: { outcome: 'VERIFIED'; reason: string } | { outcome: 'REJECTED'; reason: string } | { outcome: 'PENDING' };
  coordinators?: number;
  staff?: number;
  stock?: StockKey[];
  /** Logo colours: background, accent, light. */
  palette?: [string, string, string];
};

export type SiteSpec = { name: string; publicAddress: string; area: string; latitude: number; longitude: number };

const site = (name: string, publicAddress: string, area: string, latitude: number, longitude: number): SiteSpec => ({ name, publicAddress, area, latitude, longitude });

const verified = (reason = 'Registration certificate and office address checked.') => ({ outcome: 'VERIFIED' as const, reason });

export const ORGANIZATIONS: OrgSpec[] = [
  { key: 'kasih', name: 'Kasih Monsun Relief Society', type: 'NGO', sites: [site('Kasih Monsun warehouse', 'Jalan Stesen, Wakaf Bharu, Tumpat, Kelantan', 'Wakaf Bharu', 6.1291, 102.1987), site('Kasih Monsun Kota Bharu hall', 'Jalan Hamzah, Kota Bharu, Kelantan', 'Kota Bharu', 6.1185, 102.2421)], review: verified(), coordinators: 2, staff: 6, stock: ['foodPack', 'rice', 'water', 'tarpaulin', 'tshirt', 'cleanupCrew', 'hygieneKit', 'noodles', 'pads', 'firstAid'], palette: ['#4a6a5c', '#c9a66b', '#e6e2d8'] },
  { key: 'pantai', name: 'Pantai Timur Disaster Response Unit', type: 'GOVERNMENT_AGENCY', sites: [site('Pantai Timur response depot', 'Jalan Sultan Mahmud, Kuala Nerus, Terengganu', 'Kuala Nerus', 5.4071, 103.0912), site('Pantai Timur boat yard', 'Jalan Pantai Batu Buruk, Kuala Terengganu', 'Kuala Terengganu', 5.3192, 103.1479)], review: verified('Agency appointment letter checked.'), coordinators: 2, staff: 5, stock: ['bulkWater', 'tent', 'truck', 'boat', 'firstAid', 'noodles'], palette: ['#1f2a33', '#c9a66b', '#7f9a8e'] },
  { key: 'rimba', name: 'Rimba Hijau Volunteers', type: 'NGO', sites: [site('Rimba Hijau store', 'Jalan Indera Mahkota 2, Kuantan, Pahang', 'Indera Mahkota', 3.8274, 103.2921)], review: verified(), coordinators: 1, staff: 5, stock: ['foodPack', 'water', 'cleanupCrew', 'pads', 'tarpaulin'], palette: ['#3d5a45', '#e0b45a', '#f1ede4'] },
  { key: 'lembah', name: 'Lembah Klang Community Kitchen', type: 'NGO', sites: [site('Lembah Klang kitchen', 'Jalan Tun Sambanthan, Brickfields, Kuala Lumpur', 'Brickfields', 3.1312, 101.6879)], review: verified(), coordinators: 1, staff: 4, stock: ['foodPack', 'rice', 'noodles', 'water', 'cleanupCrew'], palette: ['#7e5f2a', '#f1ede4', '#4f667b'] },
  { key: 'teratai', name: 'Teratai Medical Volunteers', type: 'NGO', sites: [site('Teratai clinic store', 'Jalan Raja Perempuan Zainab 2, Kubang Kerian, Kelantan', 'Kubang Kerian', 6.0978, 102.2852)], review: verified('Medical practitioner registrations checked.'), coordinators: 1, staff: 4, stock: ['paracetamol', 'bandages', 'firstAid', 'hygieneKit'], palette: ['#8a4f5d', '#f3e6e0', '#5c6f7a'] },
  { key: 'jambatan', name: 'Jambatan Logistics Collective', type: 'NGO', sites: [site('Jambatan vehicle depot', 'Jalan Lapangan Terbang, Kuala Nerus, Terengganu', 'Kuala Nerus', 5.3851, 103.1058), site('Jambatan Kuantan depot', 'Jalan Tanjung Lumpur, Kuantan, Pahang', 'Kuantan', 3.7953, 103.3381)], review: verified(), coordinators: 1, staff: 4, stock: ['truck', 'boat', 'water', 'noodles'], palette: ['#2f4858', '#f6ae2d', '#e6e2d8'] },
  { key: 'pelangi', name: 'Pelangi Youth Aid Club', type: 'NGO', sites: [site('Pelangi youth centre', 'Jalan Puchong Jaya, Puchong, Selangor', 'Puchong', 3.0291, 101.6203)], review: verified(), coordinators: 1, staff: 4, stock: ['tshirt', 'pads', 'hygieneKit', 'noodles'], palette: ['#5b4b8a', '#f2c14e', '#f1ede4'] },
  { key: 'seri', name: 'Seri Pahang Civil Defence Office', type: 'GOVERNMENT_AGENCY', sites: [site('Seri Pahang civil defence store', 'Jalan Gambang, Kuantan, Pahang', 'Gambang', 3.7092, 103.0954), site('Seri Pahang Pekan post', 'Jalan Sultan Ahmad, Pekan, Pahang', 'Pekan', 3.4911, 103.3936)], review: verified('Agency appointment letter checked.'), coordinators: 1, staff: 4, stock: ['boat', 'truck', 'tent', 'bulkWater', 'firstAid'], palette: ['#22333b', '#c6ac8f', '#eae0d5'] },
  { key: 'nur', name: 'Nur Iman Surau Welfare Committee', type: 'NGO', sites: [site('Nur Iman surau store', 'Jalan Pantai Irama, Bachok, Kelantan', 'Bachok', 6.0689, 102.3942)], review: verified(), coordinators: 1, staff: 3, stock: ['foodPack', 'rice', 'tshirt'], palette: ['#2d6a4f', '#d8f3dc', '#b7a57a'] },
  { key: 'harmoni', name: 'Harmoni Interfaith Relief Circle', type: 'NGO', sites: [site('Harmoni community hall', 'Jalan Sultan Abu Bakar, Pekan, Pahang', 'Pekan', 3.4952, 103.3873)], review: verified(), coordinators: 1, staff: 3, stock: ['noodles', 'water', 'pads', 'tarpaulin'], palette: ['#6d597a', '#eaac8b', '#f4ede4'] },
  { key: 'tangan', name: 'Tangan Bersatu Shelter Network', type: 'NGO', sites: [site('Tangan Bersatu shelter store', 'Jalan Kampung Paya, Marang, Terengganu', 'Marang', 5.2081, 103.2029)], review: verified(), coordinators: 1, staff: 3, stock: ['tent', 'tarpaulin', 'tshirt', 'hygieneKit'], palette: ['#3a506b', '#5bc0be', '#f1ede4'] },
  { key: 'bayu', name: 'Bayu Rescue Boat Club', type: 'NGO', sites: [site('Bayu boat shed', 'Jalan Jeti Pengkalan Kubor, Tumpat, Kelantan', 'Pengkalan Kubor', 6.2221, 102.1021)], review: verified(), coordinators: 1, staff: 3, stock: ['boat', 'firstAid', 'water'], palette: ['#14213d', '#fca311', '#e5e5e5'] },
  { key: 'cahaya', name: 'Cahaya Hygiene Drive', type: 'NGO', sites: [site('Cahaya packing room', 'Jalan Othman, Petaling Jaya, Selangor', 'Petaling Jaya', 3.0982, 101.6461)], review: verified(), coordinators: 1, staff: 3, stock: ['pads', 'hygieneKit', 'bandages'], palette: ['#9c6644', '#ede0d4', '#7f5539'] },
  { key: 'ombak', name: 'Ombak Kecil Neighbourhood Group', type: 'NGO', sites: [site('Ombak Kecil hall', 'Jalan Rusila, Marang, Terengganu', 'Marang', 5.2402, 103.1802)], review: { outcome: 'PENDING' } },
  { key: 'sungai', name: 'Sungai Biru Parents Association', type: 'NGO', sites: [], review: { outcome: 'PENDING' } },
  { key: 'pantas', name: 'Pantas Flood Fund Collectors', type: 'NGO', sites: [site('Pantas collection point', 'Jalan Puteri 1, Puchong, Selangor', 'Puchong', 3.0212, 101.6151)], review: { outcome: 'REJECTED', reason: 'No registration number, and the bank details belong to a private person.' } },
];
