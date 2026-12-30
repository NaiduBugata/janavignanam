export type PermissionAction =
  | 'view'
  | 'create'
  | 'update'
  | 'update_own'
  | 'delete'
  | 'approve'
  | 'assign'
  | 'upload'
  | 'download'
  | 'export'
  | 'share'
  | 'confidential'
  | 'history';

export interface PermissionDefinition {
  id: string;
  module: string;
  action: PermissionAction;
  label: string;
  description: string;
  sensitive: boolean;
}

export interface ModuleDefinition {
  id: string;
  label: string;
  description: string;
  actions: Partial<Record<PermissionAction, string>>;
}

export const IAM_MODULES: readonly ModuleDefinition[] = [
  {
    id: 'dashboard',
    label: 'Command Center',
    description: 'Workspace overview counts and dashboard landing metrics.',
    actions: {
      view: 'dashboard.view',
    },
  },
  {
    id: 'grievances',
    label: 'Grievances',
    description:
      'Citizen petitions, visitor slips, approvals, documents, and exports.',
    actions: {
      view: 'grievances.view',
      create: 'grievances.create',
      update: 'grievances.update',
      update_own: 'grievances.update_own',
      assign: 'grievances.assign',
      approve: 'grievances.approve',
      delete: 'grievances.delete',
      upload: 'grievances.upload',
      download: 'grievances.download',
      export: 'grievances.export',
      confidential: 'grievances.confidential',
      history: 'grievances.history',
    },
  },
  {
    id: 'projects',
    label: 'Projects & Reports',
    description:
      'Constituency development works, progress tracking, and exports.',
    actions: {
      view: 'projects.view',
      create: 'projects.create',
      update: 'projects.update',
      update_own: 'projects.update_own',
      approve: 'projects.approve',
      delete: 'projects.delete',
      download: 'projects.download',
      export: 'projects.export',
      history: 'projects.history',
    },
  },
  {
    id: 'news',
    label: 'News',
    description: 'Constituency news feed and news report exports.',
    actions: {
      view: 'news.view',
      export: 'news.export',
    },
  },
  {
    id: 'constituency',
    label: 'Constituency',
    description: 'Palnadu constituency contact directory and village mappings.',
    actions: {
      view: 'constituency.view',
    },
  },
  {
    id: 'campaigns',
    label: 'Campaigns',
    description: 'Constituency campaign plans and outreach programs.',
    actions: {
      view: 'campaigns.view',
      create: 'campaigns.create',
      update: 'campaigns.update',
      update_own: 'campaigns.update_own',
      delete: 'campaigns.delete',
    },
  },
  {
    id: 'events',
    label: 'Events & Follow-ups',
    description: 'Benefits distributed and citizen follow-up tracking.',
    actions: {
      view: 'events.view',
      create: 'events.create',
      update: 'events.update',
      update_own: 'events.update_own',
      delete: 'events.delete',
    },
  },
  {
    id: 'schedule',
    label: 'Schedule',
    description:
      'MP daily schedule, image generation, and authorized WhatsApp sharing.',
    actions: {
      view: 'schedule.view',
      create: 'schedule.create',
      update: 'schedule.update',
      share: 'schedule.share_whatsapp',
    },
  },
  {
    id: 'analytics',
    label: 'Analytics',
    description: 'Constituency issue and sentiment analytics.',
    actions: {
      view: 'analytics.view',
    },
  },
  {
    id: 'upload',
    label: 'Upload Records',
    description: 'Document scanning and direct record upload desk.',
    actions: {
      upload: 'records.upload',
      download: 'records.download',
    },
  },
  {
    id: 'rag',
    label: 'Parliamentary Intelligence',
    description: 'MP Constituency Intelligence AI retrieval desk.',
    actions: {
      view: 'rag.query',
      download: 'rag.documents',
    },
  },
  {
    id: 'departments',
    label: 'Department Progress',
    description: 'Departmental follow-up status and work progress updates.',
    actions: {
      view: 'departments.view',
      update: 'departments.update',
    },
  },
  {
    id: 'reports',
    label: 'Briefings & Reports',
    description:
      'One-page executive briefings and scheduled constituency reports.',
    actions: {
      view: 'reports.view',
      export: 'reports.export',
    },
  },
  {
    id: 'office_data',
    label: 'MP Office Data Management',
    description:
      'Upload, organize, verify, archive, and export official MP office and constituency records.',
    actions: {
      view: 'office_data.view',
      upload: 'office_data.upload',
      create: 'office_data.create',
      update: 'office_data.update',
      approve: 'office_data.verify',
      delete: 'office_data.archive',
      export: 'office_data.export',
      confidential: 'office_data.confidential',
    },
  },
  {
    id: 'iam',
    label: 'Identity & Access Management',
    description:
      'Workspace users, roles, permissions, location scopes, sessions, and audit logs.',
    actions: {
      view: 'iam.overview.view',
      create: 'iam.users.create',
      update: 'iam.users.update',
      assign: 'iam.permissions.manage',
      approve: 'iam.roles.manage',
      delete: 'iam.users.suspend',
      share: 'iam.sessions.revoke',
      history: 'iam.audit.view',
    },
  },
] as const;

