import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ApiCompanyAuth } from '../auth/api-company-auth.js';
import { CompanyId } from '../auth/company-id.decorator.js';
import { RequireScopes } from '../auth/require-scopes.decorator.js';
import { SCOPES } from '../auth/scopes.js';
import { ApiErrorResponses } from '../common/api-error-responses.js';
import { HttpRunInterceptor } from '../runs/http-run.interceptor.js';
import { AtLeastOneFieldPipe } from '../common/at-least-one-field.pipe.js';
import { ErrorDto } from '../common/error.dto.js';
import { ApiPaginatedResponse, type Paginated } from '../common/paginated.js';
import { CreateTechnicianDto } from './dto/create-technician.dto.js';
import { ListTechniciansQuery } from './dto/list-technicians.query.js';
import { TechnicianDto } from './dto/technician.dto.js';
import { UpdateTechnicianDto } from './dto/update-technician.dto.js';
import { TechniciansService } from './technicians.service.js';

@ApiTags('technicians')
@ApiCompanyAuth()
@RequireScopes(SCOPES.read)
@UseInterceptors(HttpRunInterceptor)
@Controller('technicians')
export class TechniciansController {
  constructor(private readonly technicians: TechniciansService) {}

  @Get()
  @ApiPaginatedResponse(TechnicianDto)
  @ApiErrorResponses(400)
  list(
    @CompanyId() companyId: string,
    @Query() query: ListTechniciansQuery,
  ): Promise<Paginated<TechnicianDto>> {
    return this.technicians.list(companyId, query);
  }

  @Get(':id')
  @ApiOkResponse({ type: TechnicianDto })
  @ApiErrorResponses(400, 404)
  get(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TechnicianDto> {
    return this.technicians.get(companyId, id);
  }

  @Post()
  @RequireScopes(SCOPES.read, SCOPES.write)
  @ApiCreatedResponse({ type: TechnicianDto })
  @ApiErrorResponses(400, 409)
  create(
    @CompanyId() companyId: string,
    @Body() dto: CreateTechnicianDto,
  ): Promise<TechnicianDto> {
    return this.technicians.create(companyId, dto);
  }

  @Patch(':id')
  @RequireScopes(SCOPES.read, SCOPES.write)
  @ApiOkResponse({ type: TechnicianDto })
  @ApiErrorResponses(400, 404)
  @ApiResponse({
    status: 409,
    description: 'The status cannot be set while the technician is on a job',
    type: ErrorDto,
  })
  update(
    @CompanyId() companyId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(AtLeastOneFieldPipe) dto: UpdateTechnicianDto,
  ): Promise<TechnicianDto> {
    return this.technicians.update(companyId, id, dto);
  }
}
