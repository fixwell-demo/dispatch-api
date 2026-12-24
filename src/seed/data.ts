// Fictional companies, people and places. Ids are fixed so tests and links
// survive a reseed.
//
// Positions are arbitrary grid points on a real road network, so that drive
// times are realistic. They do not correspond to the invented addresses or to
// any real person or business.
import type {
  JobStatus,
  TechnicianStatus,
  Trade,
} from '../generated/prisma/enums.js';

export interface CompanyFixture {
  id: string;
  slug: string;
  name: string;
}

export interface TechnicianFixture {
  id: string;
  companyId: string;
  name: string;
  email: string;
  phone: string;
  trades: Trade[];
  status: TechnicianStatus;
  lat: number | null;
  lng: number | null;
  baseLat: number;
  baseLng: number;
}

export interface JobFixture {
  id: string;
  companyId: string;
  reference: string;
  title: string;
  trade: Trade;
  customerName: string;
  address: string;
  lat: number;
  lng: number;
  status: JobStatus;
  technicianId: string | null;
  /** Minutes after 00:00 UTC on the day of the seed; null when unscheduled. */
  startMinutes: number | null;
  durationMinutes: number;
}

const fixtureId = (group: number, n: number): string =>
  `0193f000-0000-7000-800${group}-${String(n).padStart(12, '0')}`;

const companyId = (n: number) => fixtureId(0, n);
const technicianId = (n: number) => fixtureId(1, n);
const jobId = (n: number) => fixtureId(2, n);

export const FIXWELL_ID = companyId(1);
export const HARBOURLINE_ID = companyId(2);

export const TECHNICIAN_IDS = {
  fixwell: {
    plumber: technicianId(1),
    electrician: technicianId(2),
    cleaner: technicianId(3),
    applianceRepairer: technicianId(4),
    plumberAppliance: technicianId(5),
    electricianAppliance: technicianId(6),
    secondCleaner: technicianId(7),
    offDuty: technicianId(8),
  },
  harbourline: {
    plumber: technicianId(9),
    electrician: technicianId(10),
    cleanerAppliance: technicianId(11),
  },
} as const;

export const JOB_IDS = {
  fixwell: {
    completed: jobId(1001),
    inProgress: jobId(1002),
    enRoute: jobId(1005),
    assigned: jobId(1003),
    unassigned: jobId(1014),
  },
  harbourline: {
    inProgress: jobId(2001),
    unassigned: jobId(2005),
  },
} as const;

export const COMPANIES: CompanyFixture[] = [
  { id: FIXWELL_ID, slug: 'fixwell', name: 'Fixwell Home Services' },
  { id: HARBOURLINE_ID, slug: 'harbourline', name: 'Harbourline Repairs' },
];

const at = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

const { fixwell, harbourline } = TECHNICIAN_IDS;

