import {
  classifyUploadedDocument,
  detectPalnaduLocation,
  extractReportingPeriod,
} from './office-data-classifier';
import type { FlexibleWorksheetPreview } from './office-data.parsers';

describe('OfficeDataClassifier (Intelligent Upload Classification)', () => {
  it('detects Narasaraopet / Palnadu geographical hierarchy while distinguishing unassigned vs entire PC', () => {
    const pedakurapadu = detectPalnaduLocation(
      'Water supply work in Bellamkonda mandal under Pedakurapadu constituency',
    );
    expect(pedakurapadu.state).toBe('Andhra Pradesh');
    expect(pedakurapadu.district).toBe('Palnadu');
    expect(pedakurapadu.parliamentaryConstituency).toBe('Narasaraopet');
    expect(pedakurapadu.assemblyConstituency).toBe('Pedakurapadu');
    expect(pedakurapadu.mandalOrMunicipality).toBe('Bellamkonda');
    expect(pedakurapadu.locationAssignmentStatus).toBe('assigned');

    const pcWide = detectPalnaduLocation(
      'Consolidated sanction order covering Entire Parliamentary Constituency of Narasaraopet',
    );
    expect(pcWide.assemblyConstituency).toBeNull();
    expect(pcWide.locationAssignmentStatus).toBe('parliamentary_wide');

    const pcWideReverse = detectPalnaduLocation(
      'Narasaraopet Parliamentary Constituency annual overview',
    );
    expect(pcWideReverse.assemblyConstituency).toBeNull();
    expect(pcWideReverse.locationAssignmentStatus).toBe('parliamentary_wide');

    const unassigned = detectPalnaduLocation(
      'General draft memo with no geographical mention',
    );
    expect(unassigned.assemblyConstituency).toBeNull();
    expect(unassigned.locationAssignmentStatus).toBe('unassigned');
  });

  it('suggests category, subcategory, reporting period, and location from mixed bulk files without marking verified', () => {
    const result = classifyUploadedDocument({
      filename: 'FY_2025-26_Sarpanch_Directory_Macherla.xlsx',
      extractedText:
        'District Collectorate Palnadu\nSarpanch Name | Gram Panchayat | Office Phone | Mandal\nRamesh | Durgi | 9848011223 | Durgi',
    });

    expect(result.classificationStatus).toBe('category_suggested');
    expect(result.suggestedSection).toBe('representatives_officials');
    expect(result.suggestedReportingPeriod).toBe('2025-26');
    expect(result.suggestedSourceAuthority).toBe(
      'District Collectorate, Palnadu',
    );
    expect(result.suggestedLocation.assemblyConstituency).toBe('Macherla');
    expect(result.isMixedDocument).toBe(false);
  });

  it('identifies mixed multi-worksheet workbooks across distinct categories while keeping one document', () => {
    const worksheets: FlexibleWorksheetPreview[] = [
      {
        name: 'Village Population',
        headerRowIndex: 0,
        headers: ['Village', 'Population', 'Households', 'Male Population'],
        totalRows: 12,
        rows: [
          {
            rowNumber: 2,
            values: {
              Village: 'Perecherla',
              Population: '14200',
              Households: '3400',
              'Male Population': '7100',
            },
          },
        ],
        tables: [],
      },
      {
        name: 'Pending Grievances',
        headerRowIndex: 0,
        headers: ['Complainant', 'Grievance', 'Petition Date', 'Redressal'],
        totalRows: 8,
        rows: [
          {
            rowNumber: 2,
            values: {
              Complainant: 'Srinivas Rao',
              Grievance: 'Drainage repair',
              'Petition Date': '2026-02-10',
              Redressal: 'Pending',
            },
          },
        ],
        tables: [],
      },
      {
        name: 'MPLADS Works',
        headerRowIndex: 0,
        headers: [
          'Official Work ID',
          'MPLADS',
          'Executing Agency',
          'Physical Progress',
        ],
        totalRows: 5,
        rows: [
          {
            rowNumber: 2,
            values: {
              'Official Work ID': 'MP-2026-09',
              MPLADS: 'CC Road',
              'Executing Agency': 'PR Engineering',
              'Physical Progress': '80%',
            },
          },
        ],
        tables: [],
      },
    ];

    const res = classifyUploadedDocument({
      filename: 'Chilakaluripet_Master_Package.xlsx',
      worksheets,
    });

    expect(res.classificationStatus).toBe('review_required');
    expect(res.isMixedDocument).toBe(true);
    expect(res.detectedGroups.length).toBe(3);
    expect(res.detectedGroups[0].suggestedSection).toBe(
      'constituency_location',
    );
    expect(res.detectedGroups[1].suggestedTargetModule).toBe('grievances');
    expect(res.detectedGroups[2].suggestedTargetModule).toBe('projects');
  });

  it('marks unclassifiable or failed-extraction documents as uncategorized without throwing', () => {
    const res = classifyUploadedDocument({
      filename: 'scan_0042.pdf',
      extractedText: '',
    });
    expect(res.classificationStatus).toBe('uncategorized');
    expect(res.suggestedSection).toBeNull();
    expect(res.suggestedLocation.locationAssignmentStatus).toBe('unassigned');
    expect(extractReportingPeriod('Annual report for March 2026')).toBe(
      'March 2026',
    );
  });
});
