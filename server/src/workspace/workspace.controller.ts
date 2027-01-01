import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Logger,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UnauthorizedException,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  CreateRecordDto,
  LoginDto,
  RegisterDto,
  UpdateProgressDto,
  WORKSPACE_SECTIONS,
  type WorkspaceSection,
} from './workspace.dto';
import { queryContacts } from './contacts-directory';
import { NewsService } from '../news/news.service';
import { WorkspaceService } from './workspace.service';
import { buildBriefing } from './one-page-briefing';
import { briefingPdf } from './progress-report';
import {
  GrokScannerService,
  matchIssueCategories,
} from './grok-scanner.service';
import { IamService } from '../iam/iam.service';
import { IamAuthGuard } from '../iam/iam.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../iam/iam.decorators';
import { hasAnyPermission, hasPermission } from '../iam/iam.policy';
import {
  getDefaultLocationHierarchy,
  recordMatchesLocationScope,
} from '../iam/iam-locations';
import {
  AcceptInvitationDto,
  ChangePasswordDto,
  CompleteActivationDto,
  VerifyActivationDto,
} from '../iam/iam.dto';

@Controller('api/workspace')
export class WorkspaceController {
  private readonly logger = new Logger(WorkspaceController.name);

  constructor(
    private readonly workspace: WorkspaceService,
    private readonly grokScanner: GrokScannerService,
    private readonly news: NewsService,
    @Optional() private readonly iam?: IamService,
  ) {}

  @Post('register')
  register(@Body() _body: RegisterDto) {
    throw new ForbiddenException(
      'Public self-registration is disabled. Contact your workspace administrator for an invitation.',
    );
  }

  @Post('login')
  login(@Body() body: LoginDto, @Headers('user-agent') userAgent?: string) {
    return this.workspace.login(
      body.email || body.username || '',
      body.password,
      userAgent || '',
    );
  }

  @Post('logout')
  logout(@Headers('authorization') authorization?: string) {
    return this.workspace.logout(bearer(authorization));
  }

  @Post('invitations/accept')
  acceptInvitation(
    @Body() body: AcceptInvitationDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    if (!this.iam) {
      throw new ForbiddenException('Invitation service unavailable.');
    }
    return this.iam.acceptInvitation(body, userAgent || '');
  }

  @Post('iam/activation/verify')
  verifyActivation(@Body() body: VerifyActivationDto) {
    if (!this.iam) {
      throw new ForbiddenException('Activation service unavailable.');
    }
    return this.iam.verifyActivationToken(body.token);
  }

  @Post('iam/activation/complete')
  completeActivation(
    @Body() body: CompleteActivationDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    if (!this.iam) {
      throw new ForbiddenException('Activation service unavailable.');
    }
    return this.iam.completeActivation(body, userAgent || '');
  }

  @Post('change-password')
  async changePassword(
    @Body() body: ChangePasswordDto,
    @Headers('authorization') authorization?: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    if (!this.iam) {
      throw new ForbiddenException('Password management unavailable.');
    }
    const principal = await this.workspace.authenticate(bearer(authorization), {
      allowOnboarding: true,
    });
    return this.iam.changePassword(principal, body, userAgent || '');
  }

  @Get('me')
  me(@Headers('authorization') authorization?: string) {
    return this.workspace.me(bearer(authorization), { allowOnboarding: true });
  }

