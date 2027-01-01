import {
  detectExternalParliamentaryConstituency,
  getDefaultLocationHierarchy,
  normalizePlaceKey,
  samePlaceName,
  WORKSPACE_FIXED_GEOGRAPHY,
  type WorkspaceLocationHierarchy,
} from '../iam/iam-locations';
import {
  OFFICE_DATA_SECTIONS,
  type OfficeSectionId,
} from './office-data.catalog';
import type { FlexibleWorksheetPreview } from './office-data.parsers';
import type { ExtractedCandidateRecord } from './office-data.extractor';

export type ClassificationStatus =
  'uncategorized' | 'category_suggested' | 'review_required' | 'categorized';

export type LocationAssignmentStatus =
  'unassigned' | 'parliamentary_wide' | 'assigned';

export type SuggestedTargetModule =
  'grievances' | 'projects' | 'events' | 'schedules' | 'birthdays' | null;

export interface SuggestedLocation {
  state: string;
  district: string;
  parliamentaryConstituency: string;
  assemblyConstituency: string | null;
  mandalOrMunicipality: string | null;
  villageOrGp: string | null;
  locationAssignmentStatus: LocationAssignmentStatus;
  matchedFrom: string | null;
}

export interface DetectedDocumentGroup {
  groupId: string;
  sourceType: 'worksheet' | 'document_section' | 'candidate_group';
  worksheetName?: string;
  pageNumber?: number;
  title: string;
  rowCount: number;
  sampleHeaders: string[];
  suggestedSection: OfficeSectionId;
  suggestedCategory: string;
  suggestedCategoryLabel: string;
  suggestedSubcategory: string;
  suggestedTargetModule: SuggestedTargetModule;
  suggestedLocation: SuggestedLocation;
  confidence: number;
  reason: string;
}

export interface DocumentClassificationResult {
  classificationStatus: ClassificationStatus;
  suggestedSection: OfficeSectionId | null;
  suggestedCategory: string | null;
  suggestedSubcategory: string | null;
  suggestedTargetModule: SuggestedTargetModule;
  suggestedLocation: SuggestedLocation;
  suggestedReportingPeriod: string | null;
  suggestedSourceAuthority: string | null;
  confidence: number;
  reason: string;
  detectedGroups: DetectedDocumentGroup[];
  isMixedDocument: boolean;
}

interface RulePattern {
  section: OfficeSectionId;
  category: string;
  subcategory: string;
  targetModule: SuggestedTargetModule;
  keywords: string[];
  weight: number;
}

