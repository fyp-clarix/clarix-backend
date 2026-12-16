// The demo stories: simulated relief events and appeals. Nothing here describes a real disaster, person or
// organization; every place is a public place from the lookup data, never one where an organization keeps stock.
import type { CategoryCode, RequestPlace } from './catalogue.js';

/** How much of a funds item the demo donors give. */
export type Funding = 'met' | 'most' | 'some' | 'none';

export type ItemSpec =
  | { code: Exclude<CategoryCode, 'MONETARY'>; unit: string; description: string; target: number }
  | { code: 'MONETARY'; description: string; target: string; funding: Funding };

export type RequestSpec = {
  title: string;
  description: string;
  place: RequestPlace;
  /** 'member' is a private person; otherwise the org key, which requests through its coordinator. */
  by: string;
  items: ItemSpec[];
};

export type EventSpec = {
  key: string;
  title: string;
  description: string;
  /** An illustration in prisma/seed-media, used when there is no photo. */
  cover: string;
  /** A file in the workspace's floods-photos folder. */
  photo?: string;
  /** Lead flow: accepted (active event), pending (awaiting the lead), declined then re-invited. */
  lead: { org: string; outcome: 'accepted' } | { org: string; outcome: 'pending' } | { org: string; outcome: 'declined'; reinvite: string };
  participants?: { org: string; outcome: 'accepted' | 'declined' | 'pending' }[];
  featured?: boolean;
  /** Share of allocated portions that end completed; the rest are in progress, open or cancelled. */
  completion?: number;
  requests?: RequestSpec[];
};

const funds = (description: string, target: string, funding: Funding): ItemSpec => ({ code: 'MONETARY', description, target, funding });

