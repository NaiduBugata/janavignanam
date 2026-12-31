import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { type ScheduleInput } from './schedule';
import { ScheduleService } from './schedule.service';
import { WorkspaceService } from './workspace.service';

function bearer(authorization?: string): string {
  const match = /^Bearer\s+(.+)$/i.exec(authorization || '');
  if (!match) throw new UnauthorizedException('Sign in required');
  return match[1].trim();
}

/** Strips any client-supplied role/workspaceId so authorization relies exclusively on DB identity. */
function sanitizeScheduleBody(
  body: Record<string, unknown> | undefined,
): ScheduleInput {
  if (!body || typeof body !== 'object') return {};
  const allowed: ScheduleInput = {
    title: typeof body.title === 'string' ? body.title : undefined,
    scheduleDate:
      typeof body.scheduleDate === 'string' ? body.scheduleDate : undefined,
    startTime: typeof body.startTime === 'string' ? body.startTime : undefined,
    endTime: typeof body.endTime === 'string' ? body.endTime : undefined,
    eventType: typeof body.eventType === 'string' ? body.eventType : undefined,
    venue: typeof body.venue === 'string' ? body.venue : undefined,
    constituency:
      typeof body.constituency === 'string' ? body.constituency : undefined,
    division: typeof body.division === 'string' ? body.division : undefined,
    mandal: typeof body.mandal === 'string' ? body.mandal : undefined,
    village: typeof body.village === 'string' ? body.village : undefined,
    meetingWith:
      typeof body.meetingWith === 'string' ? body.meetingWith : undefined,
    contactNumber:
      typeof body.contactNumber === 'string' ? body.contactNumber : undefined,
    purpose: typeof body.purpose === 'string' ? body.purpose : undefined,
    remarks: typeof body.remarks === 'string' ? body.remarks : undefined,
    status: typeof body.status === 'string' ? body.status : undefined,
    confirmOverlap: Boolean(body.confirmOverlap),
    idempotencyKey:
      typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
  };
  return allowed;
}

@Controller('api/workspace/schedules')
export class ScheduleController {
  constructor(
    private readonly schedules: ScheduleService,
    private readonly workspace: WorkspaceService,
  ) {}

  @Get()
  async list(
    @Query('view') view = 'today',
    @Query('date') date = '',
    @Query('page') page = '1',
    @Query('limit') limit = '50',
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    return this.schedules.listSchedules({
      view,
      date: date || undefined,
      page: Number(page) || 1,
      limit: Number(limit) || 50,
      user,
    });
  }

  @Get('by-date')
  async byDate(
    @Query('date') date: string,
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    const items = await this.schedules.getSchedulesForDateAuthorized(
      date,
      user,
    );
    return { date, items };
  }

  @Get('share/meta')
  async shareMeta(
    @Query('mode') mode = 'daily',
    @Query('date') date = '',
    @Query('scheduleId') scheduleId = '',
    @Query('template') template = '1',
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    return this.schedules.getShareMeta({
      mode: mode === 'single' ? 'single' : 'daily',
      date: date || undefined,
      scheduleId: scheduleId || undefined,
      templateId: Number(template) || 1,
      user,
    });
  }

  @Get('share/preview')
  async sharePreview(
    @Query('mode') mode = 'daily',
    @Query('date') date = '',
    @Query('scheduleId') scheduleId = '',
    @Query('template') template = 'all',
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    const templateId =
      template && template !== 'all' ? Number(template) || 1 : undefined;
    return this.schedules.getSharePreviews({
      mode: mode === 'single' ? 'single' : 'daily',
      date: date || undefined,
      scheduleId: scheduleId || undefined,
      templateId,
      user,
    });
  }

  @Get('share/image')
  async shareImage(
    @Query('mode') mode = 'daily',
    @Query('date') date = '',
    @Query('scheduleId') scheduleId = '',
    @Query('template') template = '1',
    @Query('page') page = '1',
    @Query('download') download = '',
    @Headers('authorization') authorization: string | undefined,
    @Res() res: Response,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    const rendered = await this.schedules.renderScheduleImages({
      mode: mode === 'single' ? 'single' : 'daily',
      date: date || undefined,
      scheduleId: scheduleId || undefined,
      templateId: Number(template) || 1,
      page: Number(page) || 1,
      user,
    });
    const target = rendered.pages[0];
    if (!target?.png) {
      throw new BadRequestException('Could not generate the requested page.');
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Length', String(target.png.length));
    res.setHeader(
      'Content-Disposition',
      `${download === '1' ? 'attachment' : 'inline'}; filename="${target.filename}"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Schedule-Revision', rendered.revisionHash);
    res.setHeader('X-Schedule-Pages', String(rendered.totalPages));
    res.end(target.png);
  }

  @Get('share/logs')
  async shareLogs(@Headers('authorization') authorization?: string) {
    const user = await this.workspace.authenticate(bearer(authorization));
    return this.schedules.listSendLogs(user);
  }

  @Post('share/send-to-mp')
  async sendToMp(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    const templateId = Number(body?.templateId);
    if (!Number.isInteger(templateId) || templateId < 1 || templateId > 5) {
      throw new BadRequestException(
        'Template ID must be an integer between 1 and 5.',
      );
    }
    return this.schedules.sendScheduleToMp(
      {
        mode: body?.mode === 'single' ? 'single' : 'daily',
        date: typeof body?.date === 'string' ? body.date : undefined,
        scheduleId:
          typeof body?.scheduleId === 'string' ? body.scheduleId : undefined,
        templateId,
        confirmed: body?.confirmed === true,
        recipientIds: Array.isArray(body?.recipientIds)
          ? body.recipientIds.map((id) => String(id).trim()).filter(Boolean)
          : undefined,
        idempotencyKey:
          typeof body?.idempotencyKey === 'string'
            ? body.idempotencyKey
            : undefined,
      },
      user,
    );
  }

  @Get(':id')
  async one(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    return this.schedules.getScheduleByIdAuthorized(id, user);
  }

  @Post()
  async create(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    return this.schedules.createSchedule(sanitizeScheduleBody(body), user);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization?: string,
  ) {
    const user = await this.workspace.authenticate(bearer(authorization));
    return this.schedules.updateSchedule(id, sanitizeScheduleBody(body), user);
  }
}
