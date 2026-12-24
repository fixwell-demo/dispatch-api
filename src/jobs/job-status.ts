import { JobStatus, TechnicianStatus } from '../generated/prisma/enums.js';

/** Where a job may go from each status. Assigning is its own operation. */
export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  UNASSIGNED: [JobStatus.CANCELLED],
  ASSIGNED: [JobStatus.EN_ROUTE, JobStatus.CANCELLED],
  EN_ROUTE: [JobStatus.IN_PROGRESS, JobStatus.CANCELLED],
  IN_PROGRESS: [JobStatus.COMPLETED, JobStatus.CANCELLED],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

/**
 * What a job going from `from` to `to` says about its technician; null for
 * nothing. Cancelling a job nobody had started frees nobody: the technician may
 * be busy with another one.
 */
export function technicianStatusFor(
  from: JobStatus,
  to: JobStatus,
): TechnicianStatus | null {
  switch (to) {
    case JobStatus.EN_ROUTE:
      return TechnicianStatus.EN_ROUTE;
    case JobStatus.IN_PROGRESS:
      return TechnicianStatus.ON_JOB;
    case JobStatus.COMPLETED:
      return TechnicianStatus.AVAILABLE;
    case JobStatus.CANCELLED:
      return from === JobStatus.EN_ROUTE || from === JobStatus.IN_PROGRESS
        ? TechnicianStatus.AVAILABLE
        : null;
    default:
      return null;
  }
}