  @Get('summary')
  async summary(@Headers('authorization') authorization?: string) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (
      !hasAnyPermission(principal, [
        'dashboard.view',
        'grievances.view',
        'projects.view',
        'news.view',
        'constituency.view',
        'campaigns.view',
        'events.view',
        'schedule.view',
        'analytics.view',
        'iam.overview.view',
        'iam.users.view',
      ])
    ) {
      throw new ForbiddenException(
        'Your role does not have access to the main MP workspace summary.',
      );
    }
    return this.workspace.summary(principal);
  }

  @Get('contacts')
  async contacts(
    @Query('q') q = '',
    @Query('division') division = '',
    @Query('assembly') assembly = '',
    @Query('mandal') mandal = '',
    @Query('role') role = '',
    @Query('page') page = '1',
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (!hasPermission(principal, 'constituency.view')) {
      throw new ForbiddenException(
        'You do not have permission (constituency.view) to access constituency contacts.',
      );
    }
    const hierarchy = getDefaultLocationHierarchy();
    const scopeFilter =
      principal.locationScope.mode !== 'workspace'
        ? (row: { assembly?: string; mandal?: string; village?: string }) =>
            recordMatchesLocationScope(
              principal.locationScope,
              {
                assemblyConstituency: row.assembly || '',
                mandal: row.mandal || '',
                village: row.village || '',
              },
              hierarchy,
            )
        : undefined;
    return queryContacts({
      q,
      division,
      assembly,
      mandal,
      role,
      page: Number(page) || 1,
      scopeFilter,
    });
  }

  @Get('records')
  async records(
    @Query('section') section: string,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (!WORKSPACE_SECTIONS.includes(section as WorkspaceSection)) {
      throw new UnauthorizedException('Unknown section');
    }
    return this.workspace.list(section as WorkspaceSection, principal);
  }

  @Get('reports/briefing')
  async briefing(
    @Query('format') format = '',
    @Headers('authorization') authorization: string | undefined,
    @Res() res: Response,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (format === 'pdf') {
      if (
        !hasAnyPermission(principal, [
          'reports.export',
          'grievances.export',
          'projects.export',
        ])
      ) {
        throw new ForbiddenException(
          'You do not have permission to export briefing PDFs.',
        );
      }
    } else if (
      !hasAnyPermission(principal, ['reports.view', 'reports.export'])
    ) {
      throw new ForbiddenException(
        'You do not have permission (reports.view) to view briefings.',
      );
    }

    const canGrievances = hasPermission(principal, 'grievances.view');
    const canEvents = hasPermission(principal, 'events.view');
    const canNews = hasPermission(principal, 'news.view');

    const [grievances, events, news] = await Promise.all([
      canGrievances
        ? this.workspace.savedRecords('grievances', principal)
        : Promise.resolve([]),
      canEvents
        ? this.workspace.savedRecords('events', principal)
        : Promise.resolve([]),
      canNews
        ? this.news.collectedProblems()
        : Promise.resolve({
            articles: 0,
            problemsCollected: 0,
            byCategory: [],
          }),
    ]);
    const briefing = buildBriefing({
      generatedOn: new Date().toISOString().slice(0, 10),
      news,
      grievances,
      events,
    });
    if (format === 'pdf') {
      if (this.iam) {
        await this.iam.recordAudit({
          actorUserId: principal.id,
          actorEmail: principal.email,
          targetId: 'briefing:pdf',
          targetType: 'export',
          workspaceId: principal.workspaceId,
          action: 'export.performed',
          outcome: 'success',
          updatedValues: { section: 'briefing', format: 'pdf' },
        });
      }
      sendFile(
        res,
        'one-page-report.pdf',
        'application/pdf',
        briefingPdf(briefing),
      );
      return;
    }
    res.json(briefing);
  }

  @Get('reports/export')
  @UseGuards(IamAuthGuard)
  @RequireAnyPermission(
    'grievances.export',
    'projects.export',
    'reports.export',
  )
  async export(
    @Query('section') section: string,
    @Query('format') format: string,
    @Headers('authorization') authorization: string | undefined,
    @Res() res: Response,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (section !== 'grievances' && section !== 'projects')
      throw new UnauthorizedException('Unknown section');
    if (format !== 'pdf' && format !== 'xlsx')
      throw new UnauthorizedException('Use pdf or xlsx');
    const file = await this.workspace.reportBundle(section, format, principal);
    sendFile(res, file.name, file.type, file.bytes);
  }

  @Get('records/:id/pdf')
  @UseGuards(IamAuthGuard)
  @RequireAnyPermission(
    'grievances.download',
    'projects.download',
    'records.download',
    'reports.export',
  )
  async pdf(
    @Param('id') id: string,
    @Headers('authorization') authorization: string | undefined,
    @Res() res: Response,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    const file = await this.workspace.reportFile(id, principal);
    sendFile(res, file.name, 'application/pdf', file.bytes);
  }

  @Get('records/:id')
  async one(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.get(id, principal);
  }

  @Post('records')
  @UseGuards(IamAuthGuard)
  @RequireAnyPermission(
    'grievances.create',
    'projects.create',
    'campaigns.create',
    'events.create',
    'schedule.create',
  )
  async create(
    @Body() body: CreateRecordDto,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.create(
      {
        section: body.section,
        title: body.title,
        detail: body.detail,
        status: body.status,
        createdBy: principal.email,
        srNumber: body.srNumber,
        fullName: body.fullName,
        contactNumber: body.contactNumber,
        address: body.address,
        email: body.email,
        village: body.village,
        mandal: body.mandal,
        division: body.division,
        assemblyConstituency: body.assemblyConstituency,
        dateOfVisit: body.dateOfVisit,
        referenceName: body.referenceName,
        referenceNumber: body.referenceNumber,
        categories: body.categories,
        others: body.others,
        actionTaken: body.actionTaken,
        actionToBeTaken: body.actionToBeTaken,
        assignedOfficer: body.assignedOfficer,
        assignedOfficerPhone: body.assignedOfficerPhone,
        issueDetail: body.issueDetail,
        resolutionStatus: body.resolutionStatus,
        deadline: body.deadline,
        place: body.place,
        visitDate: body.visitDate,
        visitTime: body.visitTime,
        leadPhone: body.leadPhone,
        designation: body.designation,
        followUpKind: body.followUpKind,
      },
      principal,
    );
  }

  @Post('records/:id/approve')
  @UseGuards(IamAuthGuard)
  @RequirePermissions('grievances.approve')
  async approve(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.approve(id, principal);
  }

  @Patch('records/:id')
  @UseGuards(IamAuthGuard)
  @RequireAnyPermission(
    'grievances.update',
    'grievances.update_own',
    'projects.update',
    'projects.update_own',
    'campaigns.update',
    'campaigns.update_own',
    'events.update',
    'events.update_own',
    'schedule.update',
  )
  async update(
    @Param('id') id: string,
    @Body() body: CreateRecordDto,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.update(id, body, principal);
  }

  @Delete('records/:id')
  @UseGuards(IamAuthGuard)
  @RequireAnyPermission(
    'grievances.delete',
    'projects.delete',
    'campaigns.delete',
    'events.delete',
  )
  async remove(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.remove(id, principal);
  }

  @Post('records/:id/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  async uploadDocument(
    @Param('id') id: string,
    @UploadedFile()
    file?: {
      buffer?: Buffer;
      originalname?: string;
      mimetype?: string;
      size?: number;
    },
    @Body()
    body?: {
      extractedText?: string;
      structuredData?: string;
    },
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (!file || !file.buffer) {
      throw new BadRequestException('Please select a document to upload.');
    }
    const validMimes = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/jpg',
    ];
    const isMimeValid =
      file.mimetype && validMimes.includes(file.mimetype.toLowerCase());
    const isExtValid = /\.(pdf|jpe?g|png)$/i.test(file.originalname || '');
    if (!isMimeValid && !isExtValid) {
      throw new BadRequestException(
        'Unsupported file format. Please upload a PDF, JPG, JPEG, or PNG document.',
      );
    }
    try {
      let preScanned:
        { extractedText?: string; structuredData?: any } | undefined;
      if (body?.extractedText) {
        let parsedStruct: any = undefined;
        if (body.structuredData) {
          try {
            parsedStruct =
              typeof body.structuredData === 'string'
                ? JSON.parse(body.structuredData)
                : body.structuredData;
          } catch {}
        }
        preScanned = {
          extractedText: body.extractedText,
          structuredData: parsedStruct,
        };
      }
      return await this.workspace.addDocumentToGrievance(
        id,
        {
          buffer: file.buffer,
          originalname: file.originalname || 'document',
          mimetype: file.mimetype || 'application/octet-stream',
          size: file.size || file.buffer.length,
        },
        preScanned,
        principal,
      );
    } catch (err: unknown) {
      if (
        err instanceof ForbiddenException ||
        err instanceof UnauthorizedException
      ) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Document upload error for grievance ${id}: ${msg}`);
      throw new BadRequestException(`Document upload failed: ${msg}`);
    }
  }

  @Get('records/:id/documents/:docId/file')
  async documentFile(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Query('download') download: string | undefined,
    @Query('token') queryToken: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Res() res: Response,
  ) {
    const token = authorization ? bearer(authorization) : queryToken;
    if (!token) throw new UnauthorizedException('Sign in required');
    const principal = await this.workspace.authenticate(token);

    const file = await this.workspace.getDocumentFile(id, docId, principal);
    const inline =
      (file.mimeType === 'application/pdf' ||
        file.mimeType.startsWith('image/')) &&
      download !== '1';
    const ascii = file.filename
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_');

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.end(file.buffer);
  }

  @Delete('records/:id/documents/:docId')
  async removeDocument(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.removeDocumentFromGrievance(id, docId, principal);
  }

  @Post('records/:id/documents/:docId/apply')
  async applyExtractedData(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.applyExtractedDataToGrievance(id, docId, principal);
  }

  @Post('documents/scan-preview')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  async scanPreview(
    @UploadedFile()
    file?: {
      buffer?: Buffer;
      originalname?: string;
      mimetype?: string;
      size?: number;
    },
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (!hasAnyPermission(principal, ['grievances.upload', 'records.upload'])) {
      throw new ForbiddenException(
        'You do not have permission to scan or upload documents.',
      );
    }
    if (!file || !file.buffer) {
      throw new BadRequestException('Please select a document to scan.');
    }
    const validMimes = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/jpg',
    ];
    const isMimeValid =
      file.mimetype && validMimes.includes(file.mimetype.toLowerCase());
    const isExtValid = /\.(pdf|jpe?g|png)$/i.test(file.originalname || '');
    if (!isMimeValid && !isExtValid) {
      throw new BadRequestException(
        'Unsupported file format. Please upload a PDF, JPG, JPEG, or PNG document.',
      );
    }
    try {
      const result = await this.grokScanner.scanDocument({
        buffer: file.buffer,
        mimeType: file.mimetype || 'application/octet-stream',
        filename: file.originalname || 'document',
      });
      return {
        filename: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size || file.buffer.length,
        extractedText: result.extractedText,
        structuredData: result.structuredData,
        modelUsed: result.modelUsed,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Scan preview fallback engaged: ${msg}`);
      const fallbackData = this.grokScanner.heuristicExtraction(
        '',
        file.originalname || 'document',
      );
      return {
        filename: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size || file.buffer.length,
        extractedText: `[Document: ${file.originalname}]\\nScanned. Notice: ${msg}`,
        structuredData: fallbackData,
        modelUsed: 'local-fallback',
      };
    }
  }

  @Post('documents/scan-batch')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'grievanceFile', maxCount: 1 },
        { name: 'supportingFile', maxCount: 1 },
      ],
      {
        limits: { fileSize: 10 * 1024 * 1024 },
      },
    ),
  )
  async scanBatch(
    @UploadedFiles()
    files: {
      grievanceFile?: Array<{
        buffer?: Buffer;
        originalname?: string;
        mimetype?: string;
        size?: number;
      }>;
      supportingFile?: Array<{
        buffer?: Buffer;
        originalname?: string;
        mimetype?: string;
        size?: number;
      }>;
    },
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    if (!hasAnyPermission(principal, ['grievances.upload', 'records.upload'])) {
      throw new ForbiddenException(
        'You do not have permission to scan or upload documents.',
      );
    }
    const gFile = files?.grievanceFile?.[0];
    const sFile = files?.supportingFile?.[0];

    if (!gFile && !sFile) {
      throw new BadRequestException(
        'Please select at least one document to scan.',
      );
    }

    const validMimes = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/jpg',
    ];

    const validateFile = (f: { originalname?: string; mimetype?: string }) => {
      const isMimeValid =
        f.mimetype && validMimes.includes(f.mimetype.toLowerCase());
      const isExtValid = /\.(pdf|jpe?g|png)$/i.test(f.originalname || '');
      return isMimeValid || isExtValid;
    };

    if (gFile && !validateFile(gFile)) {
      throw new BadRequestException(
        'Primary grievance document has unsupported format.',
      );
    }
    if (sFile && !validateFile(sFile)) {
      throw new BadRequestException(
        'Supporting document has unsupported format.',
      );
    }

    let gResult: any = null;
    let sResult: any = null;

    if (gFile?.buffer) {
      try {
        gResult = await this.grokScanner.scanDocument({
          buffer: gFile.buffer,
          mimeType: gFile.mimetype || 'application/octet-stream',
          filename: gFile.originalname || 'grievance-document',
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Primary doc scan fallback: ${msg}`);
        const fb = this.grokScanner.heuristicExtraction(
          '',
          gFile.originalname || 'document',
        );
        gResult = {
          extractedText: `[Primary: ${gFile.originalname}]\nScanned. Notice: ${msg}`,
          structuredData: fb,
          modelUsed: 'local-fallback',
        };
      }
    }

    if (sFile?.buffer) {
      try {
        sResult = await this.grokScanner.scanDocument({
          buffer: sFile.buffer,
          mimeType: sFile.mimetype || 'application/octet-stream',
          filename: sFile.originalname || 'supporting-document',
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Supporting doc scan fallback: ${msg}`);
        const fb = this.grokScanner.heuristicExtraction(
          '',
          sFile.originalname || 'document',
        );
        sResult = {
          extractedText: `[Supporting: ${sFile.originalname}]\nScanned. Notice: ${msg}`,
          structuredData: fb,
          modelUsed: 'local-fallback',
        };
      }
    }

    const gd = gResult?.structuredData || {};
    const sd = sResult?.structuredData || {};

    const isInvalidName = (name?: string) =>
      !name ||
      name.trim().length < 3 ||
      /^(handwritten|visitor|doc|petition|form|scan|document)/i.test(
        name.trim(),
      );

    let finalName = '';
    if (!isInvalidName(gd.applicantName) && !isInvalidName(sd.applicantName)) {
      finalName =
        (sd.applicantName?.length || 0) > (gd.applicantName?.length || 0)
          ? sd.applicantName!
          : gd.applicantName!;
    } else if (!isInvalidName(gd.applicantName)) {
      finalName = gd.applicantName!;
    } else if (!isInvalidName(sd.applicantName)) {
      finalName = sd.applicantName!;
    }

    const rawCategories: string[] = [];
    if (gd.category) rawCategories.push(gd.category);
    if (sd.category) rawCategories.push(sd.category);
    if (Array.isArray(gd.categories))
      rawCategories.push(...gd.categories.map(String));
    if (Array.isArray(sd.categories))
      rawCategories.push(...sd.categories.map(String));
    const matchedCategories = matchIssueCategories(rawCategories);

    const combinedData = {
      srNumber: gd.srNumber || sd.srNumber || '',
      applicantName: finalName,
      contactNumber: gd.contactNumber || sd.contactNumber || '',
      address: gd.address || sd.address || '',
      email: gd.email || sd.email || '',
      village: gd.village || sd.village || '',
      mandal: gd.mandal || sd.mandal || '',
      division: gd.division || sd.division || '',
      assemblyConstituency:
        gd.assemblyConstituency || sd.assemblyConstituency || '',
      date: gd.date || sd.date || '',
      referenceName: gd.referenceName || sd.referenceName || '',
      referenceNumber: gd.referenceNumber || sd.referenceNumber || '',
      category:
        gd.category ||
        sd.category ||
        (matchedCategories.length > 0 ? matchedCategories.join(', ') : ''),
      categories: matchedCategories,
      others: gd.others || sd.others || '',
      actionTaken: gd.actionTaken || sd.actionTaken || '',
      actionRequested: gd.actionRequested || sd.actionRequested || '',
      assignedOfficer: gd.assignedOfficer || sd.assignedOfficer || '',
      assignedOfficerPhone:
        gd.assignedOfficerPhone || sd.assignedOfficerPhone || '',
      resolutionStatus: gd.resolutionStatus || sd.resolutionStatus || '',
      deadline: gd.deadline || sd.deadline || '',
      issueSummary: [
        gd.issueSummary,
        sd.issueSummary
          ? `[Supporting Enclosure Notes]: ${sd.issueSummary}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    };

    return {
      structuredData: combinedData,
      grievanceDoc: gFile
        ? {
            filename: gFile.originalname,
            mimeType: gFile.mimetype,
            sizeBytes: gFile.size || gFile.buffer?.length,
            extractedText: gResult?.extractedText || '',
            structuredData: gd,
            modelUsed: gResult?.modelUsed || 'grok-ai',
          }
        : null,
      supportingDoc: sFile
        ? {
            filename: sFile.originalname,
            mimeType: sFile.mimetype,
            sizeBytes: sFile.size || sFile.buffer?.length,
            extractedText: sResult?.extractedText || '',
            structuredData: sd,
            modelUsed: sResult?.modelUsed || 'grok-ai',
          }
        : null,
      modelUsed: gResult?.modelUsed || sResult?.modelUsed || 'grok-ai',
    };
  }
  @Get('search')
  @UseGuards(IamAuthGuard)
  async search(
    @Headers('authorization') authorization?: string,
    @Query('q') q?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.globalSearch(principal, q || '');
  }

  @Get('analytics/overview')
  @UseGuards(IamAuthGuard)
  @RequirePermissions('analytics.view')
  async analyticsOverview(
    @Headers('authorization') authorization?: string,
    @Query('assemblyConstituency') assemblyConstituency?: string,
    @Query('mandal') mandal?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.analyticsOverview(principal, {
      assemblyConstituency,
      mandal,
      dateFrom,
      dateTo,
    });
  }

  @Get('settings')
  @UseGuards(IamAuthGuard)
  @RequirePermissions('settings.view')
  async getSettings(@Headers('authorization') authorization?: string) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.getOperationalSettings(principal);
  }

  @Patch('settings')
  @UseGuards(IamAuthGuard)
  @RequirePermissions('settings.update')
  async updateSettings(
    @Body()
    body: {
      constituencyTitle?: string;
      officeLabel?: string;
      defaultLanguage?: 'en' | 'te';
      autoSyncVisitsToActivities?: boolean;
      emailAlertsEnabled?: boolean;
      birthdayReminderHour?: number;
    },
    @Headers('authorization') authorization?: string,
  ) {
    const principal = await this.workspace.authenticate(bearer(authorization));
    return this.workspace.updateOperationalSettings(principal, body);
  }
}

@Controller('api/progress')
export class ProgressController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get(':token')
  one(@Param('token') token: string) {
    return this.workspace.progressByToken(token);
  }

  @Patch(':token')
  async save(@Param('token') token: string, @Body() body: UpdateProgressDto) {
    const stages = body.stages?.map((stage) => ({
      name: stage.name,
      status: stage.status,
      note: stage.note || '',
    }));
    await this.workspace.saveProgress(token, {
      stages,
      status: body.status,
      remarks: body.remarks,
      department: body.department,
    });
    return this.workspace.progressByToken(token);
  }
}

function sendFile(res: Response, name: string, type: string, bytes: Buffer) {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', String(bytes.length));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${name.replace(/"/g, '')}"`,
  );
  res.end(bytes);
}

function bearer(authorization?: string): string {
  const match = /^Bearer\s+(.+)$/i.exec(authorization || '');
  if (!match) throw new UnauthorizedException('Sign in required');
  return match[1].trim();
}
