import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../iam/iam.decorators';
import { IamAuthGuard, type IamAuthenticatedRequest } from '../iam/iam.guard';
import { type OfficeSectionId } from './office-data.catalog';
import type { CustomTemplateInputField } from './office-data-custom';
import { MAX_OFFICE_UPLOAD_BYTES } from './office-data.parsers';
import {
  OfficeDataService,
  type UploadedFilePayload,
} from './office-data.service';

function parseJsonBody<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

@Controller('api/office-data')
@UseGuards(IamAuthGuard)
export class OfficeDataController {
  constructor(private readonly officeData: OfficeDataService) {}

  @Get('catalog')
  @RequirePermissions('office_data.view')
  catalog(
    @Req() req: IamAuthenticatedRequest,
    @Query('geoMode') geoMode?: 'full' | 'summary',
  ) {
    return this.officeData.getCatalog(req.iamPrincipal!, geoMode);
  }

  @Get('geography/constituencies')
  @RequirePermissions('office_data.view')
  geographyConstituencies(@Req() req: IamAuthenticatedRequest) {
    return this.officeData.getGeographyConstituencies(req.iamPrincipal!);
  }

  @Get('geography/mandals')
  @RequirePermissions('office_data.view')
  geographyMandals(
    @Req() req: IamAuthenticatedRequest,
    @Query('assemblyConstituency') assemblyConstituency: string,
  ) {
    return this.officeData.getGeographyMandals(
      req.iamPrincipal!,
      assemblyConstituency,
    );
  }

  @Get('geography/villages')
  @RequirePermissions('office_data.view')
  geographyVillages(
    @Req() req: IamAuthenticatedRequest,
    @Query('assemblyConstituency') assemblyConstituency: string,
    @Query('mandal') mandal: string,
  ) {
    return this.officeData.getGeographyVillages(
      req.iamPrincipal!,
      assemblyConstituency,
      mandal,
    );
  }

  @Get('summary')
  @RequirePermissions('office_data.view')
  summary(@Req() req: IamAuthenticatedRequest) {
    return this.officeData.getSectionSummary(req.iamPrincipal!);
  }

  @Get('records')
  @RequirePermissions('office_data.view')
  listRecords(
    @Req() req: IamAuthenticatedRequest,
    @Query('section') section: OfficeSectionId,
    @Query('category') category?: string,
    @Query('q') q?: string,
    @Query('state') state?: string,
    @Query('district') district?: string,
    @Query('parliamentaryConstituency') parliamentaryConstituency?: string,
    @Query('assemblyConstituency') assemblyConstituency?: string,
    @Query('mandalOrMunicipality') mandalOrMunicipality?: string,
    @Query('villageOrGp') villageOrGp?: string,
    @Query('wardOrSecretariat') wardOrSecretariat?: string,
    @Query('department') department?: string,
    @Query('scheme') scheme?: string,
    @Query('fundingAuthority') fundingAuthority?: string,
    @Query('financialYear') financialYear?: string,
    @Query('projectStatus') projectStatus?: string,
    @Query('verificationStatus') verificationStatus?: string,
    @Query('uploadBatchId') uploadBatchId?: string,
    @Query('uploadedBy') uploadedBy?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('includeArchived') includeArchived?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: 'asc' | 'desc',
  ) {
    if (!section) {
      throw new BadRequestException('section query parameter is required');
    }
    return this.officeData.listRecords(req.iamPrincipal!, {
      section,
      category,
      q,
      state,
      district,
      parliamentaryConstituency,
      assemblyConstituency,
      mandalOrMunicipality,
      villageOrGp,
      wardOrSecretariat,
      department,
      scheme,
      fundingAuthority,
      financialYear,
      projectStatus,
      verificationStatus,
      uploadBatchId,
      uploadedBy,
      dateFrom,
      dateTo,
      includeArchived: includeArchived === 'true',
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
      sortBy,
      sortDir,
    });
  }

  @Get('records/:section/:id')
  @RequirePermissions('office_data.view')
  getRecord(
    @Req() req: IamAuthenticatedRequest,
    @Param('section') section: OfficeSectionId,
    @Param('id') id: string,
    @Query('category') category?: string,
  ) {
    return this.officeData.getRecordDetails(
      req.iamPrincipal!,
      section,
      id,
      category,
    );
  }

