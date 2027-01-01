import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  AllowPlatformAdminToken,
  RequirePermissions,
} from '../iam/iam.decorators';
import { IamAuthGuard } from '../iam/iam.guard';
import {
  birthdayWishesEnabled,
  todayInIndia,
  wishHour,
  wishTemplate,
} from './birthdays';
import { BirthdaysService } from './birthdays.service';

export class CreateBirthdayDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsString()
  @MaxLength(20)
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  birthday?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  place?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  designation?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsIn(['en', 'te'])
  language?: string;
}

export class UpdateBirthdayDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  birthday?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  place?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  designation?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsIn(['en', 'te'])
  language?: string;

  @IsOptional()
  @IsBoolean()
  allowReplies?: boolean;

  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}

export class RepliesDto {
  @IsBoolean()
  allowReplies: boolean;
}

@Controller('api/admin/birthdays')
@UseGuards(IamAuthGuard)
@AllowPlatformAdminToken()
export class BirthdaysController {
  constructor(private readonly birthdays: BirthdaysService) {}

  @Get()
  @RequirePermissions('birthdays.view')
  async list(@Query('includeArchived') includeArchived?: string) {
    return {
      contacts: await this.birthdays.list({
        includeArchived: includeArchived === 'true',
      }),
      today: todayInIndia(),
      automatic: birthdayWishesEnabled(),
      hour: wishHour(),
      templates: { en: wishTemplate('en').name, te: wishTemplate('te').name },
    };
  }

  @Post()
  @RequirePermissions('birthdays.create')
  async create(@Body() body: CreateBirthdayDto) {
    return { contact: await this.birthdays.create(body) };
  }

  @Post('import')
  @RequirePermissions('birthdays.create')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async importList(
    @UploadedFile() file?: { originalname?: string; buffer?: Buffer },
  ) {
    return this.birthdays.importFile(file);
  }

  @Patch(':id')
  @RequirePermissions('birthdays.update')
  async update(@Param('id') id: string, @Body() body: UpdateBirthdayDto) {
    return { contact: await this.birthdays.update(id, body) };
  }

  @Patch(':id/replies')
  @RequirePermissions('birthdays.update')
  async replies(@Param('id') id: string, @Body() body: RepliesDto) {
    return { contact: await this.birthdays.setReplies(id, body.allowReplies) };
  }

  @Post(':id/send')
  @RequirePermissions('birthdays.send')
  @HttpCode(HttpStatus.OK)
  async send(@Param('id') id: string) {
    return { contact: await this.birthdays.sendNow(id) };
  }

  @Delete(':id')
  @RequirePermissions('birthdays.delete')
  @HttpCode(HttpStatus.OK)
  async remove(@Param('id') id: string) {
    await this.birthdays.remove(id);
    return { status: 'deleted' };
  }
}