export const TECHNICIANS: TechnicianFixture[] = [
  {
    id: fixwell.plumber,
    companyId: FIXWELL_ID,
    name: 'Tessa Marlowe',
    email: 'tessa.marlowe@example.com',
    phone: '555-0101',
    trades: ['PLUMBING'],
    status: 'ON_JOB',
    lat: 38.251,
    lng: -122.642,
    baseLat: 38.235,
    baseLng: -122.634,
  },
  {
    id: fixwell.electrician,
    companyId: FIXWELL_ID,
    name: 'Rowan Quill',
    email: 'rowan.quill@example.com',
    phone: '555-0102',
    trades: ['ELECTRICAL'],
    status: 'EN_ROUTE',
    lat: 38.247,
    lng: -122.619,
    baseLat: 38.258,
    baseLng: -122.606,
  },
  {
    id: fixwell.cleaner,
    companyId: FIXWELL_ID,
    name: 'Idris Fenwick',
    email: 'idris.fenwick@example.com',
    phone: '555-0103',
    trades: ['CLEANING'],
    status: 'ON_JOB',
    lat: 38.221,
    lng: -122.664,
    baseLat: 38.214,
    baseLng: -122.649,
  },
  {
    id: fixwell.applianceRepairer,
    companyId: FIXWELL_ID,
    name: 'Nadia Corvell',
    email: 'nadia.corvell@example.com',
    phone: '555-0104',
    trades: ['APPLIANCE_REPAIR'],
    status: 'AVAILABLE',
    lat: 38.269,
    lng: -122.655,
    baseLat: 38.269,
    baseLng: -122.655,
  },
  {
    id: fixwell.plumberAppliance,
    companyId: FIXWELL_ID,
    name: 'Jonah Penrose',
    email: 'jonah.penrose@example.com',
    phone: '555-0105',
    trades: ['PLUMBING', 'APPLIANCE_REPAIR'],
    status: 'AVAILABLE',
    lat: 38.239,
    lng: -122.681,
    baseLat: 38.239,
    baseLng: -122.681,
  },
  {
    id: fixwell.electricianAppliance,
    companyId: FIXWELL_ID,
    name: 'Maren Ashby',
    email: 'maren.ashby@example.com',
    phone: '555-0106',
    trades: ['ELECTRICAL', 'APPLIANCE_REPAIR'],
    status: 'AVAILABLE',
    lat: 38.275,
    lng: -122.625,
    baseLat: 38.275,
    baseLng: -122.625,
  },
  {
    id: fixwell.secondCleaner,
    companyId: FIXWELL_ID,
    name: 'Theo Brackwell',
    email: 'theo.brackwell@example.com',
    phone: '555-0107',
    trades: ['CLEANING'],
    status: 'AVAILABLE',
    lat: 38.226,
    lng: -122.609,
    baseLat: 38.226,
    baseLng: -122.609,
  },
  {
    id: fixwell.offDuty,
    companyId: FIXWELL_ID,
    name: 'Lena Ostrow',
    email: 'lena.ostrow@example.com',
    phone: '555-0108',
    trades: ['PLUMBING', 'ELECTRICAL'],
    status: 'OFF_DUTY',
    lat: null,
    lng: null,
    baseLat: 38.245,
    baseLng: -122.67,
  },
  {
    id: harbourline.plumber,
    companyId: HARBOURLINE_ID,
    name: 'Casper Nyland',
    email: 'casper.nyland@example.com',
    phone: '555-0109',
    trades: ['PLUMBING'],
    status: 'ON_JOB',
    lat: 38.216,
    lng: -122.597,
    baseLat: 38.209,
    baseLng: -122.613,
  },
  {
    id: harbourline.electrician,
    companyId: HARBOURLINE_ID,
    name: 'Odette Varley',
    email: 'odette.varley@example.com',
    phone: '555-0110',
    trades: ['ELECTRICAL'],
    status: 'AVAILABLE',
    lat: 38.262,
    lng: -122.591,
    baseLat: 38.262,
    baseLng: -122.591,
  },
  {
    id: harbourline.cleanerAppliance,
    companyId: HARBOURLINE_ID,
    name: 'Milo Hartsfield',
    email: 'milo.hartsfield@example.com',
    phone: '555-0111',
    trades: ['CLEANING', 'APPLIANCE_REPAIR'],
    status: 'AVAILABLE',
    lat: 38.283,
    lng: -122.638,
    baseLat: 38.283,
    baseLng: -122.638,
  },
];

type JobRow = [
  number: number,
  trade: Trade,
  title: string,
  customerName: string,
  street: string,
  lat: number,
  lng: number,
  durationMinutes: number,
  booking?: [status: JobStatus, technicianId: string, start: string],
];

// A row without a booking is an unassigned, unscheduled job.
const toJob =
  (ownerId: string, prefix: string) =>
  ([
    number,
    trade,
    title,
    customerName,
    street,
    lat,
    lng,
    durationMinutes,
    booking,
  ]: JobRow): JobFixture => ({
    id: jobId(number),
    companyId: ownerId,
    reference: `${prefix}-${number}`,
    title,
    trade,
    customerName,
    address: `${street}, Northbay`,
    lat,
    lng,
    status: booking?.[0] ?? 'UNASSIGNED',
    technicianId: booking?.[1] ?? null,
    startMinutes: booking ? at(booking[2]) : null,
    durationMinutes,
  });