  @Post('records')
  @RequirePermissions('office_data.create')
  createRecord(
    @Req() req: IamAuthenticatedRequest,
    @Body()
    body: {
      section: OfficeSectionId;
      category: string;
      data: Record<string, unknown>;
      submitForVerification?: boolean;
      sourceDocumentId?: string;
      pdfPageNumber?: number;
    },
  ) {
    return this.officeData.createManualRecord(req.iamPrincipal!, body);
  }

  @Patch('records/:section/:id')
  @RequirePermissions('office_data.update')
  updateRecord(
    @Req() req: IamAuthenticatedRequest,
    @Param('section') section: OfficeSectionId,
    @Param('id') id: string,
    @Body()
    body: {
      category?: string;
      data: Record<string, unknown>;
      changeSummary?: string;
      submitForVerification?: boolean;
    },
  ) {
    return this.officeData.updateRecord(req.iamPrincipal!, section, id, body);
  }

  @Post('records/:section/:id/verify')
  @RequireAnyPermission(
    'office_data.verify',
    'office_data.create',
    'office_data.update',
  )
  verifyRecord(
    @Req() req: IamAuthenticatedRequest,
    @Param('section') section: OfficeSectionId,
    @Param('id') id: string,
    @Body()
    body: {
      action: 'verify' | 'reject' | 'submit';
      category?: string;
      notes?: string;
    },
  ) {
    return this.officeData.verifyOrRejectRecord(
      req.iamPrincipal!,
      section,
      id,
      body,
    );
  }

  @Post('records/bulk-verify')
  @RequirePermissions('office_data.verify')
  bulkVerify(
    @Req() req: IamAuthenticatedRequest,
    @Body()
    body: {
      section: OfficeSectionId;
      ids: string[];
      notes?: string;
    },
  ) {
    return this.officeData.bulkVerifyRecords(req.iamPrincipal!, body);
  }

  @Post('records/:section/:id/archive')
  @RequirePermissions('office_data.archive')
  archiveRecord(
    @Req() req: IamAuthenticatedRequest,
    @Param('section') section: OfficeSectionId,
    @Param('id') id: string,
    @Body() body: { archive?: boolean; category?: string; reason?: string },
  ) {
    return this.officeData.archiveRecord(req.iamPrincipal!, section, id, body);
  }

  @Get('conflicts')
  @RequirePermissions('office_data.view')
  listConflicts(
    @Req() req: IamAuthenticatedRequest,
    @Query('status') status = 'open',
  ) {
    return this.officeData.listConflicts(req.iamPrincipal!, status);
  }

  @Post('conflicts/:id/resolve')
  @RequirePermissions('office_data.verify')
  resolveConflict(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body()
    body: {
      choice: 'keep_existing' | 'accept_incoming' | 'manual';
      mergedValues?: Record<string, unknown>;
      reason: string;
    },
  ) {
    return this.officeData.resolveConflict(req.iamPrincipal!, id, body);
  }

