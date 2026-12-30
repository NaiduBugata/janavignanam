import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import ExcelJS from 'exceljs';
import {
  getDefaultLocationHierarchy,
  normalizePlaceKey,
  samePlaceName,
} from '../iam/iam-locations';
import {
  CATEGORY_MAP,
  CONFIDENTIALITY_LEVELS,
  PROJECT_STATUSES,
  getCategoryOrThrow,
  getSectionOrThrow,
  type OfficeCategoryDefinition,
  type OfficeFieldDefinition,
  type OfficeSectionId,
} from './office-data.catalog';

export const MAX_OFFICE_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_SPREADSHEET_ROWS = 10000;

export interface ParsedWorksheet {
  name: string;
  rowCount: number;
  headerRowIndex: number;
  headers: string[];
  rows: Array<{ rowNumber: number; cells: string[] }>;
}

export interface ParsedSpreadsheet {
  fileType: 'xlsx' | 'xls' | 'csv';
  worksheets: ParsedWorksheet[];
}

export interface NormalizedMonetaryResult {
  valueInr: number | null;
  originalRaw: string | null;
  originalUnit: 'rupees' | 'lakhs' | 'crores' | null;
  error?: string;
}

export interface StagedRowResult {
  rowIndex: number;
  rowNumber: number;
  worksheetName: string;
  rawRow: Record<string, string>;
  normalized: Record<string, unknown>;
  status: 'valid' | 'invalid' | 'duplicate' | 'conflict' | 'unmapped_location';
  errors: string[];
  warnings: string[];
  locationMatched: boolean;
  fingerprint: string;
  existingRecordId?: string;
  conflictingFields?: Array<{
    field: string;
    label: string;
    existingValue: unknown;
    incomingValue: unknown;
  }>;
  excluded?: boolean;
}

const EXECUTABLE_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'sh',
  'ps1',
  'msi',
  'dll',
  'com',
  'scr',
  'vbs',
  'js',
  'mjs',
  'cjs',
  'jar',
  'php',
  'py',
  'pl',
]);