export const EXTRA_PERMISSIONS: readonly PermissionDefinition[] = [
  {
    id: 'schedule.generate_image',
    module: 'schedule',
    action: 'download',
    label: 'Generate Schedule Images',
    description: 'Render and download PNG schedule templates.',
    sensitive: false,
  },
  {
    id: 'iam.users.view',
    module: 'iam',
    action: 'view',
    label: 'View IAM Users',
    description: 'List and inspect workspace staff accounts.',
    sensitive: true,
  },
  {
    id: 'iam.users.invite',
    module: 'iam',
    action: 'create',
    label: 'Invite & Reset Passwords',
    description:
      'Send account invitations and initiate secure password resets.',
    sensitive: true,
  },
  {
    id: 'iam.roles.view',
    module: 'iam',
    action: 'view',
    label: 'View IAM Roles',
    description: 'View role definitions and permission presets.',
    sensitive: true,
  },
  {
    id: 'iam.locations.manage',
    module: 'iam',
    action: 'assign',
    label: 'Manage Location Access',
    description: 'Assign constituency, mandal, and village access scopes.',
    sensitive: true,
  },
  {
    id: 'iam.sessions.view',
    module: 'iam',
    action: 'view',
    label: 'View Active Sessions',
    description: 'Inspect active login sessions within the workspace.',
    sensitive: true,
  },
  {
    id: 'office_data.documents.delete',
    module: 'office_data',
    action: 'delete',
    label: 'Office Data: Soft-Delete Documents',
    description:
      'Soft-delete authorized uploaded documents in Office Data Upload Portal without permanently erasing audit history.',
    sensitive: false,
  },
  {
    id: 'office_data.documents.restore',
    module: 'office_data',
    action: 'approve',
    label: 'Office Data: Restore Deleted Documents',
    description:
      'Restore soft-deleted Office Data documents and inspect deleted document history.',
    sensitive: true,
  },
];

const SENSITIVE_ACTIONS = new Set<PermissionAction>([
  'delete',
  'approve',
  'export',
  'confidential',
]);

const ACTION_LABELS: Record<PermissionAction, string> = {
  view: 'View',
  create: 'Create',
  update: 'Edit',
  update_own: 'Edit Own',
  delete: 'Delete / Suspend',
  approve: 'Approve / Manage',
  assign: 'Assign',
  upload: 'Upload',
  download: 'Download',
  export: 'Export',
  share: 'Share / Revoke',
  confidential: 'Confidential',
  history: 'Activity History',
};

export function isSensitivePermission(permissionId: string): boolean {
  if (permissionId.startsWith('iam.')) return true;
  if (permissionId === 'schedule.share_whatsapp') return true;
  if (
    permissionId === 'office_data.verify' ||
    permissionId === 'office_data.archive' ||
    permissionId === 'office_data.documents.restore'
  ) {
    return true;
  }
  return (
    permissionId.endsWith('.delete') ||
    permissionId.endsWith('.approve') ||
    permissionId.endsWith('.export') ||
    permissionId.endsWith('.confidential')
  );
}

function buildPermissionRegistry(): PermissionDefinition[] {
  const seen = new Set<string>();
  const list: PermissionDefinition[] = [];
  for (const mod of IAM_MODULES) {
    for (const [actionKey, permId] of Object.entries(mod.actions)) {
      if (!permId || seen.has(permId)) continue;
      seen.add(permId);
      const action = actionKey as PermissionAction;
      list.push({
        id: permId,
        module: mod.id,
        action,
        label: `${mod.label}: ${ACTION_LABELS[action]}`,
        description: `${ACTION_LABELS[action]} access for ${mod.label}.`,
        sensitive:
          mod.id === 'iam' ||
          SENSITIVE_ACTIONS.has(action) ||
          permId === 'schedule.share_whatsapp',
      });
    }
  }
  for (const extra of EXTRA_PERMISSIONS) {
    if (seen.has(extra.id)) continue;
    seen.add(extra.id);
    list.push(extra);
  }
  return list;
}

export const PERMISSION_REGISTRY: readonly PermissionDefinition[] =
  buildPermissionRegistry();

export const VALID_PERMISSION_IDS = new Set<string>(
  PERMISSION_REGISTRY.map((p) => p.id),
);

export const ALL_NON_IAM_PERMISSIONS: readonly string[] =
  PERMISSION_REGISTRY.filter((p) => p.module !== 'iam').map((p) => p.id);

export const ALL_WORKSPACE_OWNER_PERMISSIONS: readonly string[] =
  PERMISSION_REGISTRY.map((p) => p.id);

export const ALL_IAM_PERMISSIONS: readonly string[] =
  PERMISSION_REGISTRY.filter((p) => p.module === 'iam').map((p) => p.id);

export interface SystemRolePreset {
  id: string;
  name: string;
  description: string;
  permissions: readonly string[];
  isSystem: true;
  isProtected: boolean;
}