  @Get('templates/:section/:category')
  @RequirePermissions('office_data.view')
  async downloadTemplate(
    @Param('section') section: OfficeSectionId,
    @Param('category') category: string,
    @Res() res: Response,
  ) {
    const out = await this.officeData.downloadTemplate(section, category);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.filename}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.buffer);
  }

  @Post('uploads/spreadsheet/stage')
  @RequirePermissions('office_data.upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_OFFICE_UPLOAD_BYTES } }),
  )
  stageSpreadsheet(
    @Req() req: IamAuthenticatedRequest,
    @UploadedFile() file: UploadedFilePayload | undefined,
    @Body()
    body: {
      section: OfficeSectionId;
      category: string;
      worksheetName?: string;
      headerRowIndex?: string | number;
      defaultLocation?: string | Record<string, unknown>;
    },
  ) {
    return this.officeData.stageSpreadsheetUpload(req.iamPrincipal!, file, {
      section: body.section,
      category: body.category,
      worksheetName: body.worksheetName,
      headerRowIndex:
        body.headerRowIndex !== undefined && body.headerRowIndex !== ''
          ? Number(body.headerRowIndex)
          : undefined,
      defaultLocation: parseJsonBody<Record<string, unknown>>(
        body.defaultLocation,
        {},
      ),
    });
  }

  @Post('uploads/spreadsheet/:batchId/preview')
  @RequirePermissions('office_data.upload')
  previewBatch(
    @Req() req: IamAuthenticatedRequest,
    @Param('batchId') batchId: string,
    @Body()
    body: {
      worksheetName?: string;
      headerRowIndex?: number;
      columnMapping?: Record<string, string>;
      defaultLocation?: Record<string, unknown>;
      rowOverrides?: Record<number, Record<string, unknown>>;
      excludedRowIndices?: number[];
    },
  ) {
    return this.officeData.recalculateBatchPreview(
      req.iamPrincipal!,
      batchId,
      body,
    );
  }

  @Post('uploads/spreadsheet/:batchId/commit')
  @RequirePermissions('office_data.upload')
  commitBatch(
    @Req() req: IamAuthenticatedRequest,
    @Param('batchId') batchId: string,
    @Body()
    body: {
      saveMode?: 'valid_only' | 'include_conflicts';
      excludedRowIndices?: number[];
    },
  ) {
    return this.officeData.commitUploadBatch(req.iamPrincipal!, batchId, body);
  }

  @Post('uploads/spreadsheet/:batchId/cancel')
  @RequirePermissions('office_data.upload')
  cancelBatch(
    @Req() req: IamAuthenticatedRequest,
    @Param('batchId') batchId: string,
  ) {
    return this.officeData.cancelUploadBatch(req.iamPrincipal!, batchId);
  }

  @Post('uploads/spreadsheet/:batchId/retry')
  @RequirePermissions('office_data.upload')
  retryBatch(
    @Req() req: IamAuthenticatedRequest,
    @Param('batchId') batchId: string,
  ) {
    return this.officeData.retryUploadBatch(req.iamPrincipal!, batchId);
  }

  @Get('uploads/history')
  @RequirePermissions('office_data.view')
  uploadHistory(
    @Req() req: IamAuthenticatedRequest,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('section') section?: string,
  ) {
    return this.officeData.listUploadHistory(req.iamPrincipal!, {
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
      section,
    });
  }

  @Get('uploads/history/:batchId')
  @RequirePermissions('office_data.view')
  batchDetails(
    @Req() req: IamAuthenticatedRequest,
    @Param('batchId') batchId: string,
  ) {
    return this.officeData.getBatchDetails(req.iamPrincipal!, batchId);
  }

  @Get('uploads/history/:batchId/failed-rows')
  @RequirePermissions('office_data.export')
  async exportFailedRows(
    @Req() req: IamAuthenticatedRequest,
    @Param('batchId') batchId: string,
    @Query('format') format: 'xlsx' | 'csv' = 'xlsx',
    @Res() res: Response,
  ) {
    const out = await this.officeData.exportBatchFailedRows(
      req.iamPrincipal!,
      batchId,
      format === 'csv' ? 'csv' : 'xlsx',
    );
    res.setHeader('Content-Type', out.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.filename}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.buffer);
  }

  @Post('documents/upload')
  @RequirePermissions('office_data.upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_OFFICE_UPLOAD_BYTES } }),
  )
  uploadDocument(
    @Req() req: IamAuthenticatedRequest,
    @UploadedFile() file: UploadedFilePayload | undefined,
    @Body()
    body: {
      documentCategory: string;
      title?: string;
      referenceNumber?: string;
      issuingAuthority?: string;
      issuingDepartment?: string;
      documentDate?: string;
      sender?: string;
      officialRecipient?: string;
      subject?: string;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      geographicalScope?: string;
      relatedReference?: string;
      documentSummary?: string;
      sourceUrl?: string;
      confidentiality?: string;
      targetSection?: OfficeSectionId;
      targetCategory?: string;
    },
  ) {
    return this.officeData.uploadSourceDocument(req.iamPrincipal!, file, body);
  }

  @Post('documents/:documentId/extract-commit')
  @RequirePermissions('office_data.create')
  commitDocumentCandidates(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Body()
    body: {
      candidates: Array<{
        section: OfficeSectionId;
        category: string;
        pageNumber?: number;
        confidence?: number;
        fields: Record<string, unknown>;
      }>;
    },
  ) {
    return this.officeData.commitDocumentCandidates(
      req.iamPrincipal!,
      documentId,
      body,
    );
  }

  @Post('documents/:documentId/link')
  @RequirePermissions('office_data.update')
  linkDocument(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Body()
    body: {
      section: OfficeSectionId;
      recordId: string;
      pdfPageNumber?: number;
      sourceAuthority?: string;
    },
  ) {
    return this.officeData.linkDocumentToRecord(
      req.iamPrincipal!,
      documentId,
      body,
    );
  }

  @Get('documents/:documentId/download')
  @RequirePermissions('office_data.view')
  async downloadDocument(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Res() res: Response,
  ) {
    const out = await this.officeData.downloadSourceDocument(
      req.iamPrincipal!,
      documentId,
    );
    res.setHeader('Content-Type', out.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.filename}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.data);
  }

  @Post('documents/flexible-upload')
  @RequirePermissions('office_data.upload')
  @UseInterceptors(
    FilesInterceptor('files', 15, {
      limits: { fileSize: MAX_OFFICE_UPLOAD_BYTES },
    }),
  )
  flexibleUploadDocuments(
    @Req() req: IamAuthenticatedRequest,
    @UploadedFiles() files: UploadedFilePayload[] | undefined,
    @Body()
    body: {
      section?: OfficeSectionId;
      category?: string;
      title?: string;
      titles?: string[] | string;
      department?: string;
      sourceAuthority?: string;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      geographicalScope?: string;
      reportingPeriodStart?: string;
      reportingPeriodEnd?: string;
      description?: string;
      confidentiality?: string;
      autoClassify?: boolean | string;
      strictGeo?: boolean | string;
      waitForProcessing?: boolean | string;
    },
  ) {
    return this.officeData.flexibleUploadDocuments(
      req.iamPrincipal!,
      files || [],
      body,
    );
  }

  @Get('jobs/status')
  @RequireAnyPermission('iam.overview.view', 'admin.fetch.view')
  getProcessingJobsStatus(@Req() req: IamAuthenticatedRequest) {
    return this.officeData.getProcessingQueueStatus(req.iamPrincipal!);
  }

  @Post('jobs/drain')
  @RequireAnyPermission('iam.overview.view', 'admin.fetch.view')
  triggerProcessingDrain() {
    return this.officeData.drainProcessingJobs(4);
  }

  @Get('overview')
  @RequireAnyPermission('iam.overview.view', 'admin.fetch.view')
  getUploadsOverview(@Req() req: IamAuthenticatedRequest) {
    return this.officeData.getUploadsOverview(req.iamPrincipal!);
  }

  @Get('documents')
  @RequirePermissions('office_data.view')
  listFlexibleDocuments(
    @Req() req: IamAuthenticatedRequest,
    @Query('section') section?: string,
    @Query('category') category?: string,
    @Query('fileType') fileType?: string,
    @Query('processingStatus') processingStatus?: string,
    @Query('classificationStatus') classificationStatus?: string,
    @Query('q') q?: string,
    @Query('state') state?: string,
    @Query('district') district?: string,
    @Query('parliamentaryConstituency') parliamentaryConstituency?: string,
    @Query('assemblyConstituency') assemblyConstituency?: string,
    @Query('mandalOrMunicipality') mandalOrMunicipality?: string,
    @Query('villageOrGp') villageOrGp?: string,
    @Query('wardOrSecretariat') wardOrSecretariat?: string,
    @Query('department') department?: string,
    @Query('uploadedBy') uploadedBy?: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('includeDeleted') includeDeleted?: string,
    @Query('onlyDeleted') onlyDeleted?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.officeData.listFlexibleDocuments(req.iamPrincipal!, {
      section,
      category,
      fileType,
      processingStatus,
      classificationStatus,
      q,
      state,
      district,
      parliamentaryConstituency,
      assemblyConstituency,
      mandalOrMunicipality,
      villageOrGp,
      wardOrSecretariat,
      department,
      uploadedBy,
      workspaceId,
      dateFrom,
      dateTo,
      includeDeleted: includeDeleted === 'true',
      onlyDeleted: onlyDeleted === 'true',
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
    });
  }

  @Get('documents/:documentId/preview')
  @RequirePermissions('office_data.view')
  getDocumentPreview(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
  ) {
    return this.officeData.getFlexibleDocumentPreview(
      req.iamPrincipal!,
      documentId,
    );
  }

  @Get('documents/:documentId/inline')
  @RequirePermissions('office_data.view')
  async inlinePreviewDocument(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Res() res: Response,
  ) {
    const out = await this.officeData.downloadSourceDocument(
      req.iamPrincipal!,
      documentId,
    );
    res.setHeader('Content-Type', out.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${out.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.data);
  }

  @Patch('documents/:documentId')
  @RequirePermissions('office_data.update')
  updateDocument(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Body()
    body: {
      title?: string;
      targetSection?: OfficeSectionId;
      targetCategory?: string;
      issuingDepartment?: string | null;
      issuingAuthority?: string | null;
      state?: string | null;
      district?: string | null;
      parliamentaryConstituency?: string | null;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
      wardOrSecretariat?: string | null;
      geographicalScope?: string | null;
      reportingPeriodStart?: string | null;
      reportingPeriodEnd?: string | null;
      documentSummary?: string | null;
      confidentiality?: string;
      extractedText?: string | null;
      processingStatus?: string;
      changeSummary?: string;
      strictGeo?: boolean | string;
    },
  ) {
    return this.officeData.updateFlexibleDocument(
      req.iamPrincipal!,
      documentId,
      body,
    );
  }

  @Post('documents/:documentId/replace')
  @RequirePermissions('office_data.upload', 'office_data.update')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_OFFICE_UPLOAD_BYTES } }),
  )
  replaceDocumentFile(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @UploadedFile() file: UploadedFilePayload | undefined,
    @Body() body: { notes?: string },
  ) {
    return this.officeData.replaceFlexibleDocumentFile(
      req.iamPrincipal!,
      documentId,
      file,
      body?.notes,
    );
  }

  @Post('documents/:documentId/delete')
  @RequireAnyPermission('office_data.documents.delete', 'office_data.archive')
  softDeleteDocument(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Body() body: { reason?: string },
  ) {
    return this.officeData.softDeleteFlexibleDocument(
      req.iamPrincipal!,
      documentId,
      body?.reason,
    );
  }

  @Post('documents/:documentId/restore')
  @RequireAnyPermission('office_data.documents.restore', 'office_data.archive')
  restoreDocument(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Body() body: { reason?: string },
  ) {
    return this.officeData.restoreFlexibleDocument(
      req.iamPrincipal!,
      documentId,
      body?.reason,
    );
  }

  @Get('documents/:documentId/versions/:versionNumber/download')
  @RequirePermissions('office_data.view')
  async downloadDocumentVersion(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Param('versionNumber') versionNumber: string,
    @Res() res: Response,
  ) {
    const ver = Number(versionNumber);
    if (!Number.isFinite(ver) || ver < 1) {
      throw new BadRequestException('Invalid version number.');
    }
    const out = await this.officeData.downloadDocumentFileVersion(
      req.iamPrincipal!,
      documentId,
      ver,
    );
    res.setHeader('Content-Type', out.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.filename}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(out.data);
  }

  @Get('export')
  @RequirePermissions('office_data.export')
  async exportRecords(
    @Req() req: IamAuthenticatedRequest,
    @Query('section') section: OfficeSectionId,
    @Query('format') format: 'xlsx' | 'csv' | 'pdf' = 'xlsx',
    @Query('category') category?: string,
    @Query('q') q?: string,
    @Query('assemblyConstituency') assemblyConstituency?: string,
    @Query('mandalOrMunicipality') mandalOrMunicipality?: string,
    @Query('villageOrGp') villageOrGp?: string,
    @Query('department') department?: string,
    @Query('scheme') scheme?: string,
    @Query('financialYear') financialYear?: string,
    @Query('projectStatus') projectStatus?: string,
    @Query('verificationStatus') verificationStatus?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('includeArchived') includeArchived?: string,
    @Query('columns') columns?: string,
    @Query('selectedIds') selectedIds?: string,
    @Res() res?: Response,
  ) {
    const out = await this.officeData.exportRecords(req.iamPrincipal!, {
      section,
      category,
      q,
      assemblyConstituency,
      mandalOrMunicipality,
      villageOrGp,
      department,
      scheme,
      financialYear,
      projectStatus,
      verificationStatus,
      dateFrom,
      dateTo,
      includeArchived: includeArchived === 'true',
      format: format === 'csv' ? 'csv' : format === 'pdf' ? 'pdf' : 'xlsx',
      columns: columns ? columns.split(',').filter(Boolean) : undefined,
      selectedIds: selectedIds
        ? selectedIds.split(',').filter(Boolean)
        : undefined,
    });
    res!.setHeader('Content-Type', out.mimeType);
    res!.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.filename}"`,
    );
    res!.setHeader('X-Content-Type-Options', 'nosniff');
    res!.send(out.buffer);
  }

  /**
   * Future integration endpoint: retrieves ONLY verified, non-archived records
   * with source traceability, scoped by workspace and geographical permissions.
   */
  @Get('verified-knowledge')
  @RequirePermissions('office_data.view')
  verifiedKnowledge(
    @Req() req: IamAuthenticatedRequest,
    @Query('section') section: OfficeSectionId,
    @Query('category') category?: string,
    @Query('parliamentaryConstituency') parliamentaryConstituency?: string,
    @Query('assemblyConstituency') assemblyConstituency?: string,
    @Query('mandalOrMunicipality') mandalOrMunicipality?: string,
    @Query('villageOrGp') villageOrGp?: string,
    @Query('department') department?: string,
    @Query('scheme') scheme?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    if (!section) {
      throw new BadRequestException('section query parameter is required');
    }
    return this.officeData.queryVerifiedKnowledge(req.iamPrincipal!, {
      section,
      category,
      parliamentaryConstituency,
      assemblyConstituency,
      mandalOrMunicipality,
      villageOrGp,
      department,
      scheme,
      dateFrom,
      dateTo,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Get('consolidated-overview')
  @RequirePermissions('office_data.view')
  consolidatedOverview(@Req() req: IamAuthenticatedRequest) {
    return this.officeData.getConsolidatedOverview(req.iamPrincipal!);
  }

  @Get('custom-templates')
  @RequirePermissions('office_data.view')
  listCustomTemplates(
    @Req() req: IamAuthenticatedRequest,
    @Query('section') section?: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.officeData.listCustomTemplates(req.iamPrincipal!, {
      section,
      includeArchived: includeArchived === 'true',
    });
  }

  @Get('custom-templates/:id')
  @RequirePermissions('office_data.view')
  getCustomTemplate(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.officeData.getCustomTemplate(req.iamPrincipal!, id);
  }

  @Post('custom-templates')
  @RequirePermissions('office_data.create')
  createCustomTemplate(
    @Req() req: IamAuthenticatedRequest,
    @Body()
    body: {
      name: string;
      description?: string;
      section: string;
      targetModule?: string | null;
      category?: string | null;
      fields: CustomTemplateInputField[];
    },
  ) {
    return this.officeData.createCustomTemplate(req.iamPrincipal!, body);
  }

  @Patch('custom-templates/:id')
  @RequirePermissions('office_data.update')
  updateCustomTemplate(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      section?: string;
      targetModule?: string | null;
      category?: string | null;
      fields?: CustomTemplateInputField[];
      changeSummary?: string;
    },
  ) {
    return this.officeData.updateCustomTemplate(req.iamPrincipal!, id, body);
  }

  @Post('custom-templates/:id/duplicate')
  @RequirePermissions('office_data.create')
  duplicateCustomTemplate(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.officeData.duplicateCustomTemplate(req.iamPrincipal!, id);
  }

  @Post('custom-templates/:id/archive')
  @RequirePermissions('office_data.archive')
  archiveCustomTemplate(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { archive?: boolean },
  ) {
    return this.officeData.archiveCustomTemplate(
      req.iamPrincipal!,
      id,
      body?.archive !== false,
    );
  }

  @Get('custom-templates/:id/xlsx')
  @RequirePermissions('office_data.view')
  async downloadCustomTemplateXlsx(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Query('version') version?: string,
    @Res() res?: Response,
  ) {
    const out = await this.officeData.downloadCustomTemplateXlsx(
      req.iamPrincipal!,
      id,
      version ? Number(version) : undefined,
    );
    res!.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res!.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.filename}"`,
    );
    res!.setHeader('X-Content-Type-Options', 'nosniff');
    res!.send(out.buffer);
  }

  @Get('custom-records')
  @RequirePermissions('office_data.view')
  listCustomRecords(
    @Req() req: IamAuthenticatedRequest,
    @Query('templateId') templateId?: string,
    @Query('section') section?: string,
    @Query('q') q?: string,
    @Query('assemblyConstituency') assemblyConstituency?: string,
    @Query('mandalOrMunicipality') mandalOrMunicipality?: string,
    @Query('villageOrGp') villageOrGp?: string,
    @Query('includeArchived') includeArchived?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.officeData.listCustomRecords(req.iamPrincipal!, {
      templateId,
      section,
      q,
      assemblyConstituency,
      mandalOrMunicipality,
      villageOrGp,
      includeArchived: includeArchived === 'true',
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
    });
  }

  @Post('custom-records')
  @RequirePermissions('office_data.create')
  createCustomRecord(
    @Req() req: IamAuthenticatedRequest,
    @Body()
    body: {
      templateId: string;
      values: Record<string, unknown>;
      state?: string;
      district?: string;
      parliamentaryConstituency?: string;
      assemblyConstituency?: string;
      mandalOrMunicipality?: string;
      villageOrGp?: string;
      wardOrSecretariat?: string;
      geographicalScope?: string;
      sourceDocumentId?: string;
      isConfidential?: boolean;
      strictGeo?: boolean;
    },
  ) {
    return this.officeData.createCustomRecord(req.iamPrincipal!, body);
  }

  @Patch('custom-records/:id')
  @RequirePermissions('office_data.update')
  updateCustomRecord(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body()
    body: {
      values: Record<string, unknown>;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
    },
  ) {
    return this.officeData.updateCustomRecord(req.iamPrincipal!, id, body);
  }

  @Post('custom-records/:id/archive')
  @RequirePermissions('office_data.archive')
  archiveCustomRecord(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { archive?: boolean },
  ) {
    return this.officeData.archiveCustomRecord(
      req.iamPrincipal!,
      id,
      body?.archive !== false,
    );
  }

  @Post('documents/:documentId/review')
  @RequireAnyPermission('iam.overview.view', 'admin.fetch.view')
  reviewDocument(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Body()
    body: {
      action?: 'confirm' | 'reclassify' | 'leave_uncategorized' | 'archive';
      targetSection?: OfficeSectionId;
      targetCategory?: string;
      title?: string;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
      locationAssignmentStatus?:
        'unassigned' | 'parliamentary_wide' | 'assigned';
      issuingDepartment?: string | null;
      issuingAuthority?: string | null;
      notes?: string;
      linkGroups?: Array<{
        section: OfficeSectionId;
        category?: string;
        targetModule?: string | null;
        worksheetName?: string;
      }>;
    },
  ) {
    return this.officeData.reviewDocument(req.iamPrincipal!, documentId, body);
  }

  @Post('documents/bulk-review')
  @RequireAnyPermission('iam.overview.view', 'admin.fetch.view')
  bulkReviewDocuments(
    @Req() req: IamAuthenticatedRequest,
    @Body()
    body: {
      documentIds: string[];
      action:
        'assign_category' | 'assign_location' | 'confirm_suggested' | 'archive';
      targetSection?: OfficeSectionId;
      targetCategory?: string;
      assemblyConstituency?: string | null;
      mandalOrMunicipality?: string | null;
      villageOrGp?: string | null;
      locationAssignmentStatus?:
        'unassigned' | 'parliamentary_wide' | 'assigned';
      notes?: string;
    },
  ) {
    return this.officeData.bulkReviewDocuments(req.iamPrincipal!, body);
  }

  @Post('documents/:documentId/link')
  @RequireAnyPermission('office_data.update', 'office_data.upload')
  createDocumentLink(
    @Req() req: IamAuthenticatedRequest,
    @Param('documentId') documentId: string,
    @Body()
    body: {
      section: OfficeSectionId;
      category?: string;
      targetModule?: string | null;
      recordId?: string | null;
      worksheetName?: string | null;
      notes?: string | null;
    },
  ) {
    return this.officeData.createDocumentLink(
      req.iamPrincipal!,
      documentId,
      body,
    );
  }

  @Post('module-imports')
  @RequireAnyPermission('office_data.upload', 'office_data.create')
  importToModule(
    @Req() req: IamAuthenticatedRequest,
    @Body()
    body: {
      targetModule:
        | 'grievances'
        | 'projects'
        | 'events'
        | 'followups'
        | 'schedules'
        | 'visits'
        | 'birthdays';
      rows: Array<Record<string, unknown>>;
      sourceDocumentId?: string;
      customMetadata?: Record<string, unknown>;
    },
  ) {
    return this.officeData.importToExistingModule(req.iamPrincipal!, body);
  }
}
