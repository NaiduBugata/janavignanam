import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  CreateIamUserDto,
  CreateRoleDto,
  UpdateIamUserDto,
  UpdateRoleDto,
  UpdateUserDepartmentsDto,
  UpdateUserLocationsDto,
  UpdateUserPermissionsDto,
} from './iam.dto';
import { RequireAnyPermission, RequirePermissions } from './iam.decorators';
import { IamAuthGuard, type IamAuthenticatedRequest } from './iam.guard';
import { IamService } from './iam.service';

@Controller('api/workspace/iam')
@UseGuards(IamAuthGuard)
export class IamController {
  constructor(private readonly iam: IamService) {}

  @Get('overview')
  @RequireAnyPermission('iam.overview.view', 'iam.users.view')
  overview(@Req() req: IamAuthenticatedRequest) {
    return this.iam.getOverview(req.iamPrincipal!);
  }

  @Get('permissions')
  @RequireAnyPermission(
    'iam.overview.view',
    'iam.permissions.manage',
    'iam.roles.view',
    'iam.roles.manage',
    'iam.users.view',
    'iam.users.create',
  )
  permissions() {
    return this.iam.getRegistryMeta();
  }

  @Get('locations')
  @RequireAnyPermission(
    'iam.overview.view',
    'iam.locations.manage',
    'iam.users.view',
    'iam.users.create',
  )
  locations(@Req() req: IamAuthenticatedRequest) {
    return this.iam.getWorkspaceHierarchy(req.iamPrincipal!.workspaceId);
  }

  @Get('departments')
  @RequireAnyPermission(
    'iam.overview.view',
    'iam.users.view',
    'iam.users.create',
    'iam.users.update',
  )
  async departments(@Req() req: IamAuthenticatedRequest) {
    return {
      departments: await this.iam.getDepartmentsForWorkspace(
        req.iamPrincipal!.workspaceId,
      ),
    };
  }

  @Get('users')
  @RequirePermissions('iam.users.view')
  users(
    @Req() req: IamAuthenticatedRequest,
    @Query('q') q = '',
    @Query('role') role = '',
    @Query('status') status = '',
    @Query('constituency') constituency = '',
    @Query('department') department = '',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.iam.listUsers(req.iamPrincipal!, {
      q,
      role,
      status,
      constituency,
      department,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    });
  }

  @Post('users')
  @RequirePermissions('iam.users.create')
  createUser(
    @Req() req: IamAuthenticatedRequest,
    @Body() dto: CreateIamUserDto,
  ) {
    return this.iam.createUser(req.iamPrincipal!, dto);
  }

  @Get('users/:id')
  @RequirePermissions('iam.users.view')
  userDetail(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.getUserById(req.iamPrincipal!, id);
  }

  @Patch('users/:id')
  @RequirePermissions('iam.users.update')
  updateUser(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateIamUserDto,
  ) {
    return this.iam.updateUser(req.iamPrincipal!, id, dto);
  }

  @Post('users/:id/suspend')
  @RequirePermissions('iam.users.suspend')
  suspendUser(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.suspendUser(req.iamPrincipal!, id);
  }

  @Post('users/:id/reactivate')
  @RequirePermissions('iam.users.suspend')
  reactivateUser(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.reactivateUser(req.iamPrincipal!, id);
  }

  @Put('users/:id/permissions')
  @RequirePermissions('iam.permissions.manage')
  updatePermissions(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateUserPermissionsDto,
  ) {
    return this.iam.updateUserPermissions(req.iamPrincipal!, id, dto);
  }

  @Put('users/:id/locations')
  @RequirePermissions('iam.locations.manage')
  updateLocations(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateUserLocationsDto,
  ) {
    return this.iam.updateUserLocations(req.iamPrincipal!, id, dto);
  }

  @Put('users/:id/departments')
  @RequirePermissions('iam.users.update')
  updateDepartments(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateUserDepartmentsDto,
  ) {
    return this.iam.updateUserDepartments(req.iamPrincipal!, id, dto);
  }