const CLASSIFICATION_RULES: RulePattern[] = [
  // Business modules (for Existing Module Imports & direct module routing)
  {
    section: 'mp_activities',
    category: 'public_representation',
    subcategory: 'Grievance / Petition',
    targetModule: 'grievances',
    keywords: [
      'grievance',
      'petition',
      'complaint',
      'visitor slip',
      'representation',
      'applicant',
      'complainant',
      'sr number',
      'petitioner',
      'redressal',
    ],
    weight: 10,
  },
  {
    section: 'development_projects',
    category: 'mplads_work',
    subcategory: 'MPLADS / Development Work',
    targetModule: 'projects',
    keywords: [
      'mplads',
      'work id',
      'official work id',
      'executing agency',
      'physical progress',
      'road work',
      'drainage work',
      'culvert',
      'infrastructure project',
      'ongoing work',
      'completed work',
      'dpr',
      'contractor',
    ],
    weight: 10,
  },
  {
    section: 'welfare_financial',
    category: 'relief_fund_record',
    subcategory: 'CMRF / PMRF / Individual Assistance',
    targetModule: 'events',
    keywords: [
      'cmrf',
      'pmrf',
      'chief minister relief',
      'prime minister relief',
      'beneficiary list',
      'hospital bill',
      'fee concession',
      'recommendation letter',
      'assistance',
      'cheque distribution',
      'aadhaar',
      'ration card',
    ],
    weight: 9,
  },
  {
    section: 'mp_activities',
    category: 'historical_schedule',
    subcategory: 'Schedule / Tour Programme',
    targetModule: 'schedules',
    keywords: [
      'tour programme',
      'schedule',
      'appointment',
      'itinerary',
      'tentative tour',
      'departure',
      'arrival',
      'programme venue',
    ],
    weight: 9,
  },
  {
    section: 'representatives_officials',
    category: 'official_directory',
    subcategory: 'Birthday Contacts',
    targetModule: 'birthdays',
    keywords: [
      'birthday',
      'date of birth',
      'dob',
      'birth date',
      'anniversary',
      'wishes',
    ],
    weight: 12,
  },
  // Constituency & Location
  {
    section: 'constituency_location',
    category: 'population_statistics',
    subcategory: 'Population & Census',
    targetModule: null,
    keywords: [
      'population',
      'census',
      'households',
      'male population',
      'female population',
      'literacy',
      'sc/st',
      'demographics',
    ],
    weight: 9,
  },
  {
    section: 'constituency_location',
    category: 'voter_statistics',
    subcategory: 'Voter / Elector Statistics',
    targetModule: null,
    keywords: [
      'voter',
      'elector',
      'polling station',
      'booth',
      'epic',
      'electoral roll',
      'male voters',
      'female voters',
      'margin votes',
    ],
    weight: 9,
  },
  {
    section: 'constituency_location',
    category: 'public_facility',
    subcategory: 'Public Facilities & Infrastructure',
    targetModule: null,
    keywords: [
      'school',
      'college',
      'hospital',
      'phc',
      'anganwadi',
      'water tank',
      'overhead tank',
      'sachivalayam',
      'secretariat building',
      'primary health',
      'public facility',
    ],
    weight: 8,
  },
  {
    section: 'constituency_location',
    category: 'village',
    subcategory: 'Administrative Master Hierarchy',
    targetModule: null,
    keywords: [
      'gram panchayat',
      'panchayat',
      'mandal master',
      'village master',
      'ward list',
      'revenue village',
      'habitation',
      'assembly constituency list',
    ],
    weight: 7,
  },
  // Representatives & Officials
  {
    section: 'representatives_officials',
    category: 'sarpanch',
    subcategory: 'Sarpanches & Local Representatives',
    targetModule: null,
    keywords: [
      'sarpanch',
      'deputy sarpanch',
      'mptc',
      'zptc',
      'councillor',
      'corporator',
      'municipal chairperson',
      'mla',
      'mlc',
    ],
    weight: 10,
  },
  {
    section: 'representatives_officials',
    category: 'department_officer',
    subcategory: 'Government Officials Directory',
    targetModule: null,
    keywords: [
      'collector',
      'joint collector',
      'rdo',
      'tahsildar',
      'mro',
      'mpdo',
      'e.o.',
      'panchayat secretary',
      'official designation',
      'office phone',
      'contact directory',
      'officers list',
      'nodal officer',
    ],
    weight: 9,
  },
  // Welfare & Financial Data
  {
    section: 'welfare_financial',
    category: 'central_welfare_scheme',
    subcategory: 'Scheme Beneficiary Statistics',
    targetModule: null,
    keywords: [
      'pmay',
      'pm kisan',
      'pmjdy',
      'pension',
      'ntr bharosa',
      'thalliki vandanam',
      'annadata sukhibhava',
      'welfare scheme',
      'beneficiaries count',
      'aggregate beneficiary',
    ],
    weight: 9,
  },
  {
    section: 'welfare_financial',
    category: 'financial_year_summary',
    subcategory: 'Financial Allocations & Expenditure',
    targetModule: null,
    keywords: [
      'sanctioned amount',
      'released amount',
      'disbursed amount',
      'expenditure',
      'utilization certificate',
      'uc no',
      'financial year',
      'budget allocation',
      'grant released',
      'crores',
      'lakhs',
    ],
    weight: 8,
  },
  // MP Office Activities
  {
    section: 'mp_activities',
    category: 'previous_mp_visit',
    subcategory: 'MP Visits & Programmes',
    targetModule: null,
    keywords: [
      'mp visit',
      'visit report',
      'completed programme',
      'inauguration',
      'foundation stone',
      'field visit',
    ],
    weight: 9,
  },
  {
    section: 'mp_activities',
    category: 'meeting_minutes',
    subcategory: 'Meetings, Minutes & Inspections',
    targetModule: null,
    keywords: [
      'minutes of meeting',
      'disha',
      'review meeting',
      'inspection observation',
      'action item',
      'follow-up',
      'commitment',
      'agenda',
    ],
    weight: 9,
  },
  // Official Documents
  {
    section: 'official_documents',
    category: 'government_order',
    subcategory: 'Government Order / Circular',
    targetModule: null,
    keywords: [
      'g.o.ms',
      'g.o.rt',
      'government order',
      'circular',
      'gazette',
      'proc.no',
      'proceedings',
      'memo no',
    ],
    weight: 10,
  },
  {
    section: 'official_documents',
    category: 'official_correspondence',
    subcategory: 'Official Letter / Ministry Reply',
    targetModule: null,
    keywords: [
      'd.o. letter',
      'letter to minister',
      'letter to collector',
      'lok sabha',
      'unstarred question',
      'starred question',
      'ministry reply',
      'sanction letter',
      'official correspondence',
    ],
    weight: 8,
  },
];

