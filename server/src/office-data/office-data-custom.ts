import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { randomBytes } from 'node:crypto';
import {
  normalizeMonetaryValue,
  normalizeOfficeDate,
  sanitizeExportCell,
} from './office-data.parsers';

export const CUSTOM_FIELD_TYPES = [
  'short_text',
  'long_text',
  'integer',
  'decimal',
  'currency',
  'percentage',
  'date',
  'datetime',
  'dropdown',
  'multi_select',
  'boolean',
  'email',
  'phone',
  'location',
  'url',
  'record_ref',
  'attachment',
] as const;

export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

const VALID_FIELD_TYPE_SET = new Set<string>(CUSTOM_FIELD_TYPES);

export interface CustomFieldValidationRule {
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
}

export interface CustomTemplateFieldDef {
  fieldKey: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  order: number;
  defaultValue?: string | number | boolean | string[];
  validation?: CustomFieldValidationRule;
  options?: string[];
  description?: string;
  exampleValue?: string;
  mappedCanonicalField?: string;
}

export interface CustomTemplateInputField {
  fieldKey?: string;
  label: string;
  type: CustomFieldType;
  required?: boolean;
  order?: number;
  defaultValue?: string | number | boolean | string[];
  validation?: CustomFieldValidationRule;
  options?: string[];
  description?: string;
  exampleValue?: string;
  mappedCanonicalField?: string;
}

export interface CustomTemplateRecord {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  section: string;
  targetModule: string | null;
  category: string | null;
  currentVersion: number;
  isArchived: boolean;
  archivedAt: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  fields: CustomTemplateFieldDef[];
}

function makeStableFieldKey(label: string, used: Set<string>): string {
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28) || 'field';
  let candidate = `fld_${slug}`;
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  candidate = `fld_${slug}_${randomBytes(3).toString('hex')}`;
  used.add(candidate);
  return candidate;
}

export function normalizeCustomTemplateFields(
  rawFields: CustomTemplateInputField[],
): CustomTemplateFieldDef[] {
  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    throw new BadRequestException(
      'A custom template must include at least one field.',
    );
  }
  if (rawFields.length > 80) {
    throw new BadRequestException(
      'A custom template can contain at most 80 fields.',
    );
  }

  const usedKeys = new Set<string>();
  const normalized: CustomTemplateFieldDef[] = [];

  for (let i = 0; i < rawFields.length; i++) {
    const f = rawFields[i];
    const label = String(f?.label || '').trim();
    if (!label) {
      throw new BadRequestException(`Field #${i + 1} is missing a label.`);
    }
    const type = String(f?.type || '').trim() as CustomFieldType;
    if (!VALID_FIELD_TYPE_SET.has(type)) {
      throw new BadRequestException(
        `Unsupported field type "${String(f?.type || '')}" on field "${label}".`,
      );
    }

    let fieldKey = String(f?.fieldKey || '')
      .trim()
      .replace(/[^a-zA-Z0-9_]/g, '_');
    if (!fieldKey || usedKeys.has(fieldKey)) {
      fieldKey = makeStableFieldKey(label, usedKeys);
    } else {
      usedKeys.add(fieldKey);
    }

    const options = Array.isArray(f.options)
      ? [
          ...new Set(
            f.options.map((o) => String(o || '').trim()).filter(Boolean),
          ),
        ]
      : undefined;

    if (
      (type === 'dropdown' || type === 'multi_select') &&
      (!options || options.length === 0)
    ) {
      throw new BadRequestException(
        `Field "${label}" (${type}) requires at least one dropdown option.`,
      );
    }

    const validation: CustomFieldValidationRule | undefined =
      f.validation && typeof f.validation === 'object'
        ? {
            ...(Number.isFinite(Number(f.validation.min))
              ? { min: Number(f.validation.min) }
              : {}),
            ...(Number.isFinite(Number(f.validation.max))
              ? { max: Number(f.validation.max) }
              : {}),
            ...(Number.isFinite(Number(f.validation.minLength))
              ? { minLength: Number(f.validation.minLength) }
              : {}),
            ...(Number.isFinite(Number(f.validation.maxLength))
              ? { maxLength: Number(f.validation.maxLength) }
              : {}),
            ...(typeof f.validation.pattern === 'string' &&
            f.validation.pattern.trim()
              ? { pattern: f.validation.pattern.trim().slice(0, 120) }
              : {}),
          }
        : undefined;

    normalized.push({
      fieldKey,
      label: label.slice(0, 100),
      type,
      required: Boolean(f.required),
      order: Number.isFinite(Number(f.order)) ? Number(f.order) : i,
      ...(f.defaultValue !== undefined ? { defaultValue: f.defaultValue } : {}),
      ...(validation && Object.keys(validation).length > 0
        ? { validation }
        : {}),
      ...(options ? { options } : {}),
      ...(f.description
        ? { description: String(f.description).trim().slice(0, 300) }
        : {}),
      ...(f.exampleValue
        ? { exampleValue: String(f.exampleValue).trim().slice(0, 200) }
        : {}),
      ...(f.mappedCanonicalField
        ? {
            mappedCanonicalField: String(f.mappedCanonicalField)
              .trim()
              .slice(0, 64),
          }
        : {}),
    });
  }

  return normalized.sort((a, b) => a.order - b.order);
}

