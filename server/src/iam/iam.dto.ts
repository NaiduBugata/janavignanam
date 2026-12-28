import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

function trim(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class LocationScopeDto {
  @IsIn(['workspace', 'constituencies', 'mandals', 'villages', 'records'])
  mode: 'workspace' | 'constituencies' | 'mandals' | 'villages' | 'records';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  constituencies?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  mandals?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  villages?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  recordIds?: string[];
}

export class DepartmentScopeDto {
  @IsIn(['all', 'selected'])
  mode: 'all' | 'selected';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  departments?: string[];
}

export class CreateIamUserDto {
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(150)
  email: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(20)
  mobile?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(24)
  whatsappNumber?: string;

  @IsOptional()
  @IsBoolean()
  whatsappOwnershipConfirmed?: boolean;

  @IsOptional()
  @IsIn(['whatsapp', 'email'])
  deliveryChannel?: 'whatsapp' | 'email';

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(120)
  designation?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(120)
  department?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(60)
  employeeId?: string;

  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  role: string;

  @IsOptional()
  @IsIn(['immediate', 'invitation'])
  activationMode?: 'immediate' | 'invitation';

  @IsOptional()
  @IsIn(['active', 'inactive', 'pending', 'pending_invitation'])
  status?: 'active' | 'inactive' | 'pending' | 'pending_invitation';

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  temporaryPassword?: string;

  @IsOptional()
  @IsBoolean()
  mustChangePassword?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  accessExpiresAt?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  permissionGrants?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  permissionDenials?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => LocationScopeDto)
  locationScope?: LocationScopeDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => DepartmentScopeDto)
  departmentScope?: DepartmentScopeDto;

  @IsOptional()
  @IsIn(['all', 'own', 'assigned'])
  recordScope?: 'all' | 'own' | 'assigned';
}

export class UpdateIamUserDto {
  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(20)
  mobile?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(24)
  whatsappNumber?: string;

  @IsOptional()
  @IsBoolean()
  whatsappOwnershipConfirmed?: boolean;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(120)
  designation?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(120)
  department?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(60)
  employeeId?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  role?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'suspended', 'pending_invitation'])
  status?: 'active' | 'inactive' | 'suspended' | 'pending_invitation';

  @IsOptional()
  @IsString()
  @MaxLength(40)
  accessExpiresAt?: string | null;

  @IsOptional()
  @IsBoolean()
  mustChangePassword?: boolean;

  @IsOptional()
  @IsIn(['all', 'own', 'assigned'])
  recordScope?: 'all' | 'own' | 'assigned';
}

export class UpdateUserPermissionsDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  role?: string;

  @IsArray()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  permissionGrants: string[];

  @IsArray()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  permissionDenials: string[];
}

export class UpdateUserLocationsDto {
  @ValidateNested()
  @Type(() => LocationScopeDto)
  locationScope: LocationScopeDto;
}

export class UpdateUserDepartmentsDto {
  @ValidateNested()
  @Type(() => DepartmentScopeDto)
  departmentScope: DepartmentScopeDto;

  @IsOptional()
  @IsIn(['all', 'own', 'assigned'])
  recordScope?: 'all' | 'own' | 'assigned';
}

export class CreateRoleDto {
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsArray()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  permissions: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  delegationAllowed?: boolean;
}

export class UpdateRoleDto {
  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @Transform(({ value }) => trim(value))
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(120)
  @IsString({ each: true })
  permissions?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  delegationAllowed?: boolean;

  @IsOptional()
  @IsBoolean()
  confirmAffectedUsers?: boolean;
}

export class AcceptInvitationDto {
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(16)
  @MaxLength(200)
  token: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;
}

export class ChangePasswordDto {
  @IsOptional()
  @IsString()
  @MaxLength(256)
  currentPassword?: string;

  @IsString()
  @MinLength(12)
  @MaxLength(256)
  newPassword: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  confirmPassword?: string;
}

export class VerifyActivationDto {
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  token: string;
}

export class CompleteActivationDto {
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  token: string;

  @IsString()
  @MinLength(12)
  @MaxLength(256)
  newPassword: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  confirmPassword?: string;
}