export function safeFileName(name: string): string {
  const base = (name || 'file').split(/[\\/]/).pop() || 'file';
  const cleaned = base
    .replace(/[\u0000-\u001f"<>:|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'file').slice(0, 150);
}

export function sha256Buffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function fileExt(name: string): string {
  const parts = (name || '').split('.');
  return parts.length > 1 ? (parts.pop() || '').toLowerCase() : '';
}

function hasExecutableMagic(buffer: Buffer): boolean {
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return true; // MZ / PE executable
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return true; // ELF executable
  }
  const headText = buffer.subarray(0, 64).toString('utf8').trimStart();
  if (headText.startsWith('#!/')) return true;
  return false;
}

export function validateSpreadsheetUpload(
  filename: string,
  buffer: Buffer,
  size: number,
): { ext: 'xlsx' | 'xls' | 'csv'; mimeType: string } {
  if (!buffer || !buffer.length) {
    throw new BadRequestException('Uploaded spreadsheet file is empty.');
  }
  if (size > MAX_OFFICE_UPLOAD_BYTES) {
    throw new BadRequestException('Spreadsheet exceeds maximum 15 MB limit.');
  }
  const ext = fileExt(filename);
  if (EXECUTABLE_EXTENSIONS.has(ext) || hasExecutableMagic(buffer)) {
    throw new BadRequestException('Executable files are not permitted.');
  }
  const head = buffer.subarray(0, 8);
  if (ext === 'xlsx') {
    const isZip =
      head[0] === 0x50 &&
      head[1] === 0x4b &&
      head[2] === 0x03 &&
      head[3] === 0x04;
    if (!isZip) {
      throw new BadRequestException('The file is not a valid .xlsx workbook.');
    }
    return {
      ext: 'xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
  if (ext === 'xls') {
    const isOle = head.equals(
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    );
    const preview = buffer.subarray(0, 1024).toString('utf8').toLowerCase();
    const isHtmlOrXmlOrText =
      preview.includes('<html') ||
      preview.includes('<table') ||
      preview.includes('<?xml') ||
      !buffer.subarray(0, 512).includes(0x00);
    if (!isOle && !isHtmlOrXmlOrText) {
      throw new BadRequestException('The file is not a valid .xls workbook.');
    }
    return { ext: 'xls', mimeType: 'application/vnd.ms-excel' };
  }
  if (ext === 'csv') {
    if (buffer.subarray(0, 1024).includes(0x00)) {
      throw new BadRequestException('The file is not a valid UTF-8 CSV file.');
    }
    return { ext: 'csv', mimeType: 'text/csv' };
  }
  throw new BadRequestException(
    'Only .xlsx, .xls, and .csv spreadsheets are supported.',
  );
}

export function validateDocumentUpload(
  filename: string,
  buffer: Buffer,
  size: number,
): {
  ext: 'pdf' | 'docx' | 'jpg' | 'jpeg' | 'png';
  fileType: 'pdf' | 'docx' | 'image';
  mimeType: string;
} {
  if (!buffer || !buffer.length) {
    throw new BadRequestException('Uploaded document file is empty.');
  }
  if (size > MAX_OFFICE_UPLOAD_BYTES) {
    throw new BadRequestException('Document exceeds maximum 15 MB limit.');
  }
  const ext = fileExt(filename);
  if (EXECUTABLE_EXTENSIONS.has(ext) || hasExecutableMagic(buffer)) {
    throw new BadRequestException('Executable files are not permitted.');
  }
  const head = buffer.subarray(0, 8);
  if (ext === 'pdf') {
    if (head.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('The file is not a valid PDF document.');
    }
    return { ext: 'pdf', fileType: 'pdf', mimeType: 'application/pdf' };
  }
  if (ext === 'docx') {
    const isZip =
      head[0] === 0x50 &&
      head[1] === 0x4b &&
      head[2] === 0x03 &&
      head[3] === 0x04;
    if (!isZip) {
      throw new BadRequestException('The file is not a valid .docx document.');
    }
    return {
      ext: 'docx',
      fileType: 'docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }
  if (ext === 'jpg' || ext === 'jpeg') {
    const isJpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    if (!isJpg) {
      throw new BadRequestException('The file is not a valid JPEG image.');
    }
    return { ext, fileType: 'image', mimeType: 'image/jpeg' };
  }
  if (ext === 'png') {
    const isPng =
      head[0] === 0x89 &&
      head[1] === 0x50 &&
      head[2] === 0x4e &&
      head[3] === 0x47;
    if (!isPng) {
      throw new BadRequestException('The file is not a valid PNG image.');
    }
    return { ext: 'png', fileType: 'image', mimeType: 'image/png' };
  }
  throw new BadRequestException(
    'Only PDF, DOCX, JPG, and PNG files are supported.',
  );
}

export type FlexibleUploadFileType =
  | 'xlsx'
  | 'xls'
  | 'csv'
  | 'pdf'
  | 'docx'
  | 'doc'
  | 'image';

export interface FlexibleWorksheetTable {
  tableIndex: number;
  title?: string;
  headerRowNumber: number;
  headers: string[];
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
}

export interface FlexibleWorksheetPreview {
  name: string;
  headerRowIndex: number;
  headers: string[];
  totalRows: number;
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
  tables: FlexibleWorksheetTable[];
}

export interface FlexibleSpreadsheetExtraction {
  fileType: 'xlsx' | 'xls' | 'csv';
  status: 'completed' | 'partial' | 'failed';
  errorMessage?: string;
  worksheets: FlexibleWorksheetPreview[];
  extractedText: string;
}

export function validateFlexibleUpload(
  filename: string,
  buffer: Buffer,
  size: number,
): {
  ext: string;
  fileType: FlexibleUploadFileType;
  mimeType: string;
} {
  if (!buffer || !buffer.length) {
    throw new BadRequestException('Uploaded file is empty.');
  }
  if (size > MAX_OFFICE_UPLOAD_BYTES) {
    throw new BadRequestException('File exceeds maximum 15 MB limit.');
  }
  const ext = fileExt(filename);
  if (EXECUTABLE_EXTENSIONS.has(ext) || hasExecutableMagic(buffer)) {
    throw new BadRequestException('Executable files are not permitted.');
  }
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
    const res = validateSpreadsheetUpload(filename, buffer, size);
    return { ext: res.ext, fileType: res.ext, mimeType: res.mimeType };
  }
  if (ext === 'doc') {
    const head = buffer.subarray(0, 16);
    const isOle = head
      .subarray(0, 8)
      .equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
    const headStr = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
    const isRtfOrMarkup =
      headStr.startsWith('{\\rtf') ||
      headStr.includes('<html') ||
      headStr.includes('<?xml') ||
      !buffer.subarray(0, 512).includes(0x00);
    if (!isOle && !isRtfOrMarkup) {
      throw new BadRequestException('The file is not a valid .doc document.');
    }
    return { ext: 'doc', fileType: 'doc', mimeType: 'application/msword' };
  }
  if (
    ext === 'pdf' ||
    ext === 'docx' ||
    ext === 'jpg' ||
    ext === 'jpeg' ||
    ext === 'png'
  ) {
    return validateDocumentUpload(filename, buffer, size);
  }
  throw new BadRequestException(
    'Unsupported file format. Allowed formats: XLSX, XLS, CSV, PDF, DOCX, DOC, JPG, JPEG, PNG.',
  );
}

function cleanCell(raw: unknown): string {
  if (raw == null) return '';
  return String(raw)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\r\n/g, '\n')
    .trim();
}

function excelCellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (value instanceof Date) {
    const minutes =
      Math.round(
        (((value.getTime() % 86400000) + 86400000) % 86400000) / 60000,
      ) % 1440;
    if (value.getUTCFullYear() < 1901) {
      const h = String(Math.floor(minutes / 60)).padStart(2, '0');
      const m = String(minutes % 60).padStart(2, '0');
      return `${h}:${m}`;
    }
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join('');
    }
    // Never execute formulas; read cached result or text only.
    if ('result' in value) return excelCellText(value.result);
    if ('text' in value) return String(value.text ?? '');
    if ('error' in value) return '';
  }
  return String(value);
}

export function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/)[0] || '';
  const delimiter =
    (firstLine.match(/\t/g)?.length || 0) >
    (firstLine.match(/,/g)?.length || 0)
      ? '\t'
      : ',';
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      currentRow.push(cleanCell(currentCell));
      currentCell = '';
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      currentRow.push(cleanCell(currentCell));
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      continue;
    }
    currentCell += ch;
  }
  currentRow.push(cleanCell(currentCell));
  if (currentRow.some((c) => c !== '')) rows.push(currentRow);
  return rows;
}