export function validateCustomRecordValues(
  fields: readonly CustomTemplateFieldDef[],
  rawValues: Record<string, unknown>,
): {
  values: Record<string, unknown>;
  errors: string[];
} {
  const values: Record<string, unknown> = {};
  const errors: string[] = [];

  for (const field of fields) {
    const raw = rawValues[field.fieldKey];
    const empty =
      raw === undefined ||
      raw === null ||
      (typeof raw === 'string' && raw.trim() === '') ||
      (Array.isArray(raw) && raw.length === 0);

    if (empty) {
      if (field.required) {
        errors.push(`"${field.label}" is required.`);
      }
      if (field.defaultValue !== undefined && !field.required) {
        values[field.fieldKey] = field.defaultValue;
      }
      continue;
    }

    switch (field.type) {
      case 'integer': {
        const n = Number(String(raw).replace(/,/g, '').trim());
        if (!Number.isInteger(n)) {
          errors.push(`"${field.label}" must be a whole integer.`);
          continue;
        }
        if (field.validation?.min !== undefined && n < field.validation.min) {
          errors.push(`"${field.label}" must be >= ${field.validation.min}.`);
          continue;
        }
        if (field.validation?.max !== undefined && n > field.validation.max) {
          errors.push(`"${field.label}" must be <= ${field.validation.max}.`);
          continue;
        }
        values[field.fieldKey] = n;
        break;
      }
      case 'decimal': {
        const n = Number(String(raw).replace(/,/g, '').trim());
        if (!Number.isFinite(n)) {
          errors.push(`"${field.label}" must be a valid decimal number.`);
          continue;
        }
        if (field.validation?.min !== undefined && n < field.validation.min) {
          errors.push(`"${field.label}" must be >= ${field.validation.min}.`);
          continue;
        }
        if (field.validation?.max !== undefined && n > field.validation.max) {
          errors.push(`"${field.label}" must be <= ${field.validation.max}.`);
          continue;
        }
        values[field.fieldKey] = n;
        break;
      }
      case 'currency': {
        const parsed = normalizeMonetaryValue(raw);
        if (parsed.error || parsed.valueInr === null) {
          errors.push(parsed.error || `"${field.label}" must be a valid currency amount.`);
          continue;
        }
        values[field.fieldKey] = parsed.valueInr;
        break;
      }
      case 'percentage': {
        const n = Number(String(raw).replace(/%/g, '').trim());
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          errors.push(`"${field.label}" must be a percentage between 0 and 100.`);
          continue;
        }
        values[field.fieldKey] = n;
        break;
      }
      case 'date': {
        const parsed = normalizeOfficeDate(raw);
        if (parsed.error || !parsed.value) {
          errors.push(parsed.error || `"${field.label}" must be a valid date.`);
          continue;
        }
        values[field.fieldKey] = parsed.value;
        break;
      }
      case 'datetime': {
        const ts = Date.parse(String(raw).trim());
        if (Number.isNaN(ts)) {
          errors.push(`"${field.label}" must be a valid date and time.`);
          continue;
        }
        values[field.fieldKey] = new Date(ts).toISOString();
        break;
      }
      case 'boolean': {
        const s = String(raw).trim().toLowerCase();
        if (raw === true || s === 'true' || s === 'yes' || s === '1') {
          values[field.fieldKey] = true;
        } else if (raw === false || s === 'false' || s === 'no' || s === '0') {
          values[field.fieldKey] = false;
        } else {
          errors.push(`"${field.label}" must be Yes or No.`);
        }
        break;
      }
      case 'email': {
        const s = String(raw).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
          errors.push(`"${field.label}" must be a valid email address.`);
          continue;
        }
        values[field.fieldKey] = s;
        break;
      }
      case 'phone': {
        const digits = String(raw).replace(/[\s()+-]/g, '');
        if (!/^\d{10,15}$/.test(digits)) {
          errors.push(`"${field.label}" must be a valid phone number.`);
          continue;
        }
        values[field.fieldKey] = digits;
        break;
      }
      case 'url': {
        const s = String(raw).trim();
        try {
          const u = new URL(s);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            errors.push(`"${field.label}" must start with http:// or https://.`);
            continue;
          }
          values[field.fieldKey] = s;
        } catch {
          errors.push(`"${field.label}" must be a valid URL.`);
        }
        break;
      }
      case 'dropdown': {
        const s = String(raw).trim();
        if (field.options?.length && !field.options.includes(s)) {
          errors.push(`"${field.label}" must be one of: ${field.options.join(', ')}.`);
          continue;
        }
        values[field.fieldKey] = s;
        break;
      }
      case 'multi_select': {
        const arr = Array.isArray(raw)
          ? raw.map((x) => String(x || '').trim()).filter(Boolean)
          : String(raw)
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean);
        if (
          field.options?.length &&
          arr.some((item) => !field.options!.includes(item))
        ) {
          errors.push(
            `"${field.label}" contains an option not in: ${field.options.join(', ')}.`,
          );
          continue;
        }
        values[field.fieldKey] = [...new Set(arr)];
        break;
      }
      default: {
        const s = String(raw).trim();
        if (
          field.validation?.minLength !== undefined &&
          s.length < field.validation.minLength
        ) {
          errors.push(
            `"${field.label}" must be at least ${field.validation.minLength} characters.`,
          );
          continue;
        }
        if (
          field.validation?.maxLength !== undefined &&
          s.length > field.validation.maxLength
        ) {
          errors.push(
            `"${field.label}" must be at most ${field.validation.maxLength} characters.`,
          );
          continue;
        }
        values[field.fieldKey] = s;
      }
    }
  }

  // Preserve any extra historical keys already stored on the record
  for (const [k, v] of Object.entries(rawValues)) {
    if (!(k in values) && v !== undefined && v !== '') {
      values[k] = v;
    }
  }

  return { values, errors };
}

