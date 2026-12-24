import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Paginated } from '../common/paginated.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateTechnicianDto } from './dto/create-technician.dto.js';
import type { ListTechniciansQuery } from './dto/list-technicians.query.js';
import { type TechnicianDto, toTechnicianDto } from './dto/technician.dto.js';
import {
  MANUAL_STATUSES,
  type UpdateTechnicianDto,
} from './dto/update-technician.dto.js';

/** Every query here filters by the caller's company. */
@Injectable()
export class TechniciansService {
  constructor(private readonly prisma: PrismaService) {}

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
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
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
    return this.prisma.$transaction(async (tx) => {
      // The condition is part of the write, on the row a job start also writes.
      const { count } = await tx.technician.updateMany({
        where: { id, companyId, status: { in: MANUAL_STATUSES } },
        data,
      });
      const row = await tx.technician.findFirst({ where: { id, companyId } });
      if (!row) throw new NotFoundException('Not found');
      if (count === 0) throw new ConflictException('Technician is on a job');
      return toTechnicianDto(row);
    });
  }
}
