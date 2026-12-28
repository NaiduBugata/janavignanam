import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AllowPlatformAdminToken,
  RequirePermissions,
} from '../iam/iam.decorators';
import { IamAuthGuard, type IamAuthenticatedRequest } from '../iam/iam.guard';
import { QueryRagDto, RagResponse } from './rag.dto';
import { RagService } from './rag.service';

@Controller('api/rag')
export class RagController {
  constructor(private readonly ragService: RagService) {}

  @Post('query')
  @UseGuards(IamAuthGuard)
  @AllowPlatformAdminToken()
  @RequirePermissions('rag.query')
  @HttpCode(HttpStatus.OK)
  async query(
    @Body() dto: QueryRagDto,
    @Req() req: IamAuthenticatedRequest,
  ): Promise<RagResponse> {
    return this.ragService.query(dto, req.iamPrincipal);
  }

  @Get('documents')
  @UseGuards(IamAuthGuard)
  @AllowPlatformAdminToken()
  @RequirePermissions('rag.documents')
  async listDocuments(): Promise<Array<Record<string, unknown>>> {
    return this.ragService.getDocuments();
  }

  @Get('status')
  async status(): Promise<Record<string, unknown>> {
    const python = await this.ragService.checkPythonEngineHealth();
    return {
      status: 'ok',
      python_engine_connected: python.available,
      active_engine: python.available ? 'python-rag' : 'native-rag',
      details: python.data || null,
    };
  }
}