function getCategoryLabel(
  sectionId: OfficeSectionId,
  categoryId: string,
): string {
  const sec = OFFICE_DATA_SECTIONS.find((s) => s.id === sectionId);
  const cat = sec?.categories.find((c) => c.id === categoryId);
  return cat?.label || categoryId.replace(/_/g, ' ');
}

export interface GeoDiscrepancyInfo {
  hasDiscrepancy: boolean;
  reason: string;
  selectedLocation: string;
  detectedExternalPc?: string | null;
  detectedAssemblyConstituency?: string | null;
  detectedMandal?: string | null;
}

export function evaluateGeoDiscrepancy(params: {
  text: string;
  selectedAssemblyConstituency: string | null;
  selectedMandal: string | null;
  detectedLocation: SuggestedLocation;
}): GeoDiscrepancyInfo | null {
  const externalPc = detectExternalParliamentaryConstituency(params.text);
  const selectedLabel =
    [params.selectedAssemblyConstituency, params.selectedMandal]
      .filter(Boolean)
      .join(' / ') || 'Entire Parliamentary Constituency';

  if (externalPc) {
    return {
      hasDiscrepancy: true,
      reason: `Document mentions external constituency/district "${externalPc}" outside Narasaraopet Parliamentary Constituency.`,
      selectedLocation: selectedLabel,
      detectedExternalPc: externalPc,
      detectedAssemblyConstituency:
        params.detectedLocation.assemblyConstituency,
      detectedMandal: params.detectedLocation.mandalOrMunicipality,
    };
  }

  const detectedAc = params.detectedLocation.assemblyConstituency;
  if (
    detectedAc &&
    params.selectedAssemblyConstituency &&
    !samePlaceName(detectedAc, params.selectedAssemblyConstituency)
  ) {
    return {
      hasDiscrepancy: true,
      reason: `Selected "${params.selectedAssemblyConstituency}", but document content references "${detectedAc}". Flagged for Admin review.`,
      selectedLocation: selectedLabel,
      detectedAssemblyConstituency: detectedAc,
      detectedMandal: params.detectedLocation.mandalOrMunicipality,
    };
  }

  return null;
}

export function extractReportingPeriod(text: string): string | null {
  const fyMatch = text.match(/(?:FY\s*)?(20\d{2}\s*[-/]\s*(?:20)?\d{2})/i);
  if (fyMatch) return fyMatch[1].replace(/\s+/g, '');
  const monthYear = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+20\d{2}\b/i,
  );
  if (monthYear) return monthYear[0];
  return null;
}

export function extractSourceAuthorityHint(text: string): string | null {
  const patterns: Array<[RegExp, string]> = [
    [/\bDistrict Collector(?:ate)?\b/i, 'District Collectorate, Palnadu'],
    [/\bDRDA\b/i, 'DRDA Palnadu'],
    [/\bRDO\b/i, 'Revenue Divisional Office'],
    [/\bMPDO\b/i, 'Mandal Parishad Development Office'],
    [/\bTahsildar\b|\bMRO\b/i, 'Tahsildar / MRO Office'],
    [/\bPanchayat Raj\b/i, 'Panchayat Raj & Rural Development Dept'],
    [/\bMinistry of [A-Za-z &]+\b/i, 'Government of India Ministry'],
    [/\bGovernment of Andhra Pradesh\b/i, 'Government of Andhra Pradesh'],
    [/\bChief Planning Officer\b|\bCPO\b/i, 'Chief Planning Officer, Palnadu'],
  ];
  for (const [rx, label] of patterns) {
    if (rx.test(text)) return label;
  }
  return null;
}

