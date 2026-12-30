export type OfficeSectionId =
  | 'constituency_location'
  | 'representatives_officials'
  | 'welfare_financial'
  | 'development_projects'
  | 'mp_activities'
  | 'official_documents';

export type VerificationStatus =
  | 'draft'
  | 'processing'
  | 'pending_verification'
  | 'verified'
  | 'conflict_detected'
  | 'rejected'
  | 'archived';

export const VERIFICATION_STATUSES: readonly VerificationStatus[] = [
  'draft',
  'processing',
  'pending_verification',
  'verified',
  'conflict_detected',
  'rejected',
  'archived',
];

export const PROJECT_STATUSES = [
  'Proposed',
  'Under consideration',
  'Approved',
  'Sanctioned',
  'Sanctioned but not started',
  'Tender stage',
  'In progress',
  'Delayed',
  'On hold',
  'Physically completed',
  'Financially closed',
  'Cancelled',
  'Status unknown',
  'Conflicting status',
] as const;

export const APPOINTMENT_STATUSES = [
  'Current',
  'Transferred',
  'Term completed',
  'Acting / Additional charge',
  'Vacant',
  'Historical',
] as const;

export const ACTIVITY_STATUSES = [
  'Scheduled',
  'Completed',
  'Action required',
  'In follow-up',
  'Closed',
  'Cancelled',
  'Postponed',
] as const;

export const CONFIDENTIALITY_LEVELS = [
  'public_official',
  'internal',
  'restricted',
  'confidential',
] as const;

export type FieldInputType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'percentage'
  | 'date'
  | 'select'
  | 'multiselect'
  | 'boolean'
  | 'email'
  | 'phone';

export interface OfficeFieldDefinition {
  key: string;
  label: string;
  type: FieldInputType;
  required?: boolean;
  options?: readonly string[];
  placeholder?: string;
  helpText?: string;
  showInTable?: boolean;
  isGeo?: boolean;
  isMonetary?: boolean;
  columnAliases?: readonly string[];
  categories?: readonly string[];
}

export interface OfficeCategoryDefinition {
  id: string;
  label: string;
  section: OfficeSectionId;
  entityTable:
    | 'office_data_location_profiles'
    | 'office_data_election_records'
    | 'office_data_people_directory'
    | 'office_data_welfare_financials'
    | 'office_data_development_projects'
    | 'office_data_activities'
    | 'office_data_source_documents';
  identityFields: readonly string[];
  conflictCheckFields: readonly string[];
  defaultRequiredFields: readonly string[];
}

export interface OfficeSectionDefinition {
  id: OfficeSectionId;
  label: string;
  shortLabel: string;
  description: string;
  categories: readonly OfficeCategoryDefinition[];
  fields: readonly OfficeFieldDefinition[];
}

const ELECTION_CATEGORIES = new Set([
  'historical_election_result',
  'election_notification',
]);