function detectHeaderRowIndex(rows: string[][]): number {
  const maxCheck = Math.min(rows.length, 15);
  let bestIndex = 0;
  let bestScore = -1;
  for (let i = 0; i < maxCheck; i++) {
    const row = rows[i];
    const nonEmpty = row.filter((c) => c.trim().length > 0);
    if (nonEmpty.length < 2) continue;
    const textCells = nonEmpty.filter(
      (c) =>
        c.length <= 60 &&
        !/^\d+(?:\.\d+)?$/.test(c) &&
        !normalizeOfficeDate(c).value,
    );
    const score = textCells.length * 2 - (nonEmpty.length - textCells.length);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function buildWorksheetFromMatrix(
  name: string,
  matrix: Array<{ rowNumber: number; cells: string[] }>,
  headerRowIndexOverride?: number,
): ParsedWorksheet {
  if (!matrix.length) {
    return {
      name,
      rowCount: 0,
      headerRowIndex: 0,
      headers: [],
      rows: [],
    };
  }
  const detectedIndex =
    headerRowIndexOverride !== undefined &&
    headerRowIndexOverride >= 0 &&
    headerRowIndexOverride < matrix.length
      ? headerRowIndexOverride
      : detectHeaderRowIndex(matrix.map((m) => m.cells));
  const rawHeaders = matrix[detectedIndex]?.cells || [];
  const seenHeaders = new Map<string, number>();
  const headers = rawHeaders.map((h, idx) => {
    const base = cleanCell(h) || `Column_${idx + 1}`;
    const count = (seenHeaders.get(base) || 0) + 1;
    seenHeaders.set(base, count);
    return count > 1 ? `${base} (${count})` : base;
  });
  const dataRows = matrix
    .slice(detectedIndex + 1)
    .filter((r) => r.cells.some((c) => cleanCell(c) !== ''));

  return {
    name,
    rowCount: dataRows.length,
    headerRowIndex: detectedIndex,
    headers,
    rows: dataRows,
  };
}

export async function parseSpreadsheetBuffer(
  ext: 'xlsx' | 'xls' | 'csv',
  buffer: Buffer,
  headerRowIndexOverride?: number,
): Promise<ParsedSpreadsheet> {
  if (ext === 'csv') {
    const matrix = parseCsvMatrix(buffer.toString('utf8'));
    if (matrix.length > MAX_SPREADSHEET_ROWS) {
      throw new BadRequestException(
        `CSV exceeds maximum ${MAX_SPREADSHEET_ROWS} rows.`,
      );
    }
    const indexed = matrix.map((cells, i) => ({ rowNumber: i + 1, cells }));
    return {
      fileType: 'csv',
      worksheets: [
        buildWorksheetFromMatrix('CSV', indexed, headerRowIndexOverride),
      ],
    };
  }

  if (ext === 'xls') {
    const rawText = buffer.toString('utf8');
    const lower = rawText.toLowerCase();
    if (lower.includes('<table') || lower.includes('<tr')) {
      const $ = load(rawText);
      const worksheets: ParsedWorksheet[] = [];
      $('table').each((tableIdx, table) => {
        const matrix: Array<{ rowNumber: number; cells: string[] }> = [];
        $(table)
          .find('tr')
          .each((rIdx, tr) => {
            const cells = $(tr)
              .find('th, td')
              .map((_, cell) => cleanCell($(cell).text()))
              .get();
            if (cells.some(Boolean)) {
              matrix.push({ rowNumber: rIdx + 1, cells });
            }
          });
        if (matrix.length) {
          worksheets.push(
            buildWorksheetFromMatrix(
              `Table_${tableIdx + 1}`,
              matrix,
              headerRowIndexOverride,
            ),
          );
        }
      });
      if (worksheets.length) return { fileType: 'xls', worksheets };
    }
    if (lower.includes('<workbook') && lower.includes('<worksheet')) {
      const $ = load(rawText, { xml: true });
      const worksheets: ParsedWorksheet[] = [];
      $('Worksheet, ss\\:Worksheet').each((idx, ws) => {
        const wsName =
          $(ws).attr('ss:Name') || $(ws).attr('Name') || `Sheet_${idx + 1}`;
        const matrix: Array<{ rowNumber: number; cells: string[] }> = [];
        $(ws)
          .find('Row, ss\\:Row')
          .each((rIdx, rowEl) => {
            const cells = $(rowEl)
              .find('Cell, ss\\:Cell')
              .map((_, cell) => cleanCell($(cell).text()))
              .get();
            if (cells.some(Boolean)) {
              matrix.push({ rowNumber: rIdx + 1, cells });
            }
          });
        worksheets.push(
          buildWorksheetFromMatrix(wsName, matrix, headerRowIndexOverride),
        );
      });
      if (worksheets.length) return { fileType: 'xls', worksheets };
    }
    if (!buffer.subarray(0, 512).includes(0x00)) {
      const matrix = parseCsvMatrix(rawText);
      const indexed = matrix.map((cells, i) => ({ rowNumber: i + 1, cells }));
      return {
        fileType: 'xls',
        worksheets: [
          buildWorksheetFromMatrix('Sheet1', indexed, headerRowIndexOverride),
        ],
      };
    }
    throw new BadRequestException(
      'Legacy binary .xls (BIFF8) files must be saved as .xlsx or .csv before importing.',
    );
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const worksheets: ParsedWorksheet[] = [];
  let totalRows = 0;

  for (const sheet of workbook.worksheets) {
    if (sheet.state === 'hidden' || sheet.state === 'veryHidden') continue;
    const matrix: Array<{ rowNumber: number; cells: string[] }> = [];
    const maxCols = Math.max(sheet.columnCount || 1, 1);
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: string[] = [];
      const rowCols = Math.max(row.cellCount || 1, maxCols);
      for (let col = 1; col <= rowCols; col++) {
        cells.push(cleanCell(excelCellText(row.getCell(col).value)));
      }
      if (cells.some((c) => c !== '')) {
        matrix.push({ rowNumber, cells });
      }
    });
    totalRows += matrix.length;
    if (totalRows > MAX_SPREADSHEET_ROWS) {
      throw new BadRequestException(
        `Workbook exceeds maximum ${MAX_SPREADSHEET_ROWS} rows.`,
      );
    }
    worksheets.push(
      buildWorksheetFromMatrix(sheet.name, matrix, headerRowIndexOverride),
    );
  }

  if (!worksheets.length) {
    throw new BadRequestException('No readable worksheets found in workbook.');
  }
  return { fileType: 'xlsx', worksheets };
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 100) year += year >= 50 ? 1900 : 2000;
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

export function normalizeOfficeDate(raw: unknown): {
  value: string | null;
  error?: string;
} {
  if (raw == null) return { value: null };
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { value: null, error: 'Invalid date' };
    return { value: raw.toISOString().slice(0, 10) };
  }
  const text = cleanCell(raw).replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
  if (!text || /^(na|n\/a|-|--|nil)$/i.test(text)) return { value: null };

  // YYYY-MM-DD
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  if (m) {
    const iso = validIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    return iso ? { value: iso } : { value: null, error: `Invalid date "${text}"` };
  }
  // DD-MM-YYYY or DD/MM/YYYY
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(text);
  if (m) {
    const iso = validIsoDate(Number(m[3]), Number(m[2]), Number(m[1]));
    return iso ? { value: iso } : { value: null, error: `Invalid date "${text}"` };
  }
  // DD MMM YYYY
  m = /^(\d{1,2})[-/ ]?([a-z]{3,9})\.?[-/ ,]*(\d{2}|\d{4})$/i.exec(text);
  if (m) {
    const mon = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mon) {
      const iso = validIsoDate(Number(m[3]), mon, Number(m[1]));
      return iso ? { value: iso } : { value: null, error: `Invalid date "${text}"` };
    }
  }
  // Excel serial date
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const serial = Math.floor(Number(text));
    if (serial > 15000 && serial < 90000) {
      const iso = new Date(Date.UTC(1899, 11, 30) + serial * 86400000)
        .toISOString()
        .slice(0, 10);
      return { value: iso };
    }
  }
  return { value: null, error: `Unrecognized date "${text.slice(0, 40)}"` };
}