export const SYSTEM_ROLE_PRESETS: readonly SystemRolePreset[] = [
  {
    id: 'superadmin',
    name: 'Platform Superadmin',
    description:
      'Platform-level administration boundary. Cannot be created or assigned by workspace owners or delegated IAM admins.',
    permissions: ALL_WORKSPACE_OWNER_PERMISSIONS,
    isSystem: true,
    isProtected: true,
  },
  {
    id: 'mp',
    name: 'MP / Workspace Owner',
    description:
      'Full administrative control within the assigned MP workspace.',
    permissions: ALL_WORKSPACE_OWNER_PERMISSIONS,
    isSystem: true,
    isProtected: true,
  },
  {
    id: 'pa',
    name: 'Personal Assistant',
    description:
      'Manages schedules, schedule image sharing to verified MP numbers, events, and assigned office records.',
    permissions: [
      'dashboard.view',
      'schedule.view',
      'schedule.create',
      'schedule.update',
      'schedule.generate_image',
      'schedule.share_whatsapp',
      'events.view',
      'events.create',
      'events.update',
      'grievances.view',
      'grievances.create',
      'grievances.update',
      'projects.view',
      'news.view',
      'constituency.view',
      'campaigns.view',
      'analytics.view',
      'rag.query',
      'reports.view',
    ],
    isSystem: true,
    isProtected: false,
  },
  {
    id: 'constituency_officer',
    name: 'Constituency Officer',
    description:
      'Manages grievances and development projects within assigned constituency, mandal, or village scope.',
    permissions: [
      'dashboard.view',
      'grievances.view',
      'grievances.create',
      'grievances.update',
      'grievances.history',
      'projects.view',
      'projects.update',
      'projects.history',
      'departments.view',
      'departments.update',
      'constituency.view',
      'news.view',
    ],
    isSystem: true,
    isProtected: false,
  },
  {
    id: 'department_coordinator',
    name: 'Department Coordinator',
    description:
      'Updates assigned departmental grievance/project progress and supporting documents.',
    permissions: [
      'dashboard.view',
      'grievances.view',
      'grievances.update',
      'grievances.upload',
      'grievances.history',
      'projects.view',
      'projects.update',
      'projects.history',
      'departments.view',
      'departments.update',
      'records.upload',
    ],
    isSystem: true,
    isProtected: false,
  },
  {
    id: 'research_assistant',
    name: 'Parliamentary Research Assistant',
    description:
      'Reads news, parliamentary intelligence, analytics, and prepares authorized briefings.',
    permissions: [
      'dashboard.view',
      'news.view',
      'rag.query',
      'rag.documents',
      'analytics.view',
      'reports.view',
      'constituency.view',
    ],
    isSystem: true,
    isProtected: false,
  },
  {
    id: 'data_entry',
    name: 'Data Entry Operator',
    description:
      'Creates records, uploads supporting documents, and edits own entries only.',
    permissions: [
      'dashboard.view',
      'grievances.view',
      'grievances.create',
      'grievances.update_own',
      'grievances.upload',
      'projects.view',
      'projects.create',
      'projects.update_own',
      'events.view',
      'events.create',
      'events.update_own',
      'campaigns.view',
      'campaigns.create',
      'campaigns.update_own',
      'records.upload',
    ],
    isSystem: true,
    isProtected: false,
  },
  {
    id: 'office_data_operator',
    name: 'Office Data Operator',
    description:
      'Dedicated role for the independent Office Data Upload Portal: upload Excel/CSV/PDF files, create and edit records, view upload history, and export authorized records without MP dashboard or verification privileges.',
    permissions: [
      'office_data.view',
      'office_data.upload',
      'office_data.create',
      'office_data.update',
      'office_data.documents.delete',
      'office_data.export',
    ],
    isSystem: true,
    isProtected: false,
  },
  {
    id: 'viewer',
    name: 'Viewer / Read Only',
    description:
      'Only explicitly assigned read permissions. No creation, editing, deletion, approval, sharing, or exporting unless separately authorized.',
    permissions: [],
    isSystem: true,
    isProtected: false,
  },
] as const;

export const SYSTEM_ROLE_MAP = new Map<string, SystemRolePreset>(
  SYSTEM_ROLE_PRESETS.map((r) => [r.id, r]),
);

export const PROTECTED_SYSTEM_ROLES = new Set<string>(['superadmin', 'mp']);

export type AccountStatus =
  'active' | 'inactive' | 'suspended' | 'pending' | 'pending_invitation';

export type LocationScopeMode =
  'workspace' | 'constituencies' | 'mandals' | 'villages' | 'records';

export interface LocationScope {
  mode: LocationScopeMode;
  constituencies: string[];
  mandals: string[];
  villages: string[];
  recordIds: string[];
}

export type DepartmentScopeMode = 'all' | 'selected';

export interface DepartmentScope {
  mode: DepartmentScopeMode;
  departments: string[];
}

export type RecordOwnershipScope = 'all' | 'own' | 'assigned';

export const DEFAULT_LOCATION_SCOPE: LocationScope = {
  mode: 'workspace',
  constituencies: [],
  mandals: [],
  villages: [],
  recordIds: [],
};

export const DEFAULT_DEPARTMENT_SCOPE: DepartmentScope = {
  mode: 'all',
  departments: [],
};