export const OFFICE_DATA_SECTIONS: readonly OfficeSectionDefinition[] = [
  {
    id: 'constituency_location',
    label: 'Constituency & Location',
    shortLabel: 'Location & Geography',
    description:
      'Administrative hierarchy, population and voter aggregates, factual election records, official notifications, and public facilities.',
    categories: [
      {
        id: 'parliamentary_constituency',
        label: 'Parliamentary constituencies',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'parliamentaryConstituency', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount', 'aggregateElectorCount'],
        defaultRequiredFields: ['parliamentaryConstituency', 'state'],
      },
      {
        id: 'assembly_constituency',
        label: 'Assembly constituencies',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'assemblyConstituency', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount', 'aggregateElectorCount', 'district'],
        defaultRequiredFields: ['assemblyConstituency', 'parliamentaryConstituency'],
      },
      {
        id: 'mandal',
        label: 'Mandals',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'assemblyConstituency', 'mandalOrMunicipality', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount', 'aggregateElectorCount'],
        defaultRequiredFields: ['mandalOrMunicipality', 'assemblyConstituency'],
      },
      {
        id: 'municipality',
        label: 'Municipalities',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'assemblyConstituency', 'mandalOrMunicipality', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount', 'aggregateElectorCount'],
        defaultRequiredFields: ['mandalOrMunicipality', 'assemblyConstituency'],
      },
      {
        id: 'village',
        label: 'Villages',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'mandalOrMunicipality', 'villageOrGp', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount', 'aggregateElectorCount'],
        defaultRequiredFields: ['villageOrGp', 'mandalOrMunicipality'],
      },
      {
        id: 'gram_panchayat',
        label: 'Gram panchayats',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'mandalOrMunicipality', 'villageOrGp', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount', 'aggregateElectorCount'],
        defaultRequiredFields: ['villageOrGp', 'mandalOrMunicipality'],
      },
      {
        id: 'ward',
        label: 'Wards',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'mandalOrMunicipality', 'ward', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount', 'aggregateElectorCount'],
        defaultRequiredFields: ['ward', 'mandalOrMunicipality'],
      },
      {
        id: 'secretariat',
        label: 'Secretariats',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'mandalOrMunicipality', 'secretariat', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount'],
        defaultRequiredFields: ['secretariat', 'mandalOrMunicipality'],
      },
      {
        id: 'habitation',
        label: 'Habitations',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'villageOrGp', 'habitation', 'officialLocationId'],
        conflictCheckFields: ['officialGeoCode', 'populationCount'],
        defaultRequiredFields: ['habitation', 'villageOrGp'],
      },
      {
        id: 'population_statistics',
        label: 'Population statistics',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: [
          'category',
          'assemblyConstituency',
          'mandalOrMunicipality',
          'villageOrGp',
          'ward',
          'populationReferenceYear',
        ],
        conflictCheckFields: ['populationCount', 'sourceAuthority'],
        defaultRequiredFields: ['populationCount', 'populationReferenceYear'],
      },
      {
        id: 'voter_statistics',
        label: 'Aggregate voter statistics',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: [
          'category',
          'assemblyConstituency',
          'mandalOrMunicipality',
          'villageOrGp',
          'ward',
          'populationReferenceYear',
        ],
        conflictCheckFields: ['aggregateElectorCount', 'sourceAuthority'],
        defaultRequiredFields: ['aggregateElectorCount'],
      },
      {
        id: 'historical_election_result',
        label: 'Factual historical election results',
        section: 'constituency_location',
        entityTable: 'office_data_election_records',
        identityFields: [
          'category',
          'electionType',
          'electionYear',
          'parliamentaryConstituency',
          'assemblyConstituency',
          'mandalOrMunicipality',
          'villageOrGp',
        ],
        conflictCheckFields: ['totalElectors', 'votesPolled', 'winningCandidate', 'winningParty', 'marginVotes'],
        defaultRequiredFields: ['electionType', 'electionYear', 'sourceAuthority'],
      },
      {
        id: 'election_notification',
        label: 'Official election notifications and schedules',
        section: 'constituency_location',
        entityTable: 'office_data_election_records',
        identityFields: ['category', 'notificationNumber', 'electionType', 'electionYear'],
        conflictCheckFields: ['notificationDate', 'effectiveDate', 'expiryDate', 'publishedResultSummary'],
        defaultRequiredFields: ['notificationNumber', 'notificationDate', 'sourceAuthority'],
      },
      {
        id: 'geographical_info',
        label: 'Geographical information',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'officialLocationId', 'assemblyConstituency', 'mandalOrMunicipality', 'villageOrGp'],
        conflictCheckFields: ['officialGeoCode', 'locationAliases'],
        defaultRequiredFields: ['sourceAuthority'],
      },
      {
        id: 'public_facility',
        label: 'Public facilities',
        section: 'constituency_location',
        entityTable: 'office_data_location_profiles',
        identityFields: ['category', 'facilityName', 'mandalOrMunicipality', 'villageOrGp'],
        conflictCheckFields: ['facilityType', 'officialLocationId'],
        defaultRequiredFields: ['facilityName', 'facilityType'],
      },
    ],
    fields: [
      { key: 'officialLocationId', label: 'Official Location ID', type: 'text', showInTable: true, columnAliases: ['location id', 'official location id', 'lgd code', 'loc_id'] },
      { key: 'state', label: 'State', type: 'text', isGeo: true, placeholder: 'Enter state', columnAliases: ['state'] },
      { key: 'district', label: 'District', type: 'text', isGeo: true, placeholder: 'Enter district', showInTable: true, columnAliases: ['district'] },
      { key: 'parliamentaryConstituency', label: 'Parliamentary Constituency', type: 'text', isGeo: true, placeholder: 'Enter parliamentary constituency', columnAliases: ['parliamentary constituency', 'pc', 'mp constituency'] },
      { key: 'assemblyConstituency', label: 'Assembly Constituency', type: 'text', isGeo: true, showInTable: true, columnAliases: ['assembly constituency', 'ac', 'constituency', 'segment'] },
      { key: 'mandalOrMunicipality', label: 'Mandal / Municipality', type: 'text', isGeo: true, showInTable: true, columnAliases: ['mandal', 'municipality', 'mandal/municipality', 'ulb'] },
      { key: 'villageOrGp', label: 'Village / Gram Panchayat', type: 'text', isGeo: true, showInTable: true, columnAliases: ['village', 'gram panchayat', 'gp', 'village/gp'] },
      { key: 'ward', label: 'Ward', type: 'text', isGeo: true, columnAliases: ['ward', 'ward no'] },
      { key: 'secretariat', label: 'Secretariat', type: 'text', isGeo: true, columnAliases: ['secretariat', 'ward secretariat', 'village secretariat'] },
      { key: 'habitation', label: 'Habitation', type: 'text', isGeo: true, columnAliases: ['habitation', 'hamlet'] },
      { key: 'officialGeoCode', label: 'Official Geographical Code', type: 'text', showInTable: true, columnAliases: ['geo code', 'lgd', 'census code', 'code'] },
      { key: 'locationAliases', label: 'Official Aliases / Alternate Spellings', type: 'text', placeholder: 'Comma-separated aliases', columnAliases: ['aliases', 'alternate spellings', 'alias'] },
      { key: 'populationCount', label: 'Population Count', type: 'number', showInTable: true, columnAliases: ['population', 'population count', 'total population'] },
      { key: 'populationReferenceYear', label: 'Population / Data Reference Year', type: 'number', placeholder: '2011 or 2026', columnAliases: ['population year', 'reference year', 'census year', 'year'] },
      { key: 'aggregateElectorCount', label: 'Aggregate Elector Count', type: 'number', showInTable: true, columnAliases: ['electors', 'voters', 'elector count', 'total voters'] },
      { key: 'facilityName', label: 'Public Facility Name', type: 'text', categories: ['public_facility'], showInTable: true, columnAliases: ['facility name', 'facility'] },
      { key: 'facilityType', label: 'Facility Type', type: 'text', categories: ['public_facility'], placeholder: 'PHC / School / Secretariat / Tank', columnAliases: ['facility type'] },
      { key: 'electionType', label: 'Election Type', type: 'text', categories: ['historical_election_result', 'election_notification'], placeholder: 'Lok Sabha / Assembly / Local Body', columnAliases: ['election type'] },
      { key: 'electionYear', label: 'Election Year', type: 'number', categories: ['historical_election_result', 'election_notification'], columnAliases: ['election year'] },
      { key: 'totalElectors', label: 'Total Electors (Election)', type: 'number', categories: ['historical_election_result'], columnAliases: ['total electors'] },
      { key: 'votesPolled', label: 'Votes Polled', type: 'number', categories: ['historical_election_result'], columnAliases: ['votes polled', 'valid votes'] },
      { key: 'winningCandidate', label: 'Winning Candidate (Published Record)', type: 'text', categories: ['historical_election_result'], columnAliases: ['winning candidate', 'winner'] },
      { key: 'winningParty', label: 'Winning Party (Published Record)', type: 'text', categories: ['historical_election_result'], columnAliases: ['party', 'winning party'] },
      { key: 'runnerUpCandidate', label: 'Runner-up Candidate', type: 'text', categories: ['historical_election_result'], columnAliases: ['runner up', 'runner-up'] },
      { key: 'marginVotes', label: 'Victory Margin (Votes)', type: 'number', categories: ['historical_election_result'], columnAliases: ['margin', 'margin votes'] },
      { key: 'publishedResultSummary', label: 'Official Published Result / Schedule Summary', type: 'textarea', categories: ['historical_election_result', 'election_notification'], columnAliases: ['result summary', 'published result', 'schedule summary'] },
      { key: 'notificationNumber', label: 'Notification Number', type: 'text', categories: ['election_notification', 'geographical_info'], columnAliases: ['notification number', 'notification no', 'gazette no'] },
      { key: 'notificationDate', label: 'Notification Date', type: 'date', categories: ['election_notification', 'geographical_info'], columnAliases: ['notification date'] },
      { key: 'effectiveDate', label: 'Effective Date', type: 'date', columnAliases: ['effective date'] },
      { key: 'expiryDate', label: 'Expiry Date', type: 'date', columnAliases: ['expiry date'] },
      { key: 'sourceAuthority', label: 'Source Authority', type: 'text', showInTable: true, placeholder: 'ECI / Census of India / Revenue Dept', columnAliases: ['source authority', 'authority'] },
      { key: 'sourceReference', label: 'Source Reference', type: 'text', columnAliases: ['source reference', 'reference', 'gazette ref'] },
      { key: 'remarks', label: 'Remarks', type: 'textarea', columnAliases: ['remarks', 'notes'] },
    ],
  },
  {
    id: 'representatives_officials',
    label: 'Representatives & Officials',
    shortLabel: 'Reps & Officials',
    description:
      'Elected representatives, district & mandal officials, department officers, and official directories with full tenure history.',
    categories: [
      { id: 'mp', label: 'Members of Parliament', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'officialDesignation', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus', 'termEndDate'], defaultRequiredFields: ['fullName', 'officialDesignation'] },
      { id: 'mla', label: 'MLAs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'assemblyConstituency', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus', 'termEndDate'], defaultRequiredFields: ['fullName', 'assemblyConstituency'] },
      { id: 'mlc', label: 'MLCs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'officialJurisdiction', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'officialDesignation'] },
      { id: 'sarpanch', label: 'Sarpanches', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality', 'villageOrGp', 'termStartDate'], conflictCheckFields: ['officePhone', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'villageOrGp'] },
      { id: 'deputy_sarpanch', label: 'Deputy sarpanches', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality', 'villageOrGp', 'termStartDate'], conflictCheckFields: ['officePhone', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'villageOrGp'] },
      { id: 'mptc', label: 'MPTCs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality', 'officialJurisdiction'], conflictCheckFields: ['officePhone', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'mandalOrMunicipality'] },
      { id: 'zptc', label: 'ZPTCs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality', 'officialJurisdiction'], conflictCheckFields: ['officePhone', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'mandalOrMunicipality'] },
      { id: 'mpp', label: 'MPPs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality'], conflictCheckFields: ['officePhone', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'mandalOrMunicipality'] },
      { id: 'zp_chairperson', label: 'ZP chairpersons', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'district'], conflictCheckFields: ['officePhone', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'district'] },
      { id: 'municipal_representative', label: 'Municipal representatives', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality', 'wardOrSecretariat'], conflictCheckFields: ['officePhone', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'mandalOrMunicipality'] },
      { id: 'collector', label: 'Collectors', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'district', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'district'] },
      { id: 'joint_collector', label: 'Joint collectors', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'district', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'district'] },
      { id: 'rdo', label: 'RDOs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'officialJurisdiction', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'officialDesignation'] },
      { id: 'mro', label: 'MROs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'mandalOrMunicipality'] },
      { id: 'mpdo', label: 'MPDOs', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'mandalOrMunicipality', 'termStartDate'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'mandalOrMunicipality'] },
      { id: 'department_officer', label: 'Department officers', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'officialDesignation', 'department', 'mandalOrMunicipality'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'officialDesignation', 'department'] },
      { id: 'authorized_org_contact', label: 'Authorized organizational contacts', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'organization', 'officialDesignation'], conflictCheckFields: ['officePhone', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'organization'] },
      { id: 'official_directory', label: 'Official contact directories', section: 'representatives_officials', entityTable: 'office_data_people_directory', identityFields: ['category', 'fullName', 'officialDesignation', 'officePhone'], conflictCheckFields: ['department', 'officialEmail', 'appointmentStatus'], defaultRequiredFields: ['fullName', 'officialDesignation'] },
    ],
    fields: [
      { key: 'fullName', label: 'Full Name', type: 'text', required: true, showInTable: true, columnAliases: ['name', 'full name', 'officer name', 'representative name'] },
      { key: 'officialDesignation', label: 'Official Designation', type: 'text', required: true, showInTable: true, columnAliases: ['designation', 'official designation', 'role', 'post'] },
      { key: 'personType', label: 'Representative / Officer Type', type: 'select', options: ['Elected Representative', 'District Administration', 'Revenue / Mandal Official', 'Department Officer', 'Authorized Organizational Contact', 'Directory Entry'], showInTable: true, columnAliases: ['type', 'person type', 'officer type'] },
      { key: 'department', label: 'Department', type: 'text', showInTable: true, columnAliases: ['department', 'dept'] },
      { key: 'organization', label: 'Organization', type: 'text', columnAliases: ['organization', 'organisation', 'agency'] },
      { key: 'officialJurisdiction', label: 'Official Jurisdiction', type: 'text', columnAliases: ['jurisdiction', 'official jurisdiction', 'division'] },
      { key: 'state', label: 'State', type: 'text', isGeo: true, placeholder: 'Enter state', columnAliases: ['state'] },
      { key: 'district', label: 'District', type: 'text', isGeo: true, placeholder: 'Enter district', columnAliases: ['district'] },
      { key: 'parliamentaryConstituency', label: 'Parliamentary Constituency', type: 'text', isGeo: true, placeholder: 'Enter parliamentary constituency', columnAliases: ['parliamentary constituency', 'pc'] },
      { key: 'assemblyConstituency', label: 'Assembly Constituency', type: 'text', isGeo: true, showInTable: true, columnAliases: ['assembly constituency', 'assembly', 'ac'] },
      { key: 'mandalOrMunicipality', label: 'Mandal / Municipality', type: 'text', isGeo: true, showInTable: true, columnAliases: ['mandal', 'municipality', 'mandal/municipality'] },
      { key: 'villageOrGp', label: 'Village / Gram Panchayat', type: 'text', isGeo: true, columnAliases: ['village', 'gram panchayat', 'gp'] },
      { key: 'wardOrSecretariat', label: 'Ward / Secretariat', type: 'text', isGeo: true, columnAliases: ['ward', 'secretariat'] },
      { key: 'officePhone', label: 'Official Office Contact Number', type: 'phone', showInTable: true, columnAliases: ['phone', 'contact', 'office phone', 'mobile', 'official contact'] },
      { key: 'officialEmail', label: 'Official Email Address', type: 'email', columnAliases: ['email', 'official email'] },
      { key: 'termStartDate', label: 'Appointment / Term Start Date', type: 'date', columnAliases: ['start date', 'term start', 'appointment date', 'from date'] },
      { key: 'termEndDate', label: 'Term End Date', type: 'date', columnAliases: ['end date', 'term end', 'to date'] },
      { key: 'appointmentStatus', label: 'Current Appointment Status', type: 'select', options: APPOINTMENT_STATUSES, showInTable: true, columnAliases: ['appointment status', 'status', 'tenure status'] },
      { key: 'existingDirectoryRef', label: 'Existing Directory Reference ID (Optional)', type: 'text', placeholder: 'Reference to existing constituency contact if linked', columnAliases: ['directory ref', 'existing ref'] },
      { key: 'sourceAuthority', label: 'Source Authority', type: 'text', columnAliases: ['source authority', 'authority'] },
      { key: 'sourceReference', label: 'Official Source Reference', type: 'text', columnAliases: ['source reference', 'go number', 'gazette'] },
      { key: 'lastVerifiedDate', label: 'Last Verified Date', type: 'date', columnAliases: ['last verified', 'verified date'] },
      { key: 'remarks', label: 'Remarks', type: 'textarea', columnAliases: ['remarks', 'notes'] },
    ],
  },
  {
    id: 'welfare_financial',
    label: 'Welfare & Financial Data',
    shortLabel: 'Welfare & Finance',
    description:
      'Scheme-wise welfare records, beneficiary aggregates, sanctioned/released/disbursed/pending amounts, MPLADS & relief fund allocations, and UCs.',
    categories: [
      { id: 'central_welfare_scheme', label: 'Central government welfare schemes', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'assemblyConstituency', 'mandalOrMunicipality', 'villageOrGp'], conflictCheckFields: ['aggregateBeneficiaryCount', 'sanctionedAmountInr', 'releasedAmountInr', 'disbursedAmountInr', 'pendingAmountInr'], defaultRequiredFields: ['schemeName', 'financialYear'] },
      { id: 'state_welfare_scheme', label: 'State government welfare schemes', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'assemblyConstituency', 'mandalOrMunicipality', 'villageOrGp'], conflictCheckFields: ['aggregateBeneficiaryCount', 'sanctionedAmountInr', 'releasedAmountInr', 'disbursedAmountInr', 'pendingAmountInr'], defaultRequiredFields: ['schemeName', 'financialYear'] },
      { id: 'village_welfare_record', label: 'Village-wise welfare records', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'mandalOrMunicipality', 'villageOrGp'], conflictCheckFields: ['aggregateBeneficiaryCount', 'disbursedAmountInr', 'pendingAmountInr'], defaultRequiredFields: ['schemeName', 'villageOrGp', 'financialYear'] },
      { id: 'beneficiary_statistics', label: 'Aggregate beneficiary statistics', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'reportingPeriodStart', 'reportingPeriodEnd', 'assemblyConstituency', 'mandalOrMunicipality', 'villageOrGp'], conflictCheckFields: ['aggregateBeneficiaryCount', 'disbursedAmountInr'], defaultRequiredFields: ['schemeName', 'aggregateBeneficiaryCount'] },
      { id: 'scheme_sanctioned_amount', label: 'Scheme-wise sanctioned amounts', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'goNumber', 'assemblyConstituency'], conflictCheckFields: ['sanctionedAmountInr', 'sanctionDate'], defaultRequiredFields: ['schemeName', 'sanctionedAmountInr'] },
      { id: 'released_amount', label: 'Released amounts', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'goNumber', 'assemblyConstituency'], conflictCheckFields: ['releasedAmountInr', 'sanctionDate'], defaultRequiredFields: ['schemeName', 'releasedAmountInr'] },
      { id: 'disbursed_amount', label: 'Disbursed amounts', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'reportingPeriodStart', 'assemblyConstituency', 'mandalOrMunicipality'], conflictCheckFields: ['disbursedAmountInr', 'aggregateBeneficiaryCount'], defaultRequiredFields: ['schemeName', 'disbursedAmountInr'] },
      { id: 'pending_amount', label: 'Pending amounts', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'assemblyConstituency', 'mandalOrMunicipality'], conflictCheckFields: ['pendingAmountInr'], defaultRequiredFields: ['schemeName', 'pendingAmountInr'] },
      { id: 'central_financial_allocation', label: 'Central government financial allocations', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'goNumber', 'parliamentaryConstituency'], conflictCheckFields: ['sanctionedAmountInr', 'releasedAmountInr', 'expenditureAmountInr'], defaultRequiredFields: ['schemeName', 'financialYear'] },
      { id: 'state_financial_allocation', label: 'State government financial allocations', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'goNumber', 'assemblyConstituency'], conflictCheckFields: ['sanctionedAmountInr', 'releasedAmountInr', 'expenditureAmountInr'], defaultRequiredFields: ['schemeName', 'financialYear'] },
      { id: 'mplads_allocation', label: 'MPLADS allocations', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'goNumber', 'parliamentaryConstituency'], conflictCheckFields: ['sanctionedAmountInr', 'releasedAmountInr', 'expenditureAmountInr'], defaultRequiredFields: ['financialYear'] },
      { id: 'relief_fund_record', label: 'Aggregate relief fund records', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'assemblyConstituency', 'mandalOrMunicipality'], conflictCheckFields: ['aggregateBeneficiaryCount', 'sanctionedAmountInr', 'disbursedAmountInr'], defaultRequiredFields: ['schemeName', 'financialYear'] },
      { id: 'financial_year_summary', label: 'Financial year summaries', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'financialYear', 'assemblyConstituency'], conflictCheckFields: ['sanctionedAmountInr', 'releasedAmountInr', 'expenditureAmountInr', 'pendingAmountInr'], defaultRequiredFields: ['schemeName', 'financialYear'] },
      { id: 'utilization_certificate', label: 'Utilization certificates', section: 'welfare_financial', entityTable: 'office_data_welfare_financials', identityFields: ['category', 'schemeName', 'goNumber', 'financialYear', 'assemblyConstituency'], conflictCheckFields: ['expenditureAmountInr', 'sanctionedAmountInr'], defaultRequiredFields: ['schemeName', 'goNumber'] },
    ],
    fields: [
      { key: 'schemeName', label: 'Scheme Name', type: 'text', required: true, showInTable: true, columnAliases: ['scheme', 'scheme name', 'programme'] },
      { key: 'schemeCode', label: 'Scheme Code', type: 'text', columnAliases: ['scheme code', 'code'] },
      { key: 'schemeType', label: 'Scheme Type', type: 'select', options: ['Central Sector', 'Centrally Sponsored', 'State Scheme', 'MPLADS', 'CMRF / Relief Fund', 'Joint / Other'], columnAliases: ['scheme type'] },
      { key: 'fundingAuthority', label: 'Funding Authority', type: 'text', showInTable: true, columnAliases: ['funding authority', 'ministry', 'funding agency'] },
      { key: 'responsibleDepartment', label: 'Responsible Department', type: 'text', showInTable: true, columnAliases: ['department', 'responsible department'] },
      { key: 'financialYear', label: 'Financial Year', type: 'text', placeholder: '2025-26', showInTable: true, columnAliases: ['financial year', 'fy', 'year'] },
      { key: 'reportingPeriodStart', label: 'Reporting Period Start', type: 'date', columnAliases: ['period start', 'from date', 'reporting period start'] },
      { key: 'reportingPeriodEnd', label: 'Reporting Period End', type: 'date', columnAliases: ['period end', 'to date', 'reporting period end'] },
      { key: 'state', label: 'State', type: 'text', isGeo: true, placeholder: 'Enter state', columnAliases: ['state'] },
      { key: 'district', label: 'District', type: 'text', isGeo: true, placeholder: 'Enter district', columnAliases: ['district'] },
      { key: 'parliamentaryConstituency', label: 'Parliamentary Constituency', type: 'text', isGeo: true, placeholder: 'Enter parliamentary constituency', columnAliases: ['parliamentary constituency', 'pc'] },
      { key: 'assemblyConstituency', label: 'Assembly Constituency', type: 'text', isGeo: true, showInTable: true, columnAliases: ['assembly constituency', 'constituency', 'ac'] },
      { key: 'mandalOrMunicipality', label: 'Mandal / Municipality', type: 'text', isGeo: true, columnAliases: ['mandal', 'municipality'] },
      { key: 'villageOrGp', label: 'Village / Gram Panchayat', type: 'text', isGeo: true, columnAliases: ['village', 'gram panchayat'] },
      { key: 'wardOrSecretariat', label: 'Ward / Secretariat', type: 'text', isGeo: true, columnAliases: ['ward', 'secretariat'] },
      { key: 'aggregateBeneficiaryCount', label: 'Aggregate Beneficiary Count', type: 'number', showInTable: true, helpText: 'Aggregate count for this scheme/period; do not merge across schemes as unique individuals.', columnAliases: ['beneficiaries', 'beneficiary count', 'aggregate beneficiaries'] },
      { key: 'originalUnit', label: 'Source Monetary Unit', type: 'select', options: ['rupees', 'lakhs', 'crores'], helpText: 'Original unit from source document; normalized to exact INR rupees automatically.', columnAliases: ['unit', 'monetary unit'] },
      { key: 'sanctionedAmountInr', label: 'Sanctioned Amount (INR)', type: 'currency', isMonetary: true, showInTable: true, helpText: 'Leave empty if missing (never enter 0 for missing data). Enter 0 only when explicitly zero.', columnAliases: ['sanctioned', 'sanctioned amount', 'allocation'] },
      { key: 'releasedAmountInr', label: 'Released Amount (INR)', type: 'currency', isMonetary: true, showInTable: true, columnAliases: ['released', 'released amount'] },
      { key: 'disbursedAmountInr', label: 'Disbursed Amount (INR)', type: 'currency', isMonetary: true, columnAliases: ['disbursed', 'disbursed amount'] },
      { key: 'expenditureAmountInr', label: 'Expenditure Amount (INR)', type: 'currency', isMonetary: true, columnAliases: ['expenditure', 'spent', 'utilized'] },
      { key: 'pendingAmountInr', label: 'Pending Amount (INR)', type: 'currency', isMonetary: true, columnAliases: ['pending', 'pending amount', 'balance'] },
      { key: 'originalAmountRaw', label: 'Original Amount (As Printed in Source)', type: 'text', placeholder: 'e.g., ₹ 12.50 Lakhs', columnAliases: ['original amount'] },
      { key: 'goNumber', label: 'Government Order / Sanction No.', type: 'text', columnAliases: ['go number', 'go no', 'sanction no', 'uc no'] },
      { key: 'sanctionDate', label: 'Sanction Date', type: 'date', columnAliases: ['sanction date', 'go date'] },
      { key: 'sourceAuthority', label: 'Source Authority', type: 'text', columnAliases: ['source authority', 'authority'] },
      { key: 'sourceReference', label: 'Source Document Reference', type: 'text', columnAliases: ['source reference', 'source document'] },
      { key: 'lastUpdatedDate', label: 'Source Last Updated Date', type: 'date', columnAliases: ['last updated', 'as on date'] },
      { key: 'remarks', label: 'Remarks', type: 'textarea', columnAliases: ['remarks', 'notes'] },
    ],
  },
  {
    id: 'development_projects',
    label: 'Development & Projects',
    shortLabel: 'Dev & Projects',
    description:
      'MPLADS works, central/state infrastructure, ongoing & proposed projects, physical/financial progress, inspections, and MP contributions.',
    categories: [
      { id: 'mplads_work', label: 'MPLADS works', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'assemblyConstituency'], conflictCheckFields: ['sanctionedAmountInr', 'releasedAmountInr', 'expenditureInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'central_dev_project', label: 'Central government development projects', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'schemeName'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'state_dev_project', label: 'State government development projects', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'schemeName'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'roads', label: 'Roads', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'mandalOrMunicipality'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'drainage', label: 'Drainage', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'mandalOrMunicipality'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'drinking_water', label: 'Drinking water', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'mandalOrMunicipality'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'schools', label: 'Schools', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'mandalOrMunicipality'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'hospitals', label: 'Hospitals', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'mandalOrMunicipality'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'housing', label: 'Housing', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'mandalOrMunicipality'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'public_infrastructure', label: 'Public infrastructure', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'mandalOrMunicipality'], conflictCheckFields: ['sanctionedAmountInr', 'projectStatus', 'physicalProgressPct'], defaultRequiredFields: ['projectName'] },
      { id: 'ongoing_project', label: 'Ongoing projects', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName'], conflictCheckFields: ['projectStatus', 'physicalProgressPct', 'expenditureInr'], defaultRequiredFields: ['projectName'] },
      { id: 'upcoming_project', label: 'Upcoming projects', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName'], conflictCheckFields: ['projectStatus', 'estimatedCostInr'], defaultRequiredFields: ['projectName'] },
      { id: 'completed_project', label: 'Completed projects', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName'], conflictCheckFields: ['projectStatus', 'actualCompletionDate', 'expenditureInr'], defaultRequiredFields: ['projectName'] },
      { id: 'proposed_project', label: 'Proposed projects', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName'], conflictCheckFields: ['projectStatus', 'estimatedCostInr'], defaultRequiredFields: ['projectName'] },
      { id: 'pending_approval', label: 'Pending approvals', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName'], conflictCheckFields: ['projectStatus', 'pendingApprovals'], defaultRequiredFields: ['projectName'] },
      { id: 'public_demand', label: 'Public demands', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'villageOrGp'], conflictCheckFields: ['projectStatus', 'estimatedCostInr'], defaultRequiredFields: ['projectName'] },
      { id: 'inspection_record', label: 'Inspection records', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'lastVerifiedDate'], conflictCheckFields: ['inspectionObservations', 'physicalProgressPct', 'projectStatus'], defaultRequiredFields: ['projectName', 'inspectionObservations'] },
      { id: 'project_funding_record', label: 'Project funding records', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName', 'sanctionDate'], conflictCheckFields: ['sanctionedAmountInr', 'releasedAmountInr', 'expenditureInr'], defaultRequiredFields: ['projectName'] },
      { id: 'documented_mp_contribution', label: 'Documented MP contributions', section: 'development_projects', entityTable: 'office_data_development_projects', identityFields: ['officialWorkId', 'projectName'], conflictCheckFields: ['documentedMpRole', 'sanctionedAmountInr'], defaultRequiredFields: ['projectName', 'documentedMpRole'] },
    ],
    fields: [
      { key: 'officialWorkId', label: 'Project ID / Official Work ID', type: 'text', showInTable: true, columnAliases: ['work id', 'project id', 'official work id', 'work_id'] },
      { key: 'projectName', label: 'Project Name', type: 'text', required: true, showInTable: true, columnAliases: ['project name', 'work name', 'name of work', 'title'] },
      { key: 'projectCategory', label: 'Project Category', type: 'text', columnAliases: ['project category', 'sector', 'work type'] },
      { key: 'projectDescription', label: 'Project Description', type: 'textarea', columnAliases: ['description', 'project description', 'scope'] },
      { key: 'schemeName', label: 'Scheme Name', type: 'text', showInTable: true, columnAliases: ['scheme', 'scheme name'] },
      { key: 'fundingAuthority', label: 'Funding Authority', type: 'text', columnAliases: ['funding authority', 'funding agency'] },
      { key: 'executingAgency', label: 'Executing Agency', type: 'text', columnAliases: ['executing agency', 'agency'] },
      { key: 'responsibleDepartment', label: 'Responsible Department', type: 'text', showInTable: true, columnAliases: ['department', 'responsible department'] },
      { key: 'contractorName', label: 'Contractor / Agency Name (Official Record)', type: 'text', columnAliases: ['contractor', 'contractor name'] },
      { key: 'state', label: 'State', type: 'text', isGeo: true, placeholder: 'Enter state', columnAliases: ['state'] },
      { key: 'district', label: 'District', type: 'text', isGeo: true, placeholder: 'Enter district', columnAliases: ['district'] },
      { key: 'parliamentaryConstituency', label: 'Parliamentary Constituency', type: 'text', isGeo: true, placeholder: 'Enter parliamentary constituency', columnAliases: ['parliamentary constituency', 'pc'] },
      { key: 'assemblyConstituency', label: 'Assembly Constituency', type: 'text', isGeo: true, showInTable: true, columnAliases: ['assembly constituency', 'constituency', 'ac'] },
      { key: 'mandalOrMunicipality', label: 'Mandal / Municipality', type: 'text', isGeo: true, columnAliases: ['mandal', 'municipality'] },
      { key: 'villageOrGp', label: 'Primary Village / Gram Panchayat', type: 'text', isGeo: true, columnAliases: ['village', 'gram panchayat'] },
      { key: 'wardOrSecretariat', label: 'Ward / Secretariat', type: 'text', isGeo: true, columnAliases: ['ward', 'secretariat'] },
      { key: 'geographicalCoverage', label: 'Geographical Coverage / Multi-Village Scope', type: 'text', placeholder: 'e.g., Covers 4 villages without duplicating total sanctioned cost', columnAliases: ['coverage', 'geographical coverage', 'villages covered'] },
      { key: 'originalUnit', label: 'Source Monetary Unit', type: 'select', options: ['rupees', 'lakhs', 'crores'], columnAliases: ['unit'] },
      { key: 'estimatedCostInr', label: 'Estimated Cost (INR)', type: 'currency', isMonetary: true, columnAliases: ['estimated cost', 'estimate'] },
      { key: 'sanctionedAmountInr', label: 'Sanctioned Amount (INR)', type: 'currency', isMonetary: true, showInTable: true, columnAliases: ['sanctioned', 'sanctioned amount', 'sanction cost'] },
      { key: 'releasedAmountInr', label: 'Released Amount (INR)', type: 'currency', isMonetary: true, columnAliases: ['released', 'released amount'] },
      { key: 'expenditureInr', label: 'Expenditure (INR)', type: 'currency', isMonetary: true, columnAliases: ['expenditure', 'spent'] },
      { key: 'originalAmountRaw', label: 'Original Amount (As Printed in Source)', type: 'text', columnAliases: ['original amount'] },
      { key: 'physicalProgressPct', label: 'Physical Progress (%)', type: 'percentage', showInTable: true, columnAliases: ['physical progress', 'physical %'] },
      { key: 'financialProgressPct', label: 'Financial Progress (%)', type: 'percentage', columnAliases: ['financial progress', 'financial %'] },
      { key: 'sanctionDate', label: 'Sanction Date', type: 'date', columnAliases: ['sanction date'] },
      { key: 'commencementDate', label: 'Work Commencement Date', type: 'date', columnAliases: ['commencement date', 'start date'] },
      { key: 'expectedCompletionDate', label: 'Expected Completion Date', type: 'date', columnAliases: ['expected completion', 'target date'] },
      { key: 'actualCompletionDate', label: 'Actual Completion Date', type: 'date', columnAliases: ['actual completion', 'completed date'] },
      { key: 'projectStatus', label: 'Current Project Status', type: 'select', options: PROJECT_STATUSES, required: true, showInTable: true, helpText: 'Sanctioned does not mean started; physically completed does not mean financially closed.', columnAliases: ['status', 'project status'] },
      { key: 'pendingApprovals', label: 'Pending Approvals', type: 'text', columnAliases: ['pending approvals'] },
      { key: 'implementationChallenges', label: 'Implementation Challenges', type: 'textarea', columnAliases: ['challenges', 'bottlenecks'] },
      { key: 'inspectionObservations', label: 'Inspection Observations', type: 'textarea', columnAliases: ['inspection observations', 'inspection notes'] },
      { key: 'documentedMpRole', label: 'Documented MP Role / Contribution', type: 'textarea', columnAliases: ['mp role', 'mp contribution'] },
      { key: 'supportingCorrespondence', label: 'Supporting Official Correspondence', type: 'text', columnAliases: ['correspondence', 'letter ref'] },
      { key: 'existingProjectRef', label: 'Existing System Project ID Reference (Optional)', type: 'text', placeholder: 'Optional reference to existing Projects & Reports record', columnAliases: ['existing project id'] },
      { key: 'sourceAuthority', label: 'Source Authority', type: 'text', columnAliases: ['source authority'] },
      { key: 'sourceReference', label: 'Source Reference', type: 'text', columnAliases: ['source reference'] },
      { key: 'lastVerifiedDate', label: 'Last Verified Date', type: 'date', columnAliases: ['last verified'] },
      { key: 'remarks', label: 'Remarks', type: 'textarea', columnAliases: ['remarks'] },
    ],
  },
  {
    id: 'mp_activities',
    label: 'MP Office Activities',
    shortLabel: 'Office Activities',
    description:
      'Historical visits, official programmes, MP commitments, meeting minutes, protocols, representations, and action items.',
    categories: [
      { id: 'previous_mp_visit', label: 'Previous MP visits', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate', 'mandalOrMunicipality'], conflictCheckFields: ['venue', 'activityStatus', 'outcome', 'documentedCommitments'], defaultRequiredFields: ['programmeTitle', 'activityDate'] },
      { id: 'official_programme', label: 'Official programme records', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['venue', 'activityStatus', 'decisions'], defaultRequiredFields: ['programmeTitle', 'activityDate'] },
      { id: 'historical_schedule', label: 'Historical schedule records', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['activityTime', 'venue', 'activityStatus'], defaultRequiredFields: ['programmeTitle', 'activityDate'] },
      { id: 'mp_commitment', label: 'MP commitments', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['documentedCommitments', 'deadline', 'activityStatus'], defaultRequiredFields: ['programmeTitle', 'documentedCommitments'] },
      { id: 'official_announcement', label: 'Announcements documented in official records', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['decisions', 'documentedCommitments'], defaultRequiredFields: ['programmeTitle', 'activityDate'] },
      { id: 'official_meeting', label: 'Official meetings', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['officialParticipants', 'decisions', 'activityStatus'], defaultRequiredFields: ['programmeTitle', 'activityDate'] },
      { id: 'meeting_minutes', label: 'Meeting minutes', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['meetingObservations', 'decisions'], defaultRequiredFields: ['programmeTitle', 'meetingObservations'] },
      { id: 'programme_agenda', label: 'Programme agendas', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['purpose', 'venue'], defaultRequiredFields: ['programmeTitle'] },
      { id: 'official_invitees', label: 'Official invitees', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['officialParticipants'], defaultRequiredFields: ['programmeTitle', 'officialParticipants'] },
      { id: 'programme_protocol', label: 'Programme protocols', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['responsibleOfficer', 'purpose'], defaultRequiredFields: ['programmeTitle'] },
      { id: 'visit_observation', label: 'Visit observations', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['meetingObservations', 'outcome'], defaultRequiredFields: ['programmeTitle', 'meetingObservations'] },
      { id: 'public_representation', label: 'Public representations', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate', 'villageOrGp'], conflictCheckFields: ['requiredAction', 'activityStatus'], defaultRequiredFields: ['programmeTitle'] },
      { id: 'inspection_observation', label: 'Inspection observations', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['meetingObservations', 'requiredAction'], defaultRequiredFields: ['programmeTitle', 'meetingObservations'] },
      { id: 'action_item', label: 'Action items', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'deadline'], conflictCheckFields: ['assignedResponsibility', 'activityStatus', 'outcome'], defaultRequiredFields: ['programmeTitle', 'requiredAction'] },
      { id: 'follow_up_record', label: 'Follow-up records', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'followUpDate'], conflictCheckFields: ['activityStatus', 'outcome'], defaultRequiredFields: ['programmeTitle'] },
      { id: 'post_visit_report', label: 'Post-visit reports', section: 'mp_activities', entityTable: 'office_data_activities', identityFields: ['activityId', 'programmeTitle', 'activityDate'], conflictCheckFields: ['outcome', 'decisions'], defaultRequiredFields: ['programmeTitle', 'outcome'] },
    ],
    fields: [
      { key: 'activityId', label: 'Activity ID', type: 'text', showInTable: true, columnAliases: ['activity id', 'id', 'programme id'] },
      { key: 'activityType', label: 'Activity Type', type: 'text', columnAliases: ['activity type', 'type'] },
      { key: 'programmeTitle', label: 'Programme / Activity Title', type: 'text', required: true, showInTable: true, columnAliases: ['title', 'programme title', 'programme', 'subject', 'meeting'] },
      { key: 'activityDate', label: 'Date', type: 'date', showInTable: true, columnAliases: ['date', 'visit date', 'activity date'] },
      { key: 'activityTime', label: 'Time', type: 'text', placeholder: '10:30 AM', columnAliases: ['time', 'timing'] },
      { key: 'state', label: 'State', type: 'text', isGeo: true, placeholder: 'Enter state', columnAliases: ['state'] },
      { key: 'district', label: 'District', type: 'text', isGeo: true, placeholder: 'Enter district', columnAliases: ['district'] },
      { key: 'parliamentaryConstituency', label: 'Parliamentary Constituency', type: 'text', isGeo: true, placeholder: 'Enter parliamentary constituency', columnAliases: ['parliamentary constituency', 'pc'] },
      { key: 'assemblyConstituency', label: 'Assembly Constituency', type: 'text', isGeo: true, showInTable: true, columnAliases: ['assembly constituency', 'constituency', 'ac'] },
      { key: 'mandalOrMunicipality', label: 'Mandal / Municipality', type: 'text', isGeo: true, columnAliases: ['mandal', 'municipality'] },
      { key: 'villageOrGp', label: 'Village / Gram Panchayat', type: 'text', isGeo: true, columnAliases: ['village', 'gram panchayat'] },
      { key: 'wardOrSecretariat', label: 'Ward / Secretariat', type: 'text', isGeo: true, columnAliases: ['ward', 'secretariat'] },
      { key: 'venue', label: 'Venue', type: 'text', showInTable: true, columnAliases: ['venue', 'place', 'location'] },
      { key: 'purpose', label: 'Purpose / Agenda', type: 'textarea', columnAliases: ['purpose', 'agenda'] },
      { key: 'officialParticipants', label: 'Official Participants / Invitees', type: 'textarea', columnAliases: ['participants', 'invitees', 'official participants'] },
      { key: 'responsibleOfficer', label: 'Responsible Officer', type: 'text', columnAliases: ['responsible officer', 'nodal officer'] },
      { key: 'department', label: 'Department', type: 'text', showInTable: true, columnAliases: ['department', 'dept'] },
      { key: 'meetingObservations', label: 'Meeting / Visit Observations', type: 'textarea', columnAliases: ['observations', 'minutes', 'meeting observations'] },
      { key: 'decisions', label: 'Decisions', type: 'textarea', columnAliases: ['decisions'] },
      { key: 'documentedCommitments', label: 'Documented Commitments / Announcements', type: 'textarea', columnAliases: ['commitments', 'announcements'] },
      { key: 'requiredAction', label: 'Required Action', type: 'textarea', columnAliases: ['required action', 'action item'] },
      { key: 'assignedResponsibility', label: 'Assigned Responsibility', type: 'text', columnAliases: ['assigned responsibility', 'assigned to'] },
      { key: 'deadline', label: 'Deadline', type: 'date', columnAliases: ['deadline', 'due date'] },
      { key: 'followUpDate', label: 'Follow-up Date', type: 'date', columnAliases: ['follow up date', 'followup date'] },
      { key: 'activityStatus', label: 'Current Status', type: 'select', options: ACTIVITY_STATUSES, showInTable: true, columnAliases: ['status', 'activity status'] },
      { key: 'outcome', label: 'Outcome', type: 'textarea', columnAliases: ['outcome', 'result'] },
      { key: 'existingRecordType', label: 'Linked Existing Workflow Type (Reference Only)', type: 'select', options: ['', 'visit', 'schedule', 'event', 'grievance', 'followup'], columnAliases: ['linked type'] },
      { key: 'existingRecordRef', label: 'Linked Existing Record ID (Reference Only)', type: 'text', placeholder: 'Optional reference without modifying existing workflows', columnAliases: ['linked id', 'grievance ref'] },
      { key: 'sourceAuthority', label: 'Source Authority', type: 'text', columnAliases: ['source authority'] },
      { key: 'sourceReference', label: 'Official Source Reference', type: 'text', columnAliases: ['source reference', 'reference'] },
      { key: 'remarks', label: 'Remarks', type: 'textarea', columnAliases: ['remarks'] },
    ],
  },
  {
    id: 'official_documents',
    label: 'Official Documents',
    shortLabel: 'Documents',
    description:
      'Government orders, sanction letters, correspondence, parliamentary records, DPRs, UCs, inspection reports, and briefing files.',
    categories: [
      { id: 'government_order', label: 'Government orders', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingAuthority', 'subject', 'documentSummary'], defaultRequiredFields: ['title'] },
      { id: 'sanction_letter', label: 'Sanction letters', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingAuthority', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'official_correspondence', label: 'Official correspondence', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['sender', 'officialRecipient', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'letter_to_minister', label: 'Letters to ministers', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['officialRecipient', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'letter_to_collector', label: 'Letters to collectors', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['officialRecipient', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'letter_to_department', label: 'Letters to government departments', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingDepartment', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'department_response', label: 'Department responses', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingDepartment', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'parliamentary_question', label: 'Parliamentary questions', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingDepartment', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'parliamentary_representation', label: 'Parliamentary representations', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['officialRecipient', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'ministry_reply', label: 'Ministry replies', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingAuthority', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'parliamentary_proceeding', label: 'Parliamentary proceedings', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['subject'], defaultRequiredFields: ['title'] },
      { id: 'detailed_project_report', label: 'Detailed project reports', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingDepartment', 'relatedReference'], defaultRequiredFields: ['title'] },
      { id: 'utilization_certificate_doc', label: 'Utilization certificates', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingAuthority', 'relatedReference'], defaultRequiredFields: ['title'] },
      { id: 'inspection_report', label: 'Inspection reports', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingDepartment', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'pre_visit_briefing_doc', label: 'Previous pre-visit briefing documents', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['geographicalScope', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'monthly_report', label: 'Monthly reports', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingDepartment', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'annual_report', label: 'Annual reports', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingDepartment', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'official_notification', label: 'Official notifications', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['issuingAuthority', 'subject'], defaultRequiredFields: ['title'] },
      { id: 'official_photograph', label: 'Official photographs', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['subject'], defaultRequiredFields: ['title'] },
      { id: 'supporting_document', label: 'Supporting documents', section: 'official_documents', entityTable: 'office_data_source_documents', identityFields: ['referenceNumber', 'title', 'documentDate'], conflictCheckFields: ['subject'], defaultRequiredFields: ['title'] },
    ],
    fields: [
      { key: 'title', label: 'Document Title', type: 'text', required: true, showInTable: true, columnAliases: ['title', 'document title', 'name'] },
      { key: 'referenceNumber', label: 'Reference / Letter / GO Number', type: 'text', showInTable: true, columnAliases: ['reference number', 'ref no', 'go number', 'letter no'] },
      { key: 'issuingAuthority', label: 'Issuing Authority', type: 'text', showInTable: true, columnAliases: ['issuing authority', 'authority'] },
      { key: 'issuingDepartment', label: 'Issuing Department', type: 'text', showInTable: true, columnAliases: ['department', 'issuing department'] },
      { key: 'documentDate', label: 'Document Date', type: 'date', showInTable: true, columnAliases: ['document date', 'date'] },
      { key: 'sender', label: 'Sender', type: 'text', columnAliases: ['sender', 'from'] },
      { key: 'officialRecipient', label: 'Official Recipient', type: 'text', columnAliases: ['recipient', 'to', 'official recipient'] },
      { key: 'subject', label: 'Subject', type: 'text', columnAliases: ['subject'] },
      { key: 'state', label: 'State', type: 'text', isGeo: true, placeholder: 'Enter state', columnAliases: ['state'] },
      { key: 'district', label: 'District', type: 'text', isGeo: true, placeholder: 'Enter district', columnAliases: ['district'] },
      { key: 'parliamentaryConstituency', label: 'Parliamentary Constituency', type: 'text', isGeo: true, placeholder: 'Enter parliamentary constituency', columnAliases: ['parliamentary constituency', 'pc'] },
      { key: 'assemblyConstituency', label: 'Assembly Constituency', type: 'text', isGeo: true, showInTable: true, columnAliases: ['assembly constituency', 'ac'] },
      { key: 'mandalOrMunicipality', label: 'Mandal / Municipality', type: 'text', isGeo: true, columnAliases: ['mandal', 'municipality'] },
      { key: 'villageOrGp', label: 'Village / Gram Panchayat', type: 'text', isGeo: true, columnAliases: ['village', 'gram panchayat'] },
      { key: 'wardOrSecretariat', label: 'Ward / Secretariat', type: 'text', isGeo: true, columnAliases: ['ward', 'secretariat'] },
      { key: 'geographicalScope', label: 'Geographical Scope Summary', type: 'text', columnAliases: ['geographical scope', 'scope'] },
      { key: 'relatedReference', label: 'Related Project / Existing Grievance Ref', type: 'text', columnAliases: ['related ref', 'project ref', 'grievance ref'] },
      { key: 'documentSummary', label: 'Document Summary', type: 'textarea', columnAliases: ['summary', 'document summary'] },
      { key: 'sourceUrl', label: 'Source URL (Optional)', type: 'text', columnAliases: ['source url', 'url'] },
      { key: 'documentVersion', label: 'Document Version', type: 'number', placeholder: '1', columnAliases: ['version'] },
      { key: 'confidentiality', label: 'Confidentiality Classification', type: 'select', options: CONFIDENTIALITY_LEVELS, showInTable: true, columnAliases: ['confidentiality'] },
    ],
  },
];

export const SECTION_MAP = new Map<OfficeSectionId, OfficeSectionDefinition>(
  OFFICE_DATA_SECTIONS.map((s) => [s.id, s]),
);

export const CATEGORY_MAP = new Map<string, OfficeCategoryDefinition>(
  OFFICE_DATA_SECTIONS.flatMap((s) => s.categories).map((c) => [c.id, c]),
);

export function getSectionOrThrow(sectionId: string): OfficeSectionDefinition {
  const sec = SECTION_MAP.get(sectionId as OfficeSectionId);
  if (!sec) {
    throw new Error(`Unknown office data section: ${sectionId}`);
  }
  return sec;
}

export function getCategoryOrThrow(
  sectionId: OfficeSectionId,
  categoryId: string,
): OfficeCategoryDefinition {
  const sec = getSectionOrThrow(sectionId);
  const cat = sec.categories.find((c) => c.id === categoryId);
  if (!cat) {
    throw new Error(
      `Category "${categoryId}" does not belong to section "${sectionId}"`,
    );
  }
  return cat;
}

export function isElectionCategory(categoryId: string): boolean {
  return ELECTION_CATEGORIES.has(categoryId);
}