/**
 * Normalizes Indian financial values while strictly distinguishing missing values (null)
 * from explicit zero values (0) and preserving the original printed unit (rupees/lakhs/crores).
 */
export function normalizeMonetaryValue(
  raw: unknown,
  defaultUnit?: unknown,
): NormalizedMonetaryResult {
  if (raw === null || raw === undefined) {
    return { valueInr: null, originalRaw: null, originalUnit: null };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        valueInr: null,
        originalRaw: String(raw),
        originalUnit: null,
        error: 'Non-finite monetary value',
      };
    }
    const unit = normalizeUnit(defaultUnit) || 'rupees';
    const mult = unit === 'crores' ? 10000000 : unit === 'lakhs' ? 100000 : 1;
    return {
      valueInr: Math.round(raw * mult * 100) / 100,
      originalRaw: String(raw),
      originalUnit: unit,
    };
  }
  const text = cleanCell(raw);
  if (!text || /^(na|n\/a|nil|none|-|--|\s*)$/i.test(text)) {
    return { valueInr: null, originalRaw: null, originalUnit: null };
  }

  const lower = text.toLowerCase();
  let detectedUnit: 'rupees' | 'lakhs' | 'crores' | null = null;
  if (/\b(crores?|cr\.?)\b/i.test(lower)) detectedUnit = 'crores';
  else if (/\b(lakhs?|lacs?|l)\b/i.test(lower)) detectedUnit = 'lakhs';
  else if (/(₹|\brs\.?|\binr\b|rupees?)/i.test(lower)) detectedUnit = 'rupees';

  const unit = detectedUnit || normalizeUnit(defaultUnit) || 'rupees';
  const stripped = text
    .replace(/(₹|rs\.?|inr|rupees?|crores?|cr\.?|lakhs?|lacs?|\b[l]\b|,|\s)/gi, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(stripped)) {
    return {
      valueInr: null,
      originalRaw: text,
      originalUnit: unit,
      error: `Invalid monetary value "${text.slice(0, 40)}"`,
    };
  }
  const parsed = Number(stripped);
  if (!Number.isFinite(parsed)) {
    return {
      valueInr: null,
      originalRaw: text,
      originalUnit: unit,
      error: `Invalid monetary value "${text.slice(0, 40)}"`,
    };
  }
  const multiplier =
    unit === 'crores' ? 10000000 : unit === 'lakhs' ? 100000 : 1;
  return {
    valueInr: Math.round(parsed * multiplier * 100) / 100,
    originalRaw: text,
    originalUnit: unit,
  };
}

