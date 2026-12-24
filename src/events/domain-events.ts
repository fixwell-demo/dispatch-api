import type { JobStatus, TechnicianStatus } from '../generated/prisma/enums.js';
import type { ChangeOrigin } from './change-origin.js';

/**
 * Something that changed, for one company. `companyId` picks who hears of it and
 * `origin` who is told outside; neither is sent on. `at` is an ISO date-time.
 */
export type DomainEvent =
  | {
      type: 'job.status_changed';
      companyId: string;
      origin: ChangeOrigin;
      job: {
        id: string;
        reference: string;
        status: JobStatus;
        technicianId: string | null;
      };
      at: string;
    }
  | {
      type: 'technician.status_changed';
      companyId: string;
      technician: { id: string; status: TechnicianStatus };
      at: string;
    }
  | {
      type: 'technician.position';
      companyId: string;
      technician: {
        id: string;
        status: TechnicianStatus;
        lat: number;
        lng: number;
      };
      at: string;
    }
  | { type: 'tracking.reset'; companyId: string; at: string };
