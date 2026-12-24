import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Paginated } from '../common/paginated.js';
import { EventBus } from '../events/event-bus.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateTechnicianDto } from './dto/create-technician.dto.js';
import type { ListTechniciansQuery } from './dto/list-technicians.query.js';
import { type TechnicianDto, toTechnicianDto } from './dto/technician.dto.js';
import {
  MANUAL_STATUSES,
  type UpdateTechnicianDto,
} from './dto/update-technician.dto.js';

/** The order technicians are listed in. */
const ORDER: Prisma.TechnicianOrderByWithRelationInput[] = [
  { name: 'asc' },
  { id: 'asc' },
];

/** Every query here filters by the caller's company. */
@Injectable()
export class TechniciansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventBus,
  ) {}

  async listAll(companyId: string): Promise<TechnicianDto[]> {
    const rows = await this.prisma.technician.findMany({
      where: { companyId },
      orderBy: ORDER,
    });
    return rows.map(toTechnicianDto);
  }

  async list(
    companyId: string,
    { status, trade, limit, offset }: ListTechniciansQuery,
  ): Promise<Paginated<TechnicianDto>> {
    const where: Prisma.TechnicianWhereInput = {
      companyId,
      status,
      trades: trade && { has: trade },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.technician.findMany({
        where,
        orderBy: ORDER,
        skip: offset,
        take: limit,
      }),
      this.prisma.technician.count({ where }),
    ]);
    return { data: rows.map(toTechnicianDto), total, limit, offset };
  }

  async get(companyId: string, id: string): Promise<TechnicianDto> {
    const row = await this.prisma.technician.findFirst({
      where: { id, companyId },
    });
    if (!row) throw new NotFoundException('Not found');
    return toTechnicianDto(row);
  }

  /** By the e-mail exactly as stored, unique within a company. */
  async findByEmail(
    companyId: string,
    email: string,
  ): Promise<TechnicianDto | null> {
    const row = await this.prisma.technician.findFirst({
      where: { companyId, email },
    });
    return row && toTechnicianDto(row);
  }

  async create(
    companyId: string,
    dto: CreateTechnicianDto,
  ): Promise<TechnicianDto> {
    const { name, email, phone, trades, baseLat, baseLng } = dto;
    const row = await this.prisma.technician.create({
      data: { companyId, name, email, phone, trades, baseLat, baseLng },
    });
    return toTechnicianDto(row);
  }

  async update(
    companyId: string,
    id: string,
    dto: UpdateTechnicianDto,
  ): Promise<TechnicianDto> {
    const { name, phone, trades, status, baseLat, baseLng } = dto;
    const data = { name, phone, trades, status, baseLat, baseLng };
    if (status === undefined) {
      // No row of this company with this id: P2025, which the filter makes a 404.
      const row = await this.prisma.technician.update({
        where: { id, companyId },
        data,
      });
      return toTechnicianDto(row);
    }
    const result = await this.prisma.$transaction(async (tx) => {
      // Written first, to learn whether it changes anything.
      const { count: changed } = await tx.technician.updateMany({
        where: {
          id,
          companyId,
          status: { in: MANUAL_STATUSES, not: status },
        },
        data: { status },
      });
      // The condition is part of the write, on the row a job start also writes.
      const { count } = await tx.technician.updateMany({
        where: { id, companyId, status: { in: MANUAL_STATUSES } },
        data,
      });
      const row = await tx.technician.findFirst({ where: { id, companyId } });
      if (!row) throw new NotFoundException('Not found');
      if (count === 0) throw new ConflictException('Technician is on a job');
      return { dto: toTechnicianDto(row), changed: changed > 0 };
    });
    // After the commit only.
    if (result.changed) {
      const { dto } = result;
      this.events.publish({
        type: 'technician.status_changed',
        companyId,
        technician: { id: dto.id, status: dto.status },
        at: dto.updatedAt,
      });
    }
    return result.dto;
  }
}