function normalizeUnit(
  raw: unknown,
): 'rupees' | 'lakhs' | 'crores' | null {
  const s = cleanCell(raw).toLowerCase();
  if (s === 'crore' || s === 'crores' || s === 'cr') return 'crores';
  if (s === 'lakh' || s === 'lakhs' || s === 'lac' || s === 'lacs') {
    return 'lakhs';
  }
  if (s === 'rupee' || s === 'rupees' || s === 'rs' || s === 'inr') {
    return 'rupees';
  }
  return null;
}

export function normalizeIntegerValue(raw: unknown): {
  value: number | null;
  error?: string;
} {
  if (raw === null || raw === undefined) return { value: null };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { value: null, error: 'Invalid number' };
    return { value: Math.round(raw) };
  }
  const text = cleanCell(raw);
  if (!text || /^(na|n\/a|nil|-|--)$/i.test(text)) return { value: null };
  const cleaned = text.replace(/,/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
    return { value: null, error: `Invalid numeric value "${text.slice(0, 40)}"` };
  }
  return { value: Math.round(Number(cleaned)) };
}

export function normalizePercentageValue(raw: unknown): {
  value: number | null;
  error?: string;
} {
  if (raw === null || raw === undefined) return { value: null };
  const text = cleanCell(raw).replace(/%/g, '').replace(/,/g, '');
  if (!text || /^(na|n\/a|nil|-|--)$/i.test(text)) return { value: null };
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return {
      value: null,
      error: `Percentage must be between 0 and 100 (got "${text.slice(0, 20)}")`,
    };
  }
  return { value: Math.round(num * 100) / 100 };
}