// prettier-ignore
const FIXWELL_JOBS: JobRow[] = [
  [1001, 'PLUMBING', 'Replace kitchen tap', 'Orla Penhallow', '14 Copperfern Lane', 38.24, -122.639, 60, ['COMPLETED', fixwell.plumber, '08:00']],
  [1002, 'PLUMBING', 'Fix leaking water heater', 'Bram Ashdown', '3 Tinsmith Hollow', 38.251, -122.642, 90, ['IN_PROGRESS', fixwell.plumber, '09:30']],
  [1003, 'PLUMBING', 'Unblock bathroom drain', 'Sunniva Reed', '27 Lantern Weir Road', 38.234, -122.652, 60, ['ASSIGNED', fixwell.plumber, '13:00']],
  [1004, 'ELECTRICAL', 'Replace consumer unit', 'Callum Verrick', '8 Saltgrass Court', 38.257, -122.613, 90, ['COMPLETED', fixwell.electrician, '08:00']],
  [1005, 'ELECTRICAL', 'Trace a tripping circuit', 'Ines Falkner', '41 Quillwort Street', 38.238, -122.628, 60, ['EN_ROUTE', fixwell.electrician, '10:30']],
  [1006, 'ELECTRICAL', 'Install outdoor lighting', 'Percival Aune', '6 Marigold Sluice', 38.265, -122.635, 120, ['ASSIGNED', fixwell.electrician, '14:00']],
  [1007, 'CLEANING', 'Deep clean before move-in', 'Halvard Mistry', '19 Bellwether Rise', 38.221, -122.664, 180, ['IN_PROGRESS', fixwell.cleaner, '09:00']],
  [1008, 'CLEANING', 'Carpet and upholstery clean', 'Wren Castellan', '52 Heronsgate Walk', 38.23, -122.656, 150, ['ASSIGNED', fixwell.cleaner, '13:30']],
  [1009, 'APPLIANCE_REPAIR', 'Dishwasher not draining', 'Dorian Pettifer', '11 Foxglove Quay', 38.267, -122.649, 45, ['COMPLETED', fixwell.applianceRepairer, '08:30']],
  [1010, 'APPLIANCE_REPAIR', 'Oven heating element', 'Ada Winterbourne', '33 Kettlewick Drive', 38.262, -122.667, 60, ['ASSIGNED', fixwell.applianceRepairer, '11:30']],
  [1011, 'APPLIANCE_REPAIR', 'Washing machine drum noise', 'Osric Delamere', '7 Brindle Orchard', 38.243, -122.675, 90, ['ASSIGNED', fixwell.plumberAppliance, '12:00']],
  [1012, 'ELECTRICAL', 'Fit smoke alarms', 'Marit Cullimore', '24 Plover Stile', 38.272, -122.619, 60, ['ASSIGNED', fixwell.electricianAppliance, '15:00']],
  [1013, 'CLEANING', 'End of tenancy clean', 'Fenella Sturgess', '2 Windlass Terrace', 38.224, -122.616, 240, ['ASSIGNED', fixwell.secondCleaner, '11:00']],
  [1014, 'PLUMBING', 'Running toilet cistern', 'Lucan Harrowgate', '16 Sorrel Bank', 38.246, -122.659, 45],
  [1015, 'ELECTRICAL', 'Dead sockets in hallway', 'Beatrix Lowell', '38 Cinderpath Close', 38.236, -122.622, 60],
  [1016, 'APPLIANCE_REPAIR', 'Fridge not cooling', 'Anselm Draycott', '5 Gannet Yard', 38.253, -122.67, 75],
  [1017, 'CLEANING', 'Post-renovation clean', 'Rosalind Peake', '29 Mallow Crescent', 38.218, -122.635, 210],
  [1018, 'PLUMBING', 'Low water pressure', 'Gideon Marsh', '47 Teasel Row', 38.279, -122.651, 60],
  [1019, 'ELECTRICAL', 'Add kitchen sockets', 'Elowen Sharrock', '10 Cobblers Reach', 38.229, -122.672, 120],
  [1020, 'APPLIANCE_REPAIR', 'Tumble dryer will not start', 'Tobiah Renwick', '21 Juniper Lock', 38.266, -122.604, 60],
];

// prettier-ignore
const HARBOURLINE_JOBS: JobRow[] = [
  [2001, 'PLUMBING', 'Burst pipe under sink', 'Verity Holloway', '4 Driftwood Passage', 38.216, -122.597, 120, ['IN_PROGRESS', harbourline.plumber, '09:00']],
  [2002, 'PLUMBING', 'Replace shower mixer', 'Emrys Calder', '18 Tidemill Lane', 38.223, -122.604, 60, ['ASSIGNED', harbourline.plumber, '13:00']],
  [2003, 'ELECTRICAL', 'Repair porch light', 'Sabine Oakhurst', '9 Pilot Light Square', 38.259, -122.595, 60, ['COMPLETED', harbourline.electrician, '08:00']],
  [2004, 'ELECTRICAL', 'Replace extractor fan', 'Corwin Ellery', '35 Buoy Street', 38.266, -122.602, 90, ['ASSIGNED', harbourline.electrician, '11:00']],
  [2005, 'CLEANING', 'Office window clean', 'Maelis Thorne', '12 Sextant Parade', 38.279, -122.625, 90],
  [2006, 'APPLIANCE_REPAIR', 'Freezer icing over', 'Ruaridh Penn', '26 Oarsman Green', 38.272, -122.643, 60],
];

export const JOBS: JobFixture[] = [
  ...FIXWELL_JOBS.map(toJob(FIXWELL_ID, 'FW')),
  ...HARBOURLINE_JOBS.map(toJob(HARBOURLINE_ID, 'HL')),
];