  @Post('users/:id/invite')
  @RequirePermissions('iam.users.invite')
  resendInvite(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.resendInvitation(req.iamPrincipal!, id);
  }

  @Post('users/:id/resend-credentials')
  @RequireAnyPermission(
    'iam.users.invite',
    'iam.users.reset_password',
    'iam.users.create',
  )
  resendCredentials(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.iam.resendCredentials(req.iamPrincipal!, id);
  }

  @Post('users/:id/resend-whatsapp')
  @RequireAnyPermission(
    'iam.users.invite',
    'iam.users.reset_password',
    'iam.users.create',
  )
  resendViaWhatsApp(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.iam.resendCredentials(req.iamPrincipal!, id);
  }

  @Post('users/:id/check-delivery')
  @RequireAnyPermission('iam.users.view', 'iam.users.invite')
  checkDelivery(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.checkEmailDeliveryStatus(req.iamPrincipal!, id);
  }

  @Post('users/:id/reset-password')
  @RequirePermissions('iam.users.reset_password')
  resetPassword(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.resetUserPassword(req.iamPrincipal!, id);
  }

  @Post('users/:id/revoke-sessions')
  @RequirePermissions('iam.sessions.revoke')
  revokeUserSessions(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return this.iam.revokeUserSessions(req.iamPrincipal!, id);
  }

  @Get('users/:id/activity')
  @RequirePermissions('iam.audit.view')
  userActivity(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.iam.listAuditLogs(req.iamPrincipal!, {
      userId: id,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    });
  }

  @Get('roles')
  @RequireAnyPermission(
    'iam.roles.view',
    'iam.roles.manage',
    'iam.users.create',
  )
  roles(@Req() req: IamAuthenticatedRequest) {
    return this.iam.listRoles(req.iamPrincipal!);
  }

  @Post('roles')
  @RequirePermissions('iam.roles.manage')
  createRole(@Req() req: IamAuthenticatedRequest, @Body() dto: CreateRoleDto) {
    return this.iam.createRole(req.iamPrincipal!, dto);
  }

  @Patch('roles/:id')
  @RequirePermissions('iam.roles.manage')
  updateRole(
    @Req() req: IamAuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.iam.updateRole(req.iamPrincipal!, id, dto);
  }

  @Post('roles/:id/duplicate')
  @RequirePermissions('iam.roles.manage')
  duplicateRole(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.duplicateRole(req.iamPrincipal!, id);
  }

  @Post('roles/:id/deactivate')
  @RequirePermissions('iam.roles.manage')
  deactivateRole(@Req() req: IamAuthenticatedRequest, @Param('id') id: string) {
    return this.iam.deactivateRole(req.iamPrincipal!, id);
  }

  @Get('audit-logs')
  @RequirePermissions('iam.audit.view')
  auditLogs(
    @Req() req: IamAuthenticatedRequest,
    @Query('userId') userId = '',
    @Query('action') action = '',
    @Query('outcome') outcome = '',
    @Query('startDate') startDate = '',
    @Query('endDate') endDate = '',
    @Query('page') page = '1',
    @Query('limit') limit = '25',
  ) {
    return this.iam.listAuditLogs(req.iamPrincipal!, {
      userId: userId || undefined,
      action: action || undefined,
      outcome: outcome || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      page: Number(page) || 1,
      limit: Number(limit) || 25,
    });
  }

  @Get('sessions')
  @RequirePermissions('iam.sessions.view')
  sessions(@Req() req: IamAuthenticatedRequest) {
    return this.iam.listActiveSessions(req.iamPrincipal!);
  }

  @Post('sessions/:sessionId/revoke')
  @RequirePermissions('iam.sessions.revoke')
  revokeSession(
    @Req() req: IamAuthenticatedRequest,
    @Param('sessionId') sessionId: string,
  ) {
    return this.iam.revokeSessionById(req.iamPrincipal!, sessionId);
  }
}