function normalizeToken(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function suggestColumnMapping(
  headers: string[],
  sectionId: OfficeSectionId,
): Record<string, string> {
  const section = getSectionOrThrow(sectionId);
  const mapping: Record<string, string> = {};
  const usedFields = new Set<string>();

  for (const header of headers) {
    const normHeader = normalizeToken(header);
    if (!normHeader) continue;

    let bestField: OfficeFieldDefinition | null = null;
    let bestScore = 0;

    for (const field of section.fields) {
      if (usedFields.has(field.key)) continue;
      const candidates = [
        normalizeToken(field.key),
        normalizeToken(field.label),
        ...(field.columnAliases || []).map(normalizeToken),
      ];
      for (const cand of candidates) {
        if (!cand) continue;
        if (normHeader === cand) {
          bestField = field;
          bestScore = 100;
          break;
        }
        if (
          bestScore < 70 &&
          (normHeader.includes(cand) || cand.includes(normHeader))
        ) {
          bestField = field;
          bestScore = 70;
        }
      }
      if (bestScore === 100) break;
    }

    if (bestField && bestScore >= 70) {
      mapping[header] = bestField.key;
      usedFields.add(bestField.key);
    }
  }
  return mapping;
}

export function matchHierarchyLocation(record: Record<string, unknown>): {
  matched: boolean;
  canonicalAssembly?: string;
  canonicalMandal?: string;
  canonicalVillage?: string;
} {
  const hierarchy = getDefaultLocationHierarchy();
  const ac = cleanCell(record.assemblyConstituency);
  const mandal = cleanCell(record.mandalOrMunicipality);
  const village = cleanCell(record.villageOrGp);
  const pc = cleanCell(record.parliamentaryConstituency);
  const state = cleanCell(record.state);

  // Records legitimately scoped at PC or State level do not need a village.
  if (!ac && !mandal && !village) {
    return { matched: Boolean(pc || state || record.district) };
  }

  let matchedAcNode = ac
    ? hierarchy.constituencies.find((c) => samePlaceName(c.name, ac))
    : undefined;
  let matchedMandalNode = mandal
    ? (matchedAcNode
        ? matchedAcNode.mandals
        : hierarchy.constituencies.flatMap((c) => c.mandals)
      ).find((m) => samePlaceName(m.name, mandal))
    : undefined;

  if (!matchedAcNode && matchedMandalNode) {
    matchedAcNode = hierarchy.constituencies.find((c) =>
      samePlaceName(c.name, matchedMandalNode!.constituency),
    );
  }

  const matchedVillage = village
    ? (matchedMandalNode
        ? matchedMandalNode.villages
        : (matchedAcNode?.mandals || []).flatMap((m) => m.villages)
      ).find((v) => samePlaceName(v, village))
    : undefined;

  // Never auto-merge ambiguous names; only flag matched when exact canonical hierarchy resolves.
  const acOk = !ac || Boolean(matchedAcNode);
  const mandalOk = !mandal || Boolean(matchedMandalNode);
  const villageOk = !village || Boolean(matchedVillage);

  return {
    matched: acOk && mandalOk && villageOk,
    canonicalAssembly: matchedAcNode?.name,
    canonicalMandal: matchedMandalNode?.name,
    canonicalVillage: matchedVillage,
  };
}

export function computeRecordFingerprint(
  category: OfficeCategoryDefinition,
  record: Record<string, unknown>,
): string {
  const parts = category.identityFields.map((fieldKey) => {
    const val = record[fieldKey];
    return normalizePlaceKey(val == null ? '' : String(val));
  });
  return createHash('sha256')
    .update(`${category.id}|${parts.join('|')}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
}

export function normalizeAndValidateRecord(params: {
  sectionId: OfficeSectionId;
  categoryId: string;
  input: Record<string, unknown>;
  defaultLocation?: Record<string, unknown>;
  isDraft?: boolean;
  preserveExistingInrNumbers?: boolean;
}): {
  normalized: Record<string, unknown>;
  errors: string[];
  warnings: string[];
  locationMatched: boolean;
  fingerprint: string;
} {
  const section = getSectionOrThrow(params.sectionId);
  const category = getCategoryOrThrow(params.sectionId, params.categoryId);
  const errors: string[] = [];
  const warnings: string[] = [];

  const merged: Record<string, unknown> = {
    ...(params.defaultLocation || {}),
    ...params.input,
  };
  const normalized: Record<string, unknown> = {
    category: category.id,
  };

  const defaultUnit = params.preserveExistingInrNumbers
    ? undefined
    : merged.originalUnit;
  const rawOriginalAmounts: string[] = [];

  for (const field of section.fields) {
    if (
      field.categories &&
      field.categories.length > 0 &&
      !field.categories.includes(category.id)
    ) {
      continue;
    }

    const raw = merged[field.key];
    if (field.type === 'date') {
      const res = normalizeOfficeDate(raw);
      if (res.error) errors.push(`${field.label}: ${res.error}`);
      normalized[field.key] = res.value;
    } else if (field.type === 'currency') {
      const res = normalizeMonetaryValue(raw, defaultUnit);
      if (res.error) errors.push(`${field.label}: ${res.error}`);
      normalized[field.key] = res.valueInr;
      if (res.originalRaw && !params.preserveExistingInrNumbers) {
        rawOriginalAmounts.push(`${field.label}: ${res.originalRaw}`);
      }
      if (res.originalUnit && !normalized.originalUnit && !params.preserveExistingInrNumbers) {
        normalized.originalUnit = res.originalUnit;
      }
    } else if (field.type === 'number') {
      const res = normalizeIntegerValue(raw);
      if (res.error) errors.push(`${field.label}: ${res.error}`);
      normalized[field.key] = res.value;
    } else if (field.type === 'percentage') {
      const res = normalizePercentageValue(raw);
      if (res.error) errors.push(`${field.label}: ${res.error}`);
      normalized[field.key] = res.value;
    } else if (field.key === 'locationAliases') {
      if (Array.isArray(raw)) {
        normalized[field.key] = raw
          .map((x) => cleanCell(x))
          .filter(Boolean);
      } else {
        normalized[field.key] = cleanCell(raw)
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      }
    } else if (field.key === 'projectStatus') {
      const val = cleanCell(raw);
      if (val && !(PROJECT_STATUSES as readonly string[]).includes(val)) {
        const matched = PROJECT_STATUSES.find(
          (s) => s.toLowerCase() === val.toLowerCase(),
        );
        normalized[field.key] = matched || 'Status unknown';
        if (!matched) {
          warnings.push(
            `Project status "${val}" mapped to "Status unknown".`,
          );
        }
      } else {
        normalized[field.key] = val || 'Status unknown';
      }
    } else if (field.key === 'confidentiality') {
      const val = cleanCell(raw).toLowerCase();
      normalized[field.key] = (
        CONFIDENTIALITY_LEVELS as readonly string[]
      ).includes(val)
        ? val
        : 'internal';
    } else if (field.type === 'email') {
      const val = cleanCell(raw);
      if (val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
        errors.push(`${field.label}: invalid email "${val}"`);
      }
      normalized[field.key] = val || null;
    } else {
      const val = cleanCell(raw);
      normalized[field.key] = val || null;
    }
  }

  if (!normalized.originalAmountRaw && rawOriginalAmounts.length > 0) {
    normalized.originalAmountRaw = rawOriginalAmounts.join(' | ').slice(0, 500);
  }
  if (params.sectionId === 'development_projects') {
    if (Array.isArray(merged.coveredVillages)) {
      normalized.coveredVillages = merged.coveredVillages
        .map((v) => cleanCell(v))
        .filter(Boolean);
    } else if (typeof merged.coveredVillages === 'string') {
      normalized.coveredVillages = merged.coveredVillages
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    } else {
      normalized.coveredVillages = [];
    }
  }
  if (
    merged.isConfidential === true ||
    merged.isConfidential === 'true' ||
    normalized.confidentiality === 'confidential' ||
    normalized.confidentiality === 'restricted'
  ) {
    normalized.isConfidential = true;
  } else {
    normalized.isConfidential = false;
  }

  if (!params.isDraft) {
    for (const reqKey of category.defaultRequiredFields) {
      const val = normalized[reqKey];
      if (val === null || val === undefined || val === '') {
        const def = section.fields.find((f) => f.key === reqKey);
        errors.push(`Missing required field: ${def?.label || reqKey}`);
      }
    }
  }

  // Date range validation
  if (
    normalized.reportingPeriodStart &&
    normalized.reportingPeriodEnd &&
    String(normalized.reportingPeriodStart) >
      String(normalized.reportingPeriodEnd)
  ) {
    errors.push('Reporting Period Start cannot be after Reporting Period End.');
  }
  if (
    normalized.termStartDate &&
    normalized.termEndDate &&
    String(normalized.termStartDate) > String(normalized.termEndDate)
  ) {
    errors.push('Term Start Date cannot be after Term End Date.');
  }

  const locCheck = matchHierarchyLocation(normalized);
  if (locCheck.canonicalAssembly && !normalized.assemblyConstituency) {
    normalized.assemblyConstituency = locCheck.canonicalAssembly;
  }
  if (!locCheck.matched && (normalized.assemblyConstituency || normalized.mandalOrMunicipality || normalized.villageOrGp)) {
    warnings.push(
      'Location not found in workspace constituency hierarchy; verify spelling or record aliases.',
    );
  }

  const fingerprint = computeRecordFingerprint(category, normalized);
  return {
    normalized,
    errors,
    warnings,
    locationMatched: locCheck.matched,
    fingerprint,
  };
}

export function detectConflicts(
  category: OfficeCategoryDefinition,
  existingRecord: Record<string, unknown>,
  incomingNormalized: Record<string, unknown>,
  sectionId: OfficeSectionId,
): Array<{
  field: string;
  label: string;
  existingValue: unknown;
  incomingValue: unknown;
}> {
  const section = getSectionOrThrow(sectionId);
  const conflicts: Array<{
    field: string;
    label: string;
    existingValue: unknown;
    incomingValue: unknown;
  }> = [];

  for (const fieldKey of category.conflictCheckFields) {
    const existingVal = existingRecord[fieldKey];
    const incomingVal = incomingNormalized[fieldKey];

    // If incoming has no value (null/empty), do not raise a conflict against an existing value.
    if (incomingVal === null || incomingVal === undefined || incomingVal === '') {
      continue;
    }
    if (existingVal === null || existingVal === undefined || existingVal === '') {
      continue;
    }
    const left =
      typeof existingVal === 'number'
        ? String(existingVal)
        : String(existingVal).trim().toLowerCase();
    const right =
      typeof incomingVal === 'number'
        ? String(incomingVal)
        : String(incomingVal).trim().toLowerCase();
    if (left !== right) {
      const fieldDef = section.fields.find((f) => f.key === fieldKey);
      conflicts.push({
        field: fieldKey,
        label: fieldDef?.label || fieldKey,
        existingValue: existingVal,
        incomingValue: incomingVal,
      });
    }
  }
  return conflicts;
}

/**
 * Prevents spreadsheet formula injection (CSV/Excel) when exporting untrusted cell text.
 */
export function sanitizeExportCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return sanitizeExportCell(value.join(', '));
  }
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function formatIndianRupees(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return '—';
  }
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function deduplicateHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((h, idx) => {
    const base = cleanCell(h) || `Column_${idx + 1}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count > 1 ? `${base} (${count})` : base;
  });
}