export const EVENTS: EventSpec[] = [
  {
    key: 'kelantan',
    title: 'Kelantan monsoon floods',
    description:
      'A relief operation for a week of monsoon flooding around Kota Bharu. Evacuation centres are open at the stadium; ' +
      'food, water and dry clothing are the first needs, then cleanup once the water drops.',
    cover: 'cover-kota-bharu',
    photo: 'flood3.jpg',
    lead: { org: 'kasih', outcome: 'accepted' },
    participants: [
      { org: 'teratai', outcome: 'accepted' },
      { org: 'nur', outcome: 'accepted' },
      { org: 'bayu', outcome: 'accepted' },
      { org: 'jambatan', outcome: 'accepted' },
      { org: 'tangan', outcome: 'declined' },
    ],
    featured: true,
    completion: 0.45,
    requests: [
      {
        title: 'Food packs for families at the stadium evacuation centre',
        description: 'About forty families registered at the centre overnight. The canteen can cook rice but has no packed food for the next three days.',
        place: 'kotaBharu', by: 'member',
        items: [
          { code: 'FOOD', unit: 'pack', description: 'Family food packs (rice, oil, canned fish, biscuits)', target: 160 },
          { code: 'WATER', unit: 'bottle', description: 'Bottled drinking water', target: 480 },
        ],
      },
      {
        title: 'Dry clothing and tarpaulins for the second evacuation hall',
        description: 'Families arrived with what they were wearing. The hall roof leaks along one side and needs sheets until it is repaired.',
        place: 'kbTradeCentre', by: 'member',
        items: [
          { code: 'CLOTHING', unit: 'piece', description: 'Adult T-shirts, mixed sizes', target: 200 },
          { code: 'SHELTER_SUPPLIES', unit: 'piece', description: 'Tarpaulin sheets for the leaking roof', target: 40 },
        ],
      },
      {
        title: 'Medicine for the clinic tent',
        description: 'The volunteer clinic is seeing fever and small cuts from debris. Stock of basic medicine runs out tomorrow.',
        place: 'kbHospital', by: 'teratai',
        items: [
          { code: 'MEDICAL_SUPPLIES', unit: 'box', description: 'Paracetamol 500 mg', target: 30 },
          { code: 'MEDICAL_SUPPLIES', unit: 'kit', description: 'First aid kits for the night shift', target: 12 },
          { code: 'MEDICAL_ASSISTANCE', unit: 'person', description: 'A nurse or medical assistant for evening shifts', target: 2 },
        ],
      },
      {
        title: 'Boats to reach the cut-off villages north of the river',
        description: 'Three villages are only reachable by water. Boats are needed to bring food in and older residents out.',
        place: 'tumpat', by: 'kasih',
        items: [
          { code: 'TRANSPORT', unit: 'boat', description: 'Flood boats with a driver for two days', target: 4 },
          funds('Fuel for the boats', '2.5', 'met'),
        ],
      },
      {
        title: 'Hygiene kits for the women’s section',
        description: 'The women’s section of the centre has no sanitary supplies or soap. Volunteers have asked twice.',
        place: 'kotaBharu', by: 'member',
        items: [
          { code: 'HYGIENE', unit: 'kit', description: 'Family hygiene kits', target: 60 },
          { code: 'HYGIENE', unit: 'pack', description: 'Sanitary pads', target: 80 },
        ],
      },
      {
        title: 'Community kitchen fuel and rice',
        description: 'The surau kitchen is cooking two meals a day for the centre and needs rice and money for gas cylinders.',
        place: 'kbMosque', by: 'nur',
        items: [
          { code: 'FOOD', unit: 'kg', description: 'Rice for the community kitchen', target: 400 },
          funds('Gas cylinders for the kitchen', '3', 'most'),
        ],
      },
      {
        title: 'Cleanup crew for the primary school',
        description: 'The water has gone down at the school but the classrooms are full of mud. Teachers want lessons back next week.',
        place: 'pasirMas', by: 'member',
        items: [{ code: 'CLEANUP', unit: 'person', description: 'Mud clearing at the school (people for two days)', target: 10 }],
      },
      {
        title: 'Transport for supplies from the depot',
        description: 'Donated goods are piling up at the depot. Trucks are needed to move them to the three relief points.',
        place: 'kbAirport', by: 'jambatan',
        items: [
          { code: 'TRANSPORT', unit: 'truck', description: '4WD trucks with drivers', target: 3 },
          funds('Diesel for the trucks', '2', 'some'),
        ],
      },
      {
        title: 'Helping older residents move back home',
        description: 'Several older residents need help carrying belongings back once their homes are dry.',
        place: 'kualaKrai', by: 'member',
        items: [{ code: 'PHYSICAL_ASSISTANCE', unit: 'person', description: 'Volunteers to help carry and clean', target: 6 }],
      },
      // The demo's main event (2026-12-16): more open needs, so its desk, map and missions have plenty to show. Goods
      // only, so the donation plan and the USDC the treasury needs stay as they were.
      {
        title: 'Drinking water for the Tumpat boat landing',
        description: 'Boat crews and the families they bring across wait at the landing for hours with no clean water nearby.',
        place: 'tumpat', by: 'member',
        items: [
          { code: 'WATER', unit: 'bottle', description: 'Bottled water for crews and families', target: 300 },
          { code: 'FOOD', unit: 'pack', description: 'Instant noodles for the waiting area', target: 200 },
        ],
      },
      {
        title: 'Rice and noodles for the Pasir Mas community kitchen',
        description: 'Neighbours are cooking for two streets from one house kitchen and have used up what they pooled.',
        place: 'pasirMas', by: 'member',
        items: [
          { code: 'FOOD', unit: 'kg', description: 'Rice for the street kitchen', target: 250 },
          { code: 'FOOD', unit: 'pack', description: 'Instant noodles for the night meals', target: 300 },
        ],
      },
      {
        title: 'First aid restock for the mosque relief point',
        description: 'The relief point treats cuts and scrapes from the cleanup every day and its kits are nearly empty.',
        place: 'kbMosque', by: 'teratai',
        items: [
          { code: 'MEDICAL_SUPPLIES', unit: 'kit', description: 'First aid kits for the relief point', target: 15 },
          { code: 'MEDICAL_SUPPLIES', unit: 'box', description: 'Sterile bandages', target: 25 },
        ],
      },
      {
        title: 'Tarpaulins for roof repairs in Kuala Krai',
        description: 'Wind took roof sheets off a row of houses. Tarpaulins would keep the rooms dry until repairs start.',
        place: 'kualaKrai', by: 'member',
        items: [{ code: 'SHELTER_SUPPLIES', unit: 'piece', description: 'Tarpaulin sheets for damaged roofs', target: 60 }],
      },
      {
        title: 'Sanitary supplies for the trade centre hall',
        description: 'The second hall has taken in more families than planned and the supplies table is bare.',
        place: 'kbTradeCentre', by: 'member',
        items: [
          { code: 'HYGIENE', unit: 'pack', description: 'Sanitary pads for the hall', target: 120 },
          { code: 'HYGIENE', unit: 'kit', description: 'Family hygiene kits for new arrivals', target: 40 },
        ],
      },
    ],
  },
  {
    key: 'terengganu',
    title: 'Terengganu coastal surge',
    description:
      'A response to a coastal surge near Kuala Nerus. Several fishing villages lost power and clean water. ' +
      'Water and shelter are short, and some needs are still uncovered.',
    cover: 'cover-kuantan',
    photo: 'flood5.webp',
    lead: { org: 'pantai', outcome: 'accepted' },
    participants: [
      { org: 'jambatan', outcome: 'accepted' },
      { org: 'tangan', outcome: 'accepted' },
      { org: 'harmoni', outcome: 'accepted' },
      { org: 'cahaya', outcome: 'pending' },
    ],
    featured: true,
    completion: 0.3,
    requests: [
      {
        title: 'Clean water for the fishing village relief point',
        description: 'The village water supply is contaminated. Families are collecting water at the stadium relief point.',
        place: 'seberangTakir', by: 'member',
        items: [
          { code: 'WATER', unit: 'litre', description: 'Bulk drinking water', target: 4000 },
          { code: 'WATER', unit: 'bottle', description: 'Bottled water for families walking home', target: 600 },
        ],
      },
      {
        title: 'Tents for families whose houses were damaged',
        description: 'Eleven houses lost their roofs. Families want to stay near their homes rather than in the hall.',
        place: 'kualaTerengganu', by: 'tangan',
        items: [
          { code: 'SHELTER_SUPPLIES', unit: 'set', description: 'Family tents', target: 15 },
          { code: 'SHELTER_SUPPLIES', unit: 'piece', description: 'Tarpaulin sheets', target: 60 },
        ],
      },
      {
        title: 'Food for the night shift at the relief point',
        description: 'Volunteers and families at the relief point overnight need simple food that keeps.',
        place: 'kualaNerus', by: 'member',
        items: [{ code: 'FOOD', unit: 'pack', description: 'Instant noodles', target: 300 }],
      },
      {
        title: 'Medical volunteers for the coastal clinic',
        description: 'The clinic sees wound infections from the surge. No organization in this event has medical staff yet.',
        place: 'kualaNerus', by: 'pantai',
        items: [
          { code: 'MEDICAL_ASSISTANCE', unit: 'person', description: 'Nurses or medical assistants', target: 3 },
          { code: 'MEDICAL_SUPPLIES', unit: 'box', description: 'Sterile bandages', target: 25 },
        ],
      },
      {
        title: 'Repairing fishing boats',
        description: 'Fishermen cannot work until their boats are repaired. A small fund pays for parts.',
        place: 'seberangTakir', by: 'member',
        items: [funds('Boat repair parts', '4', 'some')],
      },
      {
        title: 'Generator fuel for the relief point',
        description: 'The relief point runs on a generator until power returns.',
        place: 'kualaNerus', by: 'harmoni',
        items: [funds('Generator fuel', '2', 'met'), { code: 'FOOD', unit: 'pack', description: 'Instant noodles for volunteers', target: 120 }],
      },
      {
        title: 'Moving families from the low-lying street',
        description: 'Six families on the low street want to move to the hall before the next high tide.',
        place: 'kualaTerengganu', by: 'member',
        items: [{ code: 'TRANSPORT', unit: 'truck', description: 'Trucks to move belongings', target: 2 }],
      },
    ],
  },
  {
    key: 'kuantan',
    title: 'Kuantan flash floods',
    description:
      'A flash flood after heavy rain in Kuantan. Water rose fast in the evening and fell within two days, ' +
      'leaving homes to clean and families needing food and hygiene items.',
    cover: 'cover-kuantan',
    photo: 'flood.jpeg',
    lead: { org: 'rimba', outcome: 'accepted' },
    participants: [
      { org: 'seri', outcome: 'accepted' },
      { org: 'harmoni', outcome: 'accepted' },
      { org: 'teratai', outcome: 'accepted' },
    ],
    featured: true,
    completion: 0.55,
    requests: [
      {
        title: 'Food packs for the Darul Makmur relief point',
        description: 'Families from four streets are collecting food at the stadium each morning.',
        place: 'kuantan', by: 'member',
        items: [{ code: 'FOOD', unit: 'pack', description: 'Family food packs', target: 120 }, { code: 'WATER', unit: 'bottle', description: 'Bottled water', target: 300 }],
      },
      {
        title: 'Cleaning out flooded homes',
        description: 'Mud and wet furniture need to come out before mould sets in.',
        place: 'tanjungLumpur', by: 'member',
        items: [{ code: 'CLEANUP', unit: 'person', description: 'Cleanup volunteers for three days', target: 8 }],
      },
      {
        title: 'Hygiene supplies for returning families',
        description: 'Families going home need soap, detergent and sanitary items.',
        place: 'tanjungLumpur', by: 'harmoni',
        items: [{ code: 'HYGIENE', unit: 'pack', description: 'Sanitary pads', target: 100 }, funds('Detergent and disinfectant', '2', 'most')],
      },
      {
        title: 'Evacuation boats on standby',
        description: 'More rain is forecast. Boats should stay on standby near the river for two more days.',
        place: 'kuantanTown', by: 'seri',
        items: [{ code: 'TRANSPORT', unit: 'boat', description: 'Boats on standby with crew', target: 3 }],
      },
      {
        title: 'Medicine for the mobile clinic',
        description: 'The mobile clinic is visiting the worst-hit streets.',
        place: 'kuantan', by: 'teratai',
        items: [{ code: 'MEDICAL_SUPPLIES', unit: 'box', description: 'Paracetamol 500 mg', target: 20 }, { code: 'MEDICAL_SUPPLIES', unit: 'kit', description: 'First aid kits', target: 10 }],
      },
      {
        title: 'Replacing school uniforms',
        description: 'Children lost their school uniforms. Parents asked for help before school reopens.',
        place: 'kuantanTown', by: 'member',
        items: [funds('School uniforms for 20 children', '3', 'met')],
      },
    ],
  },
  {
    key: 'klang',
    title: 'Klang Valley flash-flood cleanup',
    description:
      'A cleanup after a flash flood near Bukit Jalil. Most work is done: the remaining requests are small.',
    cover: 'cover-kota-bharu',
    photo: 'flood4.webp',
    lead: { org: 'lembah', outcome: 'accepted' },
    participants: [{ org: 'pelangi', outcome: 'accepted' }, { org: 'cahaya', outcome: 'accepted' }],
    completion: 0.85,
    requests: [
      {
        title: 'Meals for the cleanup volunteers',
        description: 'Volunteers clearing the low-lying flats need lunch for four days.',
        place: 'bukitJalil', by: 'member',
        items: [{ code: 'FOOD', unit: 'pack', description: 'Family food packs', target: 80 }],
      },
      {
        title: 'Clearing the community hall',
        description: 'The hall is used as a food bank and must be cleared first.',
        place: 'klang', by: 'lembah',
        items: [{ code: 'CLEANUP', unit: 'person', description: 'Cleanup volunteers for two days', target: 6 }],
      },
      {
        title: 'Hygiene kits for the flats',
        description: 'Residents of two blocks lost bathroom supplies.',
        place: 'shahAlam', by: 'member',
        items: [{ code: 'HYGIENE', unit: 'kit', description: 'Family hygiene kits', target: 40 }],
      },
      {
        title: 'Clothing for children from the flats',
        description: 'Children’s clothes were the most damaged.',
        place: 'shahAlam', by: 'pelangi',
        items: [{ code: 'CLOTHING', unit: 'piece', description: 'T-shirts', target: 90 }, funds('Children’s shoes', '2', 'met')],
      },
    ],
  },
  {
    key: 'drive',
    title: 'Back-to-school hygiene drive',
    description: 'A small drive collecting hygiene items and clothing for students from flood-hit families.',
    cover: 'cover-kuantan',
    lead: { org: 'pelangi', outcome: 'accepted' },
    participants: [{ org: 'lembah', outcome: 'accepted' }],
    completion: 0.4,
    requests: [
      {
        title: 'Hygiene packs for students',
        description: 'One pack per student at two schools.',
        place: 'bukitJalil', by: 'member',
        items: [{ code: 'HYGIENE', unit: 'pack', description: 'Sanitary pads for older students', target: 60 }, { code: 'HYGIENE', unit: 'kit', description: 'Hygiene kits', target: 50 }],
      },
      {
        title: 'T-shirts for sports day',
        description: 'The schools want every student in a clean shirt for sports day.',
        place: 'bukitJalil', by: 'member',
        items: [{ code: 'CLOTHING', unit: 'piece', description: 'T-shirts', target: 120 }],
      },
    ],
  },
  {
    key: 'pahang',
    title: 'Pahang river overflow',
    description: 'An event created after river levels rose upstream. It is waiting for its lead organization to accept.',
    cover: 'cover-kuantan',
    photo: 'flood.jpeg',
    lead: { org: 'seri', outcome: 'pending' },
  },
  {
    key: 'besut',
    title: 'Besut landslide relief',
    description: 'A landslide response. The first organization invited to lead declined; a second invitation is waiting.',
    cover: 'cover-kota-bharu',
    photo: 'flood2.jpg',
    lead: { org: 'bayu', outcome: 'declined', reinvite: 'pantai' },
  },
];

