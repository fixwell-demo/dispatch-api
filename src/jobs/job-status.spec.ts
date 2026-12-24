import { JobStatus } from '../generated/prisma/enums.js';
import {
  canTransition,
  JOB_TRANSITIONS,
  technicianStatusFor,
} from './job-status.js';

const ALL = Object.values(JobStatus);

const ALLOWED = [
  'UNASSIGNED>CANCELLED',
  'ASSIGNED>EN_ROUTE',
  'ASSIGNED>CANCELLED',
  'EN_ROUTE>IN_PROGRESS',
  'EN_ROUTE>CANCELLED',
  'IN_PROGRESS>COMPLETED',
  'IN_PROGRESS>CANCELLED',
];

const pairs = ALL.flatMap((from) =>
  ALL.map((to) => [from, to, ALLOWED.includes(`${from}>${to}`)] as const),
);

describe('canTransition', () => {
  it('covers every pair', () => {
    expect(pairs).toHaveLength(36);
  });

  it.each(pairs)('%s to %s: %s', (from, to, allowed) => {
    expect(canTransition(from, to)).toBe(allowed);
    expect(JOB_TRANSITIONS[from].includes(to)).toBe(allowed);
  });
});

describe('technicianStatusFor', () => {
  it.each([
    ['UNASSIGNED', 'CANCELLED', null],
    ['ASSIGNED', 'EN_ROUTE', 'EN_ROUTE'],
    // The technician was not busy with this job.
    ['ASSIGNED', 'CANCELLED', null],
    ['EN_ROUTE', 'IN_PROGRESS', 'ON_JOB'],
    ['EN_ROUTE', 'CANCELLED', 'AVAILABLE'],
    ['IN_PROGRESS', 'COMPLETED', 'AVAILABLE'],
    ['IN_PROGRESS', 'CANCELLED', 'AVAILABLE'],
  ] as const)('%s to %s gives %s', (from, to, expected) => {
    expect(technicianStatusFor(from, to)).toBe(expected);
  });

  // Neither is a target of a status change.
  it.each(ALL)('%s to UNASSIGNED or ASSIGNED gives null', (from) => {
    expect(technicianStatusFor(from, 'UNASSIGNED')).toBeNull();
    expect(technicianStatusFor(from, 'ASSIGNED')).toBeNull();
  });
});