function splitMatrixIntoTables(
  matrix: Array<{ rowNumber: number; cells: string[] }>,
): FlexibleWorksheetTable[] {
  const segments: Array<Array<{ rowNumber: number; cells: string[] }>> = [];
  let current: Array<{ rowNumber: number; cells: string[] }> = [];
  for (const row of matrix) {
    const trimmed = row.cells.map((c) => cleanCell(c));
    if (!trimmed.some(Boolean)) {
      if (current.length) {
        segments.push(current);
        current = [];
      }
      continue;
    }
    current.push({ rowNumber: row.rowNumber, cells: trimmed });
  }
  if (current.length) segments.push(current);

  const tables: FlexibleWorksheetTable[] = [];
  segments.forEach((seg, idx) => {
    if (!seg.length) return;
    let title: string | undefined;
    let headerIdx = detectHeaderRowIndex(seg.map((r) => r.cells));
    const firstNonEmpty = seg[0].cells.filter(Boolean);
    if (seg.length > 1 && firstNonEmpty.length === 1 && headerIdx === 0) {
      title = firstNonEmpty[0];
      headerIdx = 1;
    }
    const headerRow = seg[headerIdx] || seg[0];
    const headers = deduplicateHeaders(headerRow.cells);
    const dataRows = seg.slice(headerIdx + 1).map((r) => {
      const values: Record<string, string> = {};
      headers.forEach((h, cIdx) => {
        values[h] = cleanCell(r.cells[cIdx] ?? '');
      });
      return { rowNumber: r.rowNumber, values };
    });
    tables.push({
      tableIndex: idx + 1,
      title,
      headerRowNumber: headerRow.rowNumber,
      headers,
      rows: dataRows,
    });
  });

  return tables;
}

/**
 * Extracts all worksheets, custom columns, non-template headers, and multiple tables
 * from any XLSX/XLS/CSV document without rejecting or forcing a predefined template.
 */
