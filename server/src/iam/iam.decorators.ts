import { SetMetadata } from '@nestjs/common';

export const IAM_REQUIRED_PERMISSIONS_KEY = 'iam_required_permissions';
export const IAM_ANY_PERMISSION_KEY = 'iam_any_permission';
export const IAM_ALLOW_ADMIN_TOKEN_KEY = 'iam_allow_admin_token';

/** Requires ALL listed permission IDs on the authenticated workspace user. */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(IAM_REQUIRED_PERMISSIONS_KEY, permissions);

/** Requires AT LEAST ONE of the listed permission IDs on the authenticated workspace user. */
export const RequireAnyPermission = (...permissions: string[]) =>
  SetMetadata(IAM_ANY_PERMISSION_KEY, permissions);

/** Also permits platform AdminAuthService bearer/X-Admin-Token on endpoints shared with /@admin. */
export const AllowPlatformAdminToken = () =>
  SetMetadata(IAM_ALLOW_ADMIN_TOKEN_KEY, true);