/** Appeals: funds-only requests outside any event. */
export const APPEALS: RequestSpec[] = [
  { title: 'Wheelchair for my father after the flood', description: 'His wheelchair was washed away. A basic replacement would let him attend his clinic visits.', place: 'kbHospital', by: 'member', items: [funds('A basic wheelchair', '3', 'met')] },
  { title: 'Rebuilding the surau kitchen', description: 'The kitchen that fed the evacuation centre needs new stoves and gas piping.', place: 'kbMosque', by: 'nur', items: [funds('Stoves and gas piping', '4', 'most')] },
  { title: 'Replacing a fisherman’s nets', description: 'The surge destroyed his nets; he has not worked for two weeks.', place: 'kualaNerus', by: 'member', items: [funds('Fishing nets', '2.5', 'some')] },
  { title: 'Rescue boat engine repair', description: 'One of our boats lost its engine during the Kelantan operation.', place: 'tumpat', by: 'bayu', items: [funds('Outboard engine repair', '4', 'some')] },
  { title: 'School fees for three children', description: 'The family shop was flooded and the term fees are due.', place: 'kuantan', by: 'member', items: [funds('One term of school fees', '2', 'met')] },
  { title: 'Medical bills after a flood injury', description: 'A deep cut from debris needed stitches and follow-up visits.', place: 'bukitJalil', by: 'member', items: [funds('Clinic follow-up visits', '1.5', 'none')] },
  { title: 'Restocking the youth club’s relief store', description: 'Our store was emptied during two drives this year.', place: 'bukitJalil', by: 'pelangi', items: [funds('Relief store restock', '3', 'some')] },
  { title: 'Water filters for a longhouse community', description: 'Their water tank was contaminated and the road is still closed.', place: 'kuantan', by: 'harmoni', items: [funds('Household water filters', '3.5', 'most')] },
];