export async function generateCustomTemplateWorkbook(params: {
  name: string;
  description: string;
  section: string;
  versionNumber: number;
  fields: readonly CustomTemplateFieldDef[];
}): Promise<{ filename: string; buffer: Buffer }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'JanaVignanam MP Office';

  const sheet = workbook.addWorksheet(
    params.name.replace(/[*?:\\/[\]]/g, ' ').trim().slice(0, 28) || 'Template',
    { views: [{ state: 'frozen', ySplit: 1 }] },
  );

  sheet.columns = params.fields.map((f) => ({
    header: sanitizeExportCell(f.required ? `${f.label} *` : f.label),
    key: f.fieldKey,
    width: Math.min(42, Math.max(18, f.label.length + 6)),
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FF0F172A' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };
  headerRow.height = 24;

  const sampleRow: Record<string, string | number> = {};
  params.fields.forEach((f, idx) => {
    const colLetter = sheet.getColumn(idx + 1).letter;
    if (f.type === 'date') {
      sheet.getColumn(idx + 1).numFmt = 'dd-mm-yyyy';
      sampleRow[f.fieldKey] = f.exampleValue || '31-03-2026';
    } else if (f.type === 'currency') {
      sheet.getColumn(idx + 1).numFmt = '#,##0.00';
      sampleRow[f.fieldKey] = f.exampleValue || '250000';
    } else if (f.type === 'integer') {
      sheet.getColumn(idx + 1).numFmt = '#,##0';
      sampleRow[f.fieldKey] = f.exampleValue || '10';
    } else if (f.type === 'decimal') {
      sheet.getColumn(idx + 1).numFmt = '#,##0.00';
      sampleRow[f.fieldKey] = f.exampleValue || '12.50';
    } else if (f.type === 'percentage') {
      sheet.getColumn(idx + 1).numFmt = '0.00';
      sampleRow[f.fieldKey] = f.exampleValue || '75';
    } else if (f.type === 'boolean') {
      sampleRow[f.fieldKey] = f.exampleValue || 'Yes';
      for (let r = 2; r <= 200; r++) {
        sheet.getCell(`${colLetter}${r}`).dataValidation = {
          type: 'list',
          allowBlank: !f.required,
          formulae: ['"Yes,No"'],
        };
      }
    } else if (f.type === 'dropdown' && f.options?.length) {
      sampleRow[f.fieldKey] = f.exampleValue || f.options[0];
      const listFormula = `"${f.options.join(',').replace(/"/g, '').slice(0, 240)}"`;
      for (let r = 2; r <= 200; r++) {
        sheet.getCell(`${colLetter}${r}`).dataValidation = {
          type: 'list',
          allowBlank: !f.required,
          formulae: [listFormula],
        };
      }
    } else {
      sampleRow[f.fieldKey] =
        f.exampleValue ||
        (f.defaultValue !== undefined ? String(f.defaultValue) : '');
    }
  });

  const ex = sheet.addRow(sampleRow);
  ex.font = { italic: true, color: { argb: 'FF64748B' } };

  const guide = workbook.addWorksheet('Instructions');
  guide.getColumn(1).width = 36;
  guide.getColumn(2).width = 20;
  guide.getColumn(3).width = 14;
  guide.getColumn(4).width = 50;
  guide.addRow([
    `${params.name} (v${params.versionNumber})`,
    '',
    '',
    params.description || '',
  ]).font = { bold: true, size: 12 };
  guide.addRow(['Field Label', 'Type', 'Required', 'Description / Example']).font = {
    bold: true,
  };
  for (const f of params.fields) {
    guide.addRow([
      f.label,
      f.type,
      f.required ? 'Yes' : 'No',
      [f.description, f.exampleValue ? `Example: ${f.exampleValue}` : '']
        .filter(Boolean)
        .join(' — '),
    ]);
  }
  guide.addRow([]);
  guide.addRow([
    'Note: Using this template is optional. Existing office documents in any format are also accepted.',
  ]);

  const slug =
    params.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'custom_template';
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { filename: `${slug}_v${params.versionNumber}.xlsx`, buffer };
}