export function detectPalnaduLocation(
  text: string,
  hierarchy: WorkspaceLocationHierarchy = getDefaultLocationHierarchy(),
): SuggestedLocation {
  const norm = normalizePlaceKey(text);
  const base: SuggestedLocation = {
    state: WORKSPACE_FIXED_GEOGRAPHY.state,
    district: WORKSPACE_FIXED_GEOGRAPHY.district,
    parliamentaryConstituency:
      WORKSPACE_FIXED_GEOGRAPHY.parliamentaryConstituency,
    assemblyConstituency: null,
    mandalOrMunicipality: null,
    villageOrGp: null,
    locationAssignmentStatus: 'unassigned',
    matchedFrom: null,
  };
  if (!norm) return base;

  const isExplicitPcWide =
    /\b(?:entire|whole|all)\s+(?:narasaraopet\s+)?parliamentary\b/i.test(
      text,
    ) || /\bnarasaraopet\s+(?:pc|parliamentary\s+constituency)\b/i.test(text);
  const normForAcSearch = normalizePlaceKey(
    text
      .replace(
        /\b(?:entire\s+)?parliamentary\s+constituency\s+(?:of\s+)?narasaraopet\b/gi,
        ' ',
      )
      .replace(/\bnarasaraopet\s+(?:pc|parliamentary\s+constituency)\b/gi, ' '),
  );
  const padded = ` ${norm} `;
  const paddedAc = ` ${normForAcSearch} `;
  let matchedAc: string | null = null;
  let matchedMandal: string | null = null;
  let matchedVillage: string | null = null;
  let matchedFrom: string | null = null;

  for (const ac of hierarchy.constituencies || []) {
    for (const m of ac.mandals || []) {
      for (const v of m.villages || []) {
        const k = normalizePlaceKey(v);
        if (k.length >= 4 && padded.includes(` ${k} `)) {
          matchedVillage = v;
          matchedMandal = m.name;
          matchedAc = ac.name;
          matchedFrom = `village "${v}"`;
          break;
        }
      }
      if (matchedVillage) break;
    }
    if (matchedVillage) break;
  }

  if (!matchedMandal) {
    for (const ac of hierarchy.constituencies || []) {
      for (const m of ac.mandals || []) {
        const k = normalizePlaceKey(m.name);
        const searchSpace =
          k === 'narasaraopet' && isExplicitPcWide ? paddedAc : padded;
        if (k.length >= 4 && searchSpace.includes(` ${k} `)) {
          matchedMandal = m.name;
          matchedAc = ac.name;
          matchedFrom = `mandal/ULB "${m.name}"`;
          break;
        }
      }
      if (matchedMandal) break;
    }
  }

  if (!matchedAc) {
    for (const ac of hierarchy.constituencies || []) {
      const k = normalizePlaceKey(ac.name);
      const searchSpace =
        k === 'narasaraopet' && isExplicitPcWide ? paddedAc : padded;
      if (k.length >= 4 && searchSpace.includes(` ${k} `)) {
        matchedAc = ac.name;
        matchedFrom = `assembly constituency "${ac.name}"`;
        break;
      }
    }
  }

  if (matchedAc || matchedMandal || matchedVillage) {
    return {
      ...base,
      assemblyConstituency: matchedAc,
      mandalOrMunicipality: matchedMandal,
      villageOrGp: matchedVillage,
      locationAssignmentStatus: 'assigned',
      matchedFrom,
    };
  }

  if (isExplicitPcWide) {
    return {
      ...base,
      locationAssignmentStatus: 'parliamentary_wide',
      matchedFrom: 'Narasaraopet Parliamentary Constituency',
    };
  }

  return base;
}

