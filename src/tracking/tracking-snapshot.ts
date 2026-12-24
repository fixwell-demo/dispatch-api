import { Injectable } from '@nestjs/common';
import type { JobDto } from '../jobs/dto/job.dto.js';
import { JobsService } from '../jobs/jobs.service.js';
import type { TechnicianDto } from '../technicians/dto/technician.dto.js';
import { TechniciansService } from '../technicians/technicians.service.js';

export interface Snapshot {
  technicians: TechnicianDto[];
  jobs: JobDto[];
  at: string;
}

/** What a client starts from. */
@Injectable()
export class TrackingSnapshot {
  constructor(
    private readonly technicians: TechniciansService,
    private readonly jobs: JobsService,
  ) {}

  async of(companyId: string): Promise<Snapshot> {
    const at = new Date().toISOString();
    const [technicians, jobs] = await Promise.all([
      this.technicians.listAll(companyId),
      this.jobs.listUnfinished(companyId),
    ]);
    return { technicians, jobs, at };
  }
}
