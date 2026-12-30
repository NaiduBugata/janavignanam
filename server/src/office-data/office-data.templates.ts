import ExcelJS from 'exceljs';
import {
  getCategoryOrThrow,
  getSectionOrThrow,
  type OfficeSectionId,
} from './office-data.catalog';
import { sanitizeExportCell } from './office-data.parsers';

export async function generateCategoryTemplateBuffer(
  sectionId: OfficeSectionId,
  categoryId: string,
): Promise<{ filename: string; buffer: Buffer }> {
  const section = getSectionOrThrow(sectionId);
  const category = getCategoryOrThrow(sectionId, categoryId);

  const fields = section.fields.filter(
    (f) =>
      !f.categories ||
      f.categories.length === 0 ||
      f.categories.includes(category.id),
  );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'JanaVignanam MP Office Data Management';

  const sheet = workbook.addWorksheet(category.label.slice(0, 28), {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = fields.map((f) => ({
    header: f.required || category.defaultRequiredFields.includes(f.key)
      ? `${f.label} *`
      : f.label,
    key: f.key,
    width: Math.min(38, Math.max(16, f.label.length + 6)),
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FF0F172A' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };
  headerRow.height = 24;

  const sampleRow: Record<string, string> = {};
  for (const f of fields) {
    if (f.key === 'state') sampleRow[f.key] = 'State Name';
    else if (f.key === 'district') sampleRow[f.key] = 'District Name';
    else if (f.key === 'parliamentaryConstituency') sampleRow[f.key] = 'Parliamentary Constituency';
    else if (f.key === 'assemblyConstituency') sampleRow[f.key] = 'Assembly Constituency';
    else if (f.type === 'date') sampleRow[f.key] = '31-03-2026';
    else if (f.type === 'currency') sampleRow[f.key] = '0 (or leave empty if missing)';
    else if (f.type === 'percentage') sampleRow[f.key] = '50';
    else if (f.options?.length) sampleRow[f.key] = f.options[0];
    else sampleRow[f.key] = f.placeholder || '';
  }
  const exRow = sheet.addRow(sampleRow);
  exRow.font = { italic: true, color: { argb: 'FF64748B' } };

  const guide = workbook.addWorksheet('Instructions');
  guide.getColumn(1).width = 100;
  guide.addRow([`${section.label} — ${category.label}`]).font = {
    bold: true,
    size: 13,
  };
  guide.addRow([
    '1. Fields marked with * are required for final submission.',
  ]);
  guide.addRow([
    '2. Dates accept DD-MM-YYYY or YYYY-MM-DD.',
  ]);
  guide.addRow([
    '3. Monetary values accept Rupees, Lakhs, or Crores (e.g., 12.5 Lakhs, 2 Cr, 150000). Leave blank if missing — do not enter 0 for missing data.',
  ]);
  guide.addRow([
    '4. Delete the italic example row before uploading.',
  ]);
  guide.addRow([
    '5. All uploaded rows are staged for preview and saved as Pending Verification until reviewed.',
  ]);

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const safeName = `${section.id}_${category.id}_template.xlsx`;
  return { filename: safeName, buffer };
}

export async function buildRecordsExcelExport(params: {
  title: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, unknown>>;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'JanaVignanam MP Office Data Management';
  const sheet = workbook.addWorksheet(params.title.slice(0, 28) || 'Records', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = params.columns.map((col) => ({
    header: sanitizeExportCell(col.label),
    key: col.key,
    width: Math.min(40, Math.max(16, col.label.length + 5)),
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FF0F172A' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE2E8F0' },
  };

  for (const row of params.rows) {
    const safeObj: Record<string, string | number | boolean> = {};
    for (const col of params.columns) {
      const val = row[col.key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        safeObj[col.key] = val;
      } else if (typeof val === 'boolean') {
        safeObj[col.key] = val;
      } else {
        safeObj[col.key] = sanitizeExportCell(val);
      }
    }
    sheet.addRow(safeObj);
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function buildRecordsCsvExport(params: {
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, unknown>>;
}): Buffer {
  const escapeCsv = (raw: string) => {
    const safe = sanitizeExportCell(raw);
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  };

  const lines: string[] = [];
  lines.push(params.columns.map((c) => escapeCsv(c.label)).join(','));
  for (const row of params.rows) {
    lines.push(
      params.columns
        .map((col) => escapeCsv(row[col.key] == null ? '' : String(row[col.key])))
        .join(','),
    );
  }
  // UTF-8 BOM for clean Excel opening
  return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
}

/**
 * Generates a clean, printable PDF summary (without AI insights) using minimal PDF 1.4 text rendering.
 */
export function buildRecordsPdfSummary(params: {
  title: string;
  subtitle: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, unknown>>;
}): Buffer {
  const lines: string[] = [
    params.title.toUpperCase(),
    params.subtitle,
    `Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC | Records: ${params.rows.length}`,
    '-'.repeat(90),
  ];

  const displayCols = params.columns.slice(0, 6);
  for (let i = 0; i < Math.min(params.rows.length, 200); i++) {
    const row = params.rows[i];
    const parts = displayCols
      .map((col) => {
        const val = row[col.key];
        const txt = val == null || val === '' ? '—' : String(val);
        return `${col.label}: ${txt.replace(/[\r\n]+/g, ' ').slice(0, 60)}`;
      })
      .join(' | ');
    lines.push(`${i + 1}. ${parts}`);
  }
  if (params.rows.length > 200) {
    lines.push(`... (${params.rows.length - 200} additional rows omitted in PDF summary; use Excel/CSV export for full dataset)`);
  }

  // Paginate lines (48 lines per page)
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += 46) {
    pages.push(lines.slice(i, i + 46));
  }
  if (!pages.length) pages.push([params.title, 'No records matched filter.']);

  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // 1 = Catalog, 2 = Pages, 3 = Font
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push(''); // placeholder for Pages
  objects.push(
    '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  );

  let objNum = 4;
  for (const pageLines of pages) {
    const streamLines = [
      'BT',
      '/F1 9 Tf',
      '36 756 Td',
      '14 TL',
      ...pageLines.map((line) => {
        const ascii = line
          .replace(/[^\x20-\x7E]/g, '?')
          .replace(/\\/g, '\\\\')
          .replace(/\(/g, '\\(')
          .replace(/\)/g, '\\)');
        return `(${ascii.slice(0, 110)}) Tj T*`;
      }),
      'ET',
    ].join('\n');
    const contentNum = objNum++;
    const pageNum = objNum++;
    objects.push(
      `${contentNum} 0 obj << /Length ${Buffer.byteLength(streamLines, 'latin1')} >> stream\n${streamLines}\nendstream endobj`,
    );
    objects.push(
      `${pageNum} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >> endobj`,
    );
    pageObjNums.push(pageNum);
  }

  objects[1] = `2 0 obj << /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >> endobj`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  return Buffer.from(pdf, 'latin1');
}
