import { JOB_IDS, TECHNICIAN_IDS } from '../../src/seed/data.js';

// Every route that needs a token. The ids are Fixwell's.
export const job = JOB_IDS.fixwell.unassigned;
export const technician = TECHNICIAN_IDS.fixwell.applianceRepairer;

/** A free slot whenever the tests run: the fixtures' jobs are all today. */
function tomorrowAt10(): string {
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return `${day}T10:00:00Z`;
}

// Each body is valid, so only authentication can refuse it.
export const WRITES: ['post' | 'patch', string, object][] = [
  [
    'post',
    '/technicians',
    {
      name: 'Maria Holt',
      email: 'maria.holt@example.com',
      phone: '555-0150',
      trades: ['PLUMBING'],
      baseLat: 38.24,
      baseLng: -122.64,
    },
  ],
  ['patch', `/technicians/${technician}`, { name: 'Taken Over' }],
  [
    'post',
    '/jobs',
    {
      reference: 'FW-2500',
      title: 'Replace radiator valve',
      trade: 'PLUMBING',
      customerName: 'Petra Lindell',
      address: '9 Sorrel Bank, Northbay',
      lat: 38.24,
      lng: -122.64,
      durationMinutes: 60,
    },
  ],
  ['patch', `/jobs/${job}`, { title: 'Taken over' }],
  [
    'post',
    `/jobs/${job}/assign`,
    { technicianId: TECHNICIAN_IDS.fixwell.plumberAppliance },
  ],
  [
    'post',
    `/jobs/${job}/schedule`,
    {
      technicianId: TECHNICIAN_IDS.fixwell.plumberAppliance,
      start: tomorrowAt10(),
    },
  ],
  ['post', `/jobs/${job}/status`, { status: 'CANCELLED' }],
];

export const READS = [
  '/technicians',
  `/technicians/${technician}`,
  '/jobs',
  `/jobs/${job}`,
  `/jobs/${job}/slots`,
];