function scoreTextAgainstRules(text: string): {
  rule: RulePattern | null;
  confidence: number;
  matchedTerms: string[];
} {
  const lower = text.toLowerCase();
  let bestRule: RulePattern | null = null;
  let bestScore = 0;
  let bestMatches: string[] = [];

  for (const rule of CLASSIFICATION_RULES) {
    let score = 0;
    const matches: string[] = [];
    for (const kw of rule.keywords) {
      if (lower.includes(kw)) {
        score += rule.weight;
        matches.push(kw);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
      bestMatches = matches;
    }
  }

  if (!bestRule || bestScore === 0) {
    return { rule: null, confidence: 20, matchedTerms: [] };
  }

  const confidence = Math.min(96, Math.max(45, 38 + bestMatches.length * 14));
  return { rule: bestRule, confidence, matchedTerms: bestMatches };
}

export function classifyUploadedDocument(input: {
  filename: string;
  title?: string;
  extractedText?: string;
  worksheets?: FlexibleWorksheetPreview[];
  candidates?: ExtractedCandidateRecord[];
  explicitSection?: OfficeSectionId;
  explicitCategory?: string;
  hierarchy?: WorkspaceLocationHierarchy;
}): DocumentClassificationResult {
  const hierarchy = input.hierarchy || getDefaultLocationHierarchy();
  const baseText = [
    input.filename,
    input.title || '',
    (input.extractedText || '').slice(0, 15000),
  ]
    .filter(Boolean)
    .join('\n');

  const overallLoc = detectPalnaduLocation(baseText, hierarchy);
  const reportingPeriod = extractReportingPeriod(baseText);
  const sourceAuthority = extractSourceAuthorityHint(baseText);

  const detectedGroups: DetectedDocumentGroup[] = [];
  const worksheets = input.worksheets || [];

  for (let i = 0; i < worksheets.length; i++) {
    const ws = worksheets[i];
    if (ws.totalRows === 0 && ws.headers.length === 0) continue;
    const sampleRowsText = (ws.rows || [])
      .slice(0, 12)
      .map((r) => Object.values(r.values || {}).join(' '))
      .join(' ');
    const wsText = `${ws.name}\n${ws.headers.join(' ')}\n${sampleRowsText}`;
    const scored = scoreTextAgainstRules(wsText);
    const loc = detectPalnaduLocation(
      `${wsText}\n${input.filename}`,
      hierarchy,
    );

    const rule = scored.rule || {
      section: input.explicitSection || 'official_documents',
      category: input.explicitCategory || 'supporting_document',
      subcategory: 'General Worksheet Data',
      targetModule: null as SuggestedTargetModule,
      keywords: [],
      weight: 5,
    };

    detectedGroups.push({
      groupId: `ws-${i + 1}`,
      sourceType: 'worksheet',
      worksheetName: ws.name,
      title: `Worksheet "${ws.name}" (${ws.totalRows} row${ws.totalRows === 1 ? '' : 's'})`,
      rowCount: ws.totalRows,
      sampleHeaders: ws.headers.slice(0, 10),
      suggestedSection: rule.section,
      suggestedCategory: rule.category,
      suggestedCategoryLabel: getCategoryLabel(rule.section, rule.category),
      suggestedSubcategory: rule.subcategory,
      suggestedTargetModule: rule.targetModule,
      suggestedLocation: loc,
      confidence: scored.rule ? scored.confidence : 35,
      reason: scored.matchedTerms.length
        ? `Matched worksheet terms: ${scored.matchedTerms.slice(0, 4).join(', ')}`
        : 'No strong keyword signature; review recommended.',
    });
  }

  // If non-spreadsheet or multi-candidate PDF/DOCX produced candidate groups across distinct categories
  if (detectedGroups.length === 0 && (input.candidates || []).length > 0) {
    const bySecCat = new Map<string, ExtractedCandidateRecord[]>();
    for (const c of input.candidates || []) {
      const key = `${c.section}::${c.category}`;
      const arr = bySecCat.get(key) || [];
      arr.push(c);
      bySecCat.set(key, arr);
    }
    let idx = 0;
    for (const [, recs] of bySecCat.entries()) {
      idx++;
      const first = recs[0];
      detectedGroups.push({
        groupId: `cand-${idx}`,
        sourceType: 'candidate_group',
        pageNumber: first.pageNumber,
        title: `${getCategoryLabel(first.section, first.category)} (${recs.length} extracted item${recs.length === 1 ? '' : 's'})`,
        rowCount: recs.length,
        sampleHeaders: Object.keys(first.fields || {}).slice(0, 8),
        suggestedSection: first.section,
        suggestedCategory: first.category,
        suggestedCategoryLabel: getCategoryLabel(first.section, first.category),
        suggestedSubcategory: getCategoryLabel(first.section, first.category),
        suggestedTargetModule: null,
        suggestedLocation: overallLoc,
        confidence: Math.round(first.confidence || 68),
        reason: 'Detected structured records during document text extraction.',
      });
    }
  }

  // Distinct category keys across detected groups determine mixed workbook status
  const distinctTargets = new Set(
    detectedGroups.map(
      (g) =>
        `${g.suggestedSection}:${g.suggestedTargetModule || g.suggestedCategory}`,
    ),
  );
  const isMixedDocument = distinctTargets.size > 1;

  const overallScored = scoreTextAgainstRules(baseText);
  const topGroup = detectedGroups
    .slice()
    .sort((a, b) => b.confidence - a.confidence)[0];

  // Caller explicitly chose category in a subtab AND didn't request universal bulk auto-classify
  if (input.explicitSection && input.explicitCategory) {
    return {
      classificationStatus: isMixedDocument ? 'review_required' : 'categorized',
      suggestedSection: overallScored.rule?.section || input.explicitSection,
      suggestedCategory: overallScored.rule?.category || input.explicitCategory,
      suggestedSubcategory:
        overallScored.rule?.subcategory ||
        getCategoryLabel(input.explicitSection, input.explicitCategory),
      suggestedTargetModule: overallScored.rule?.targetModule || null,
      suggestedLocation: overallLoc,
      suggestedReportingPeriod: reportingPeriod,
      suggestedSourceAuthority: sourceAuthority,
      confidence: Math.max(overallScored.confidence, 75),
      reason: isMixedDocument
        ? `Stored under chosen category; detected ${distinctTargets.size} distinct data groups across worksheets.`
        : 'Categorized under selected section.',
      detectedGroups,
      isMixedDocument,
    };
  }

  // Universal / Bulk upload without prior category: NEVER mark as verified/categorized automatically
  if (isMixedDocument && topGroup) {
    return {
      classificationStatus: 'review_required',
      suggestedSection: topGroup.suggestedSection,
      suggestedCategory: topGroup.suggestedCategory,
      suggestedSubcategory: 'Mixed Multi-Category Workbook',
      suggestedTargetModule: topGroup.suggestedTargetModule,
      suggestedLocation: overallLoc,
      suggestedReportingPeriod: reportingPeriod,
      suggestedSourceAuthority: sourceAuthority,
      confidence: topGroup.confidence,
      reason: `Mixed document detected with ${distinctTargets.size} categories across ${detectedGroups.length} worksheets/groups. Review and route each group independently.`,
      detectedGroups,
      isMixedDocument: true,
    };
  }

  if (overallScored.rule && overallScored.confidence >= 52) {
    return {
      classificationStatus: 'category_suggested',
      suggestedSection: overallScored.rule.section,
      suggestedCategory: overallScored.rule.category,
      suggestedSubcategory: overallScored.rule.subcategory,
      suggestedTargetModule: overallScored.rule.targetModule,
      suggestedLocation: overallLoc,
      suggestedReportingPeriod: reportingPeriod,
      suggestedSourceAuthority: sourceAuthority,
      confidence: overallScored.confidence,
      reason: `Suggested from ${overallScored.matchedTerms.slice(0, 4).join(', ')}`,
      detectedGroups,
      isMixedDocument: false,
    };
  }

  if (topGroup && topGroup.confidence >= 50) {
    return {
      classificationStatus: 'category_suggested',
      suggestedSection: topGroup.suggestedSection,
      suggestedCategory: topGroup.suggestedCategory,
      suggestedSubcategory: topGroup.suggestedSubcategory,
      suggestedTargetModule: topGroup.suggestedTargetModule,
      suggestedLocation: overallLoc,
      suggestedReportingPeriod: reportingPeriod,
      suggestedSourceAuthority: sourceAuthority,
      confidence: topGroup.confidence,
      reason: topGroup.reason,
      detectedGroups,
      isMixedDocument: false,
    };
  }

  return {
    classificationStatus: 'uncategorized',
    suggestedSection: null,
    suggestedCategory: null,
    suggestedSubcategory: null,
    suggestedTargetModule: null,
    suggestedLocation: overallLoc,
    suggestedReportingPeriod: reportingPeriod,
    suggestedSourceAuthority: sourceAuthority,
    confidence: 20,
    reason:
      'Stored safely. Automatic classification confidence was low — please assign a category manually.',
    detectedGroups,
    isMixedDocument: false,
  };
}
