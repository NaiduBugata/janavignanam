import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AdminAuthService } from '../admin/auth/admin-auth.service';
import {
  IAM_ALLOW_ADMIN_TOKEN_KEY,
  IAM_ANY_PERMISSION_KEY,
  IAM_REQUIRED_PERMISSIONS_KEY,
} from './iam.decorators';
import {
  hasAnyPermission,
  hasPermission,
  type AuthenticatedPrincipal,
} from './iam.policy';
import { IamService } from './iam.service';

export interface IamAuthenticatedRequest extends Request {
  iamPrincipal?: AuthenticatedPrincipal;
  isPlatformAdminToken?: boolean;
}

export function extractBearerToken(
  authorization?: string | string[],
  queryToken?: string,
): string {
  const rawAuth = Array.isArray(authorization)
    ? authorization[0]
    : authorization;
  const match = /^Bearer\s+(.+)$/i.exec(rawAuth || '');
  if (match) return match[1].trim();
  if (queryToken && queryToken.trim()) return queryToken.trim();
  throw new UnauthorizedException('Sign in required');
}

@Injectable()
export class IamAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional() private readonly iam?: IamService,
    @Optional() private readonly adminAuth?: AdminAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<IamAuthenticatedRequest>();
    const allowAdminToken = this.reflector.getAllAndOverride<boolean>(
      IAM_ALLOW_ADMIN_TOKEN_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (allowAdminToken && this.adminAuth) {
      const adminHeader = req.headers['x-admin-token'];
      const header =
        req.headers.authorization ||
        (typeof adminHeader === 'string' ? adminHeader : undefined) ||
        null;
      if (this.adminAuth.verifySessionToken(header)) {
        req.isPlatformAdminToken = true;
        return true;
      }
    }

    const queryToken =
      typeof req.query?.token === 'string' ? req.query.token : undefined;
    const token = extractBearerToken(req.headers.authorization, queryToken);
    if (!this.iam) {
      throw new UnauthorizedException(
        'IAM authentication service unavailable.',
      );
    }
    const principal = await this.iam.authenticateToken(token);
    req.iamPrincipal = principal;

    const requiredAll =
      this.reflector.getAllAndOverride<string[]>(IAM_REQUIRED_PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) || [];
    const requiredAny =
      this.reflector.getAllAndOverride<string[]>(IAM_ANY_PERMISSION_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) || [];

    for (const perm of requiredAll) {
      if (!hasPermission(principal, perm)) {
        await this.iam.recordAudit({
          actorUserId: principal.id,
          actorEmail: principal.email,
          targetId: req.path,
          targetType: 'endpoint',
          workspaceId: principal.workspaceId,
          action: 'authorization.denied',
          outcome: 'denied',
          updatedValues: { requiredPermission: perm, method: req.method },
        });
        throw new ForbiddenException(`Missing required permission (${perm}).`);
      }
    }

    if (requiredAny.length && !hasAnyPermission(principal, requiredAny)) {
      await this.iam.recordAudit({
        actorUserId: principal.id,
        actorEmail: principal.email,
        targetId: req.path,
        targetType: 'endpoint',
        workspaceId: principal.workspaceId,
        action: 'authorization.denied',
        outcome: 'denied',
        updatedValues: {
          requiredAnyPermission: requiredAny,
          method: req.method,
        },
      });
      throw new ForbiddenException(
        'You do not have permission to perform this action.',
      );
    }

    return true;
  }
}