export async function extractFlexibleSpreadsheet(
  ext: 'xlsx' | 'xls' | 'csv',
  buffer: Buffer,
): Promise<FlexibleSpreadsheetExtraction> {
  const MAX_STORED_ROWS_PER_SHEET = 1500;
  try {
    const sheetMatrices: Array<{
      name: string;
      rawMatrix: Array<{ rowNumber: number; cells: string[] }>;
    }> = [];

    if (ext === 'csv') {
      const rows = parseCsvMatrix(buffer.toString('utf8'));
      sheetMatrices.push({
        name: 'CSV',
        rawMatrix: rows.map((cells, idx) => ({ rowNumber: idx + 1, cells })),
      });
    } else if (ext === 'xls') {
      const rawText = buffer.toString('utf8');
      const lower = rawText.toLowerCase();
      if (lower.includes('<table') || lower.includes('<tr')) {
        const $ = load(rawText);
        $('table').each((tableIdx, table) => {
          const rows: Array<{ rowNumber: number; cells: string[] }> = [];
          $(table)
            .find('tr')
            .each((rIdx, tr) => {
              const cells = $(tr)
                .find('th, td')
                .map((_, cell) => cleanCell($(cell).text()))
                .get();
              rows.push({ rowNumber: rIdx + 1, cells });
            });
          if (rows.some((r) => r.cells.some(Boolean))) {
            sheetMatrices.push({
              name: `Table_${tableIdx + 1}`,
              rawMatrix: rows,
            });
          }
        });
      } else if (lower.includes('<workbook') && lower.includes('<worksheet')) {
        const $ = load(rawText, { xml: true });
        $('Worksheet, ss\\:Worksheet').each((idx, ws) => {
          const wsName =
            $(ws).attr('ss:Name') || $(ws).attr('Name') || `Sheet_${idx + 1}`;
          const rows: Array<{ rowNumber: number; cells: string[] }> = [];
          $(ws)
            .find('Row, ss\\:Row')
            .each((rIdx, rowEl) => {
              const cells = $(rowEl)
                .find('Cell, ss\\:Cell')
                .map((_, cell) => cleanCell($(cell).text()))
                .get();
              rows.push({ rowNumber: rIdx + 1, cells });
            });
          sheetMatrices.push({ name: wsName, rawMatrix: rows });
        });
      } else if (!buffer.subarray(0, 512).includes(0x00)) {
        const rows = parseCsvMatrix(rawText);
        sheetMatrices.push({
          name: 'Sheet1',
          rawMatrix: rows.map((cells, idx) => ({ rowNumber: idx + 1, cells })),
        });
      } else {
        // Legacy binary BIFF8 .xls: retain original file cleanly, report partial/failed extraction safely
        return {
          fileType: 'xls',
          status: 'failed',
          errorMessage:
            'Legacy binary .xls file stored securely. Automatic table extraction requires .xlsx or .csv; original .xls remains downloadable.',
          worksheets: [],
          extractedText: '',
        };
      }
    } else {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
      for (const sheet of workbook.worksheets) {
        if (sheet.state === 'hidden' || sheet.state === 'veryHidden') continue;
        const rows: Array<{ rowNumber: number; cells: string[] }> = [];
        const maxCols = Math.max(sheet.columnCount || 1, 1);
        const totalSheetRows = sheet.rowCount || 0;
        for (let r = 1; r <= totalSheetRows; r++) {
          const row = sheet.getRow(r);
          const rowCols = Math.max(row.cellCount || 1, maxCols);
          const cells: string[] = [];
          for (let col = 1; col <= rowCols; col++) {
            cells.push(cleanCell(excelCellText(row.getCell(col).value)));
          }
          rows.push({ rowNumber: r, cells });
        }
        sheetMatrices.push({ name: sheet.name, rawMatrix: rows });
      }
    }

    const worksheets: FlexibleWorksheetPreview[] = [];
    const textChunks: string[] = [];

    for (const item of sheetMatrices) {
      const nonEmpty = item.rawMatrix.filter((r) =>
        r.cells.some((c) => cleanCell(c) !== ''),
      );
      if (!nonEmpty.length) {
        worksheets.push({
          name: item.name,
          headerRowIndex: 0,
          headers: [],
          totalRows: 0,
          rows: [],
          tables: [],
        });
        continue;
      }

      const detectedIdx = detectHeaderRowIndex(nonEmpty.map((r) => r.cells));
      const maxColWidth = Math.max(
        ...nonEmpty.map((r) => r.cells.length),
        nonEmpty[detectedIdx]?.cells.length || 0,
      );
      const paddedHeaders: string[] = [];
      for (let i = 0; i < maxColWidth; i++) {
        paddedHeaders.push(nonEmpty[detectedIdx]?.cells[i] || '');
      }
      const headers = deduplicateHeaders(paddedHeaders);
      const dataRows = nonEmpty.slice(detectedIdx + 1).map((r) => {
        const values: Record<string, string> = {};
        headers.forEach((h, colIdx) => {
          values[h] = cleanCell(r.cells[colIdx] ?? '');
        });
        return { rowNumber: r.rowNumber, values };
      });
      const tables = splitMatrixIntoTables(item.rawMatrix);

      worksheets.push({
        name: item.name,
        headerRowIndex: detectedIdx,
        headers,
        totalRows: dataRows.length,
        rows: dataRows.slice(0, MAX_STORED_ROWS_PER_SHEET),
        tables: tables.map((t) => ({
          ...t,
          rows: t.rows.slice(0, MAX_STORED_ROWS_PER_SHEET),
        })),
      });

      const sampleLines = dataRows
        .slice(0, 60)
        .map(
          (r) =>
            `Row ${r.rowNumber}: ${Object.entries(r.values)
              .filter(([, v]) => v !== '')
              .map(([k, v]) => `${k}=${v}`)
              .join(' | ')}`,
        )
        .join('\n');
      textChunks.push(
        `[Worksheet: ${item.name}] (${dataRows.length} rows)\nColumns: ${headers.join(', ')}\n${sampleLines}`,
      );
    }

    const totalRowsExtracted = worksheets.reduce(
      (sum, w) => sum + w.totalRows,
      0,
    );
    return {
      fileType: ext,
      status: totalRowsExtracted > 0 ? 'completed' : 'partial',
      worksheets,
      extractedText: textChunks.join('\n\n').slice(0, 60000),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      fileType: ext,
      status: 'failed',
      errorMessage: `Spreadsheet stored safely, but automatic parsing encountered an issue: ${msg}`,
      worksheets: [],
      extractedText: '',
    };
  }
}

export function getCategoryDef(categoryId: string): OfficeCategoryDefinition | undefined {
  return CATEGORY_MAP.get(categoryId);
}
