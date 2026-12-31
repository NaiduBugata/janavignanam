import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  formatDisplayDate,
  formatTimeRange,
  locationLineOf,
  MP_NAME,
  MP_SUBTITLE,
  revisionHashOf,
  SCHEDULE_FOOTER,
  SCHEDULE_TEMPLATES,
  scheduleHeadingForDate,
  type PublicScheduleEvent,
} from './schedule';

const execFileAsync = promisify(execFile);

export const IMAGE_WIDTH = 1080;
export const IMAGE_HEIGHT = 1350;

const YELLOW = '#FACC15';
const BLACK = '#0B0B0B';
const WHITE = '#FFFFFF';
const GREY = '#D1D5DB';

const FONT_FAMILY =
  "'Noto Sans Telugu', 'Nirmala UI', 'Noto Sans', 'Segoe UI', Arial, sans-serif";

export interface RenderedSchedulePage {
  page: number;
  totalPages: number;
  svg: string;
}

export interface RenderedScheduleImageSet {
  templateId: number;
  templateLabel: string;
  date: string;
  displayDate: string;
  heading: "TODAY'S SCHEDULE" | 'DAILY SCHEDULE';
  revisionHash: string;
  totalPages: number;
  pages: Array<{
    page: number;
    totalPages: number;
    svg: string;
    png?: Buffer;
    filename: string;
  }>;
}

interface WrappedEvent {
  timeLines: string[];
  titleLines: string[];
  venueLines: string[];
  locationLines: string[];
  meetingLines: string[];
  purposeLines: string[];
  statusLabel: string;
  bodyHeight: number;
}

const MAX_CACHE_ENTRIES = 60;
const pngCache = new Map<string, Buffer>();

export function clearScheduleImageCache(): void {
  pngCache.clear();
}

function getCachedPng(key: string): Buffer | undefined {
  const hit = pngCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU ordering
  pngCache.delete(key);
  pngCache.set(key, hit);
  return hit;
}

function setCachedPng(key: string, buffer: Buffer): void {
  if (pngCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = pngCache.keys().next().value;
    if (oldest) pngCache.delete(oldest);
  }
  pngCache.set(key, buffer);
}

export function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isIndicChar(ch: string): boolean {
  const code = ch.codePointAt(0) || 0;
  return code >= 0x0c00 && code <= 0x0c7f; // Telugu block
}

function isCombiningMark(ch: string): boolean {
  const code = ch.codePointAt(0) || 0;
  // Telugu vowel signs, virama, anusvara, visarga & Unicode combining marks
  return (
    (code >= 0x0c00 && code <= 0x0c04) ||
    (code >= 0x0c3e && code <= 0x0c56) ||
    (code >= 0x0300 && code <= 0x036f)
  );
}

function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    if (isCombiningMark(ch)) {
      width += fontSize * 0.14;
    } else if (isIndicChar(ch)) {
      width += fontSize * 0.78;
    } else if (ch === ' ') {
      width += fontSize * 0.28;
    } else if (/[ilI1.,:;'|!]/.test(ch)) {
      width += fontSize * 0.28;
    } else if (/[mwMW@]/.test(ch)) {
      width += fontSize * 0.85;
    } else if (/[A-Z]/.test(ch)) {
      width += fontSize * 0.64;
    } else {
      width += fontSize * 0.54;
    }
  }
  return width;
}

/**
 * Deterministic word wrapper that handles both English and Telugu strings
 * without cropping or overflowing the container width.
 */
export function wrapText(
  rawText: string,
  maxWidth: number,
  fontSize: number,
): string[] {
  const text = String(rawText || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return [];
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  const pushLongWord = (word: string) => {
    let chunk = '';
    for (const ch of word) {
      const candidate = chunk + ch;
      if (
        chunk &&
        estimateTextWidth(candidate, fontSize) > maxWidth &&
        !isCombiningMark(ch)
      ) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = candidate;
      }
    }
    if (chunk) current = chunk;
  };

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
    }
    if (estimateTextWidth(word, fontSize) <= maxWidth) {
      current = word;
    } else {
      pushLongWord(word);
    }
  }
  if (current) lines.push(current);
  return lines;
}

function normalizeTemplateId(templateId: number): number {
  const found = SCHEDULE_TEMPLATES.find((t) => t.id === templateId);
  return found ? found.id : 1;
}

export function suggestedScheduleFilename(
  date: string,
  templateId: number,
  page = 1,
  totalPages = 1,
): string {
  const paddedTemplate = String(normalizeTemplateId(templateId)).padStart(
    2,
    '0',
  );
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : 'schedule';
  if (totalPages > 1) {
    return `MP_Schedule_${safeDate}_Template_${paddedTemplate}_Page_${page}_of_${totalPages}.png`;
  }
  return `MP_Schedule_${safeDate}_Template_${paddedTemplate}.png`;
}

function formatStatusForImage(status: string): string {
  const cleaned = (status || '').trim();
  if (!cleaned) return '';
  if (
    cleaned === 'To do' ||
    cleaned === 'Visit' ||
    cleaned === 'Manual' ||
    cleaned === 'From file'
  ) {
    return '';
  }
  return cleaned;
}

function prepareEvent(
  event: PublicScheduleEvent,
  options: {
    timeWidth: number;
    contentWidth: number;
    timeFontSize: number;
    titleFontSize: number;
    detailFontSize: number;
    rowPadY: number;
  },
): WrappedEvent {
  const timeText = formatTimeRange(
    event.startTime,
    event.endTime,
    event.legacyTimeLabel,
  );
  const timeLines = wrapText(timeText, options.timeWidth, options.timeFontSize);
  const titleLines = wrapText(
    event.title || 'Untitled Schedule',
    options.contentWidth,
    options.titleFontSize,
  );
  const venueLines = event.venue
    ? wrapText(
        `Venue: ${event.venue}`,
        options.contentWidth,
        options.detailFontSize,
      )
    : [];
  const loc = locationLineOf(event);
  const locationLines = loc
    ? wrapText(loc, options.contentWidth, options.detailFontSize)
    : [];
  const meetingLines = event.meetingWith
    ? wrapText(
        `Meeting with: ${event.meetingWith}`,
        options.contentWidth,
        options.detailFontSize,
      )
    : [];
  const purposeLines = event.purpose
    ? wrapText(event.purpose, options.contentWidth, options.detailFontSize - 2)
    : [];
  const statusLabel = formatStatusForImage(event.status);

  const titleLH = Math.round(options.titleFontSize * 1.32);
  const detailLH = Math.round(options.detailFontSize * 1.36);
  const purposeLH = Math.round((options.detailFontSize - 2) * 1.36);
  const timeLH = Math.round(options.timeFontSize * 1.3);

  let rightHeight = titleLines.length * titleLH;
  if (venueLines.length) rightHeight += 8 + venueLines.length * detailLH;
  if (locationLines.length) rightHeight += 5 + locationLines.length * detailLH;
  if (meetingLines.length) rightHeight += 5 + meetingLines.length * detailLH;
  if (purposeLines.length) rightHeight += 7 + purposeLines.length * purposeLH;
  if (statusLabel) rightHeight += 32;

  const leftHeight = timeLines.length * timeLH + 4;
  const bodyHeight = Math.max(rightHeight, leftHeight) + options.rowPadY * 2;

  return {
    timeLines,
    titleLines,
    venueLines,
    locationLines,
    meetingLines,
    purposeLines,
    statusLabel,
    bodyHeight,
  };
}

function paginateEvents(
  prepared: WrappedEvent[],
  availableHeight: number,
  gap: number,
): WrappedEvent[][] {
  if (!prepared.length) return [[]];
  const pages: WrappedEvent[][] = [];
  let current: WrappedEvent[] = [];
  let used = 0;

  for (const item of prepared) {
    const needed = item.bodyHeight + (current.length ? gap : 0);
    if (current.length > 0 && used + needed > availableHeight) {
      pages.push(current);
      current = [item];
      used = item.bodyHeight;
    } else {
      current.push(item);
      used += needed;
    }
  }
  if (current.length) pages.push(current);
  return pages;
}

function textLinesSvg(
  lines: string[],
  x: number,
  startY: number,
  lineHeight: number,
  attrs: {
    fill: string;
    fontSize: number;
    fontWeight?: string | number;
    textAnchor?: 'start' | 'middle' | 'end';
    letterSpacing?: number;
  },
): string {
  if (!lines.length) return '';
  const ls = attrs.letterSpacing
    ? ` letter-spacing="${attrs.letterSpacing}"`
    : '';
  const anchor = attrs.textAnchor ? ` text-anchor="${attrs.textAnchor}"` : '';
  const weight = attrs.fontWeight ? ` font-weight="${attrs.fontWeight}"` : '';
  return lines
    .map(
      (line, idx) =>
        `<text x="${x}" y="${startY + idx * lineHeight}" fill="${attrs.fill}" font-family="${FONT_FAMILY}" font-size="${attrs.fontSize}"${weight}${anchor}${ls}>${escapeXml(line)}</text>`,
    )
    .join('');
}

function renderStatusPill(
  status: string,
  x: number,
  y: number,
  style: { bg: string; border: string; text: string },
): string {
  if (!status) return '';
  const textWidth = Math.max(
    88,
    Math.round(estimateTextWidth(status.toUpperCase(), 16) + 28),
  );
  return (
    `<rect x="${x}" y="${y}" width="${textWidth}" height="28" rx="4" fill="${style.bg}" stroke="${style.border}" stroke-width="1.5"/>` +
    `<text x="${x + textWidth / 2}" y="${y + 19}" fill="${style.text}" font-family="${FONT_FAMILY}" font-size="15" font-weight="700" text-anchor="middle" letter-spacing="0.8">${escapeXml(status.toUpperCase())}</text>`
  );
}

function renderEmptyMessage(
  y: number,
  textColor: string,
  borderColor: string,
  subColor: string,
): string {
  return (
    `<rect x="64" y="${y + 40}" width="${IMAGE_WIDTH - 128}" height="180" rx="8" fill="none" stroke="${borderColor}" stroke-width="2" stroke-dasharray="8 6"/>` +
    `<text x="${IMAGE_WIDTH / 2}" y="${y + 118}" fill="${textColor}" font-family="${FONT_FAMILY}" font-size="28" font-weight="700" text-anchor="middle">No scheduled events for this date.</text>` +
    `<text x="${IMAGE_WIDTH / 2}" y="${y + 160}" fill="${subColor}" font-family="${FONT_FAMILY}" font-size="20" text-anchor="middle">Updated directly from JanaVignanam.</text>`
  );
}

function renderEventDetails(
  item: WrappedEvent,
  x: number,
  startY: number,
  colors: {
    title: string;
    venue: string;
    detail: string;
    purpose: string;
    pillBg: string;
    pillBorder: string;
    pillText: string;
  },
  titleFontSize: number,
  detailFontSize: number,
): string {
  const titleLH = Math.round(titleFontSize * 1.32);
  const detailLH = Math.round(detailFontSize * 1.36);
  const purposeFontSize = detailFontSize - 2;
  const purposeLH = Math.round(purposeFontSize * 1.36);
  const parts: string[] = [];
  let y = startY;

  parts.push(
    textLinesSvg(item.titleLines, x, y, titleLH, {
      fill: colors.title,
      fontSize: titleFontSize,
      fontWeight: 700,
    }),
  );
  y += item.titleLines.length * titleLH;

  if (item.venueLines.length) {
    y += 8;
    parts.push(
      textLinesSvg(item.venueLines, x, y, detailLH, {
        fill: colors.venue,
        fontSize: detailFontSize,
        fontWeight: 600,
      }),
    );
    y += item.venueLines.length * detailLH;
  }

  if (item.locationLines.length) {
    y += 5;
    parts.push(
      textLinesSvg(item.locationLines, x, y, detailLH, {
        fill: colors.detail,
        fontSize: detailFontSize,
      }),
    );
    y += item.locationLines.length * detailLH;
  }

  if (item.meetingLines.length) {
    y += 5;
    parts.push(
      textLinesSvg(item.meetingLines, x, y, detailLH, {
        fill: colors.detail,
        fontSize: detailFontSize,
      }),
    );
    y += item.meetingLines.length * detailLH;
  }

  if (item.purposeLines.length) {
    y += 7;
    parts.push(
      textLinesSvg(item.purposeLines, x, y, purposeLH, {
        fill: colors.purpose,
        fontSize: purposeFontSize,
      }),
    );
    y += item.purposeLines.length * purposeLH;
  }

  if (item.statusLabel) {
    parts.push(
      renderStatusPill(item.statusLabel, x, y - 4, {
        bg: colors.pillBg,
        border: colors.pillBorder,
        text: colors.pillText,
      }),
    );
  }

  return parts.join('');
}

function wrapSvg(body: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" viewBox="0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}">` +
    body +
    `</svg>`
  );
}

/** TEMPLATE 1 — Executive Classic */
function renderTemplate1Pages(
  events: PublicScheduleEvent[],
  heading: string,
  displayDate: string,
): RenderedSchedulePage[] {
  const titleFontSize = 27;
  const detailFontSize = 21;
  const timeFontSize = 21;
  const rowPadY = 24;
  const prepared = events.map((ev) =>
    prepareEvent(ev, {
      timeWidth: 230,
      contentWidth: 675,
      timeFontSize,
      titleFontSize,
      detailFontSize,
      rowPadY,
    }),
  );
  const contentTop = 310;
  const footerTop = 1272;
  const pages = paginateEvents(prepared, footerTop - contentTop - 24, 0);
  const totalPages = pages.length;

  return pages.map((pageItems, pageIdx) => {
    const pageNum = pageIdx + 1;
    const parts: string[] = [];
    // Black background
    parts.push(
      `<rect x="0" y="0" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" fill="${BLACK}"/>`,
    );
    // Full-width yellow header
    parts.push(
      `<rect x="0" y="0" width="${IMAGE_WIDTH}" height="158" fill="${YELLOW}"/>`,
    );
    parts.push(
      `<text x="64" y="78" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="40" font-weight="800">${escapeXml(MP_NAME)}</text>`,
    );
    parts.push(
      `<text x="64" y="122" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="24" font-weight="600">${escapeXml(MP_SUBTITLE)}</text>`,
    );
    // Heading & date
    parts.push(
      `<text x="64" y="220" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" letter-spacing="2">${escapeXml(heading)}</text>`,
    );
    parts.push(
      `<text x="64" y="264" fill="${WHITE}" font-family="${FONT_FAMILY}" font-size="24" font-weight="500">${escapeXml(displayDate)}</text>`,
    );
    parts.push(
      `<line x1="64" y1="292" x2="${IMAGE_WIDTH - 64}" y2="292" stroke="${YELLOW}" stroke-width="2"/>`,
    );

    if (!pageItems.length) {
      parts.push(renderEmptyMessage(contentTop, WHITE, YELLOW, GREY));
    } else {
      let y = contentTop;
      pageItems.forEach((item, idx) => {
        if (idx > 0) {
          parts.push(
            `<line x1="64" y1="${y}" x2="${IMAGE_WIDTH - 64}" y2="${y}" stroke="${YELLOW}" stroke-width="1.5"/>`,
          );
        }
        parts.push(
          textLinesSvg(
            item.timeLines,
            64,
            y + rowPadY + 22,
            Math.round(timeFontSize * 1.3),
            {
              fill: YELLOW,
              fontSize: timeFontSize,
              fontWeight: 700,
            },
          ),
        );
        parts.push(
          renderEventDetails(
            item,
            340,
            y + rowPadY + 24,
            {
              title: WHITE,
              venue: WHITE,
              detail: GREY,
              purpose: GREY,
              pillBg: BLACK,
              pillBorder: YELLOW,
              pillText: YELLOW,
            },
            titleFontSize,
            detailFontSize,
          ),
        );
        y += item.bodyHeight;
      });
    }

    // Minimal yellow footer
    parts.push(
      `<rect x="0" y="${footerTop}" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT - footerTop}" fill="${YELLOW}"/>`,
    );
    parts.push(
      `<text x="64" y="${footerTop + 48}" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" letter-spacing="1">${escapeXml(SCHEDULE_FOOTER)}</text>`,
    );
    if (totalPages > 1) {
      parts.push(
        `<text x="${IMAGE_WIDTH - 64}" y="${footerTop + 48}" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="20" font-weight="700" text-anchor="end">Page ${pageNum} of ${totalPages}</text>`,
      );
    }

    return { page: pageNum, totalPages, svg: wrapSvg(parts.join('')) };
  });
}

/** TEMPLATE 2 — Vertical Timeline */
function renderTemplate2Pages(
  events: PublicScheduleEvent[],
  heading: string,
  displayDate: string,
): RenderedSchedulePage[] {
  const titleFontSize = 26;
  const detailFontSize = 21;
  const timeFontSize = 20;
  const rowPadY = 22;
  const prepared = events.map((ev) =>
    prepareEvent(ev, {
      timeWidth: 215,
      contentWidth: 655,
      timeFontSize,
      titleFontSize,
      detailFontSize,
      rowPadY,
    }),
  );
  const contentTop = 278;
  const footerTop = 1272;
  const pages = paginateEvents(prepared, footerTop - contentTop - 24, 6);
  const totalPages = pages.length;

  return pages.map((pageItems, pageIdx) => {
    const pageNum = pageIdx + 1;
    const parts: string[] = [];
    // Black background
    parts.push(
      `<rect x="0" y="0" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" fill="${BLACK}"/>`,
    );
    // Top heading — MP name in yellow
    parts.push(
      `<text x="64" y="84" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="40" font-weight="800">${escapeXml(MP_NAME)}</text>`,
    );
    parts.push(
      `<text x="64" y="126" fill="${WHITE}" font-family="${FONT_FAMILY}" font-size="24" font-weight="500">${escapeXml(MP_SUBTITLE)}</text>`,
    );
    parts.push(
      `<line x1="64" y1="154" x2="${IMAGE_WIDTH - 64}" y2="154" stroke="${YELLOW}" stroke-width="2"/>`,
    );
    parts.push(
      `<text x="64" y="206" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="32" font-weight="800" letter-spacing="2">${escapeXml(heading)}</text>`,
    );
    parts.push(
      `<text x="64" y="246" fill="${WHITE}" font-family="${FONT_FAMILY}" font-size="23">${escapeXml(displayDate)}</text>`,
    );

    if (!pageItems.length) {
      parts.push(renderEmptyMessage(contentTop, WHITE, YELLOW, GREY));
    } else {
      const timelineX = 304;
      let totalHeight = 0;
      pageItems.forEach((it, idx) => {
        totalHeight += it.bodyHeight + (idx > 0 ? 6 : 0);
      });
      const lineStart = contentTop + rowPadY + 14;
      const lineEnd = Math.min(footerTop - 36, contentTop + totalHeight - 24);
      if (lineEnd > lineStart) {
        parts.push(
          `<line x1="${timelineX}" y1="${lineStart}" x2="${timelineX}" y2="${lineEnd}" stroke="${YELLOW}" stroke-width="3"/>`,
        );
      }

      let y = contentTop;
      pageItems.forEach((item, idx) => {
        if (idx > 0) {
          parts.push(
            `<line x1="354" y1="${y}" x2="${IMAGE_WIDTH - 64}" y2="${y}" stroke="${GREY}" stroke-width="0.75" stroke-opacity="0.35"/>`,
          );
          y += 6;
        }
        // Time beside timeline (right-aligned)
        parts.push(
          textLinesSvg(
            item.timeLines,
            timelineX - 24,
            y + rowPadY + 21,
            Math.round(timeFontSize * 1.3),
            {
              fill: YELLOW,
              fontSize: timeFontSize,
              fontWeight: 700,
              textAnchor: 'end',
            },
          ),
        );
        // Yellow circular marker
        parts.push(
          `<circle cx="${timelineX}" cy="${y + rowPadY + 14}" r="10" fill="${YELLOW}" stroke="${BLACK}" stroke-width="3"/>`,
        );
        // Details aligned right
        parts.push(
          renderEventDetails(
            item,
            354,
            y + rowPadY + 23,
            {
              title: WHITE,
              venue: WHITE,
              detail: GREY,
              purpose: GREY,
              pillBg: BLACK,
              pillBorder: YELLOW,
              pillText: YELLOW,
            },
            titleFontSize,
            detailFontSize,
          ),
        );
        y += item.bodyHeight;
      });
    }

    // Minimal footer
    parts.push(
      `<line x1="64" y1="${footerTop}" x2="${IMAGE_WIDTH - 64}" y2="${footerTop}" stroke="${YELLOW}" stroke-width="1.5"/>`,
    );
    parts.push(
      `<text x="64" y="${footerTop + 44}" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" letter-spacing="1">${escapeXml(SCHEDULE_FOOTER)}</text>`,
    );
    if (totalPages > 1) {
      parts.push(
        `<text x="${IMAGE_WIDTH - 64}" y="${footerTop + 44}" fill="${GREY}" font-family="${FONT_FAMILY}" font-size="20" font-weight="600" text-anchor="end">Page ${pageNum} of ${totalPages}</text>`,
      );
    }

    return { page: pageNum, totalPages, svg: wrapSvg(parts.join('')) };
  });
}

/** TEMPLATE 3 — Premium Schedule Cards */
function renderTemplate3Pages(
  events: PublicScheduleEvent[],
  heading: string,
  displayDate: string,
): RenderedSchedulePage[] {
  const titleFontSize = 26;
  const detailFontSize = 20;
  const timeFontSize = 20;
  const rowPadY = 22;
  const cardGap = 18;
  const prepared = events.map((ev) =>
    prepareEvent(ev, {
      timeWidth: 890,
      contentWidth: 890,
      timeFontSize,
      titleFontSize,
      detailFontSize,
      rowPadY: 16,
    }),
  );
  // Extra room for time label stacked above title inside each card
  const cardItems = prepared.map((item) => ({
    ...item,
    bodyHeight: item.bodyHeight + 22 + rowPadY * 0.4,
  }));
  const contentTop = 294;
  const footerTop = 1272;
  const pages = paginateEvents(cardItems, footerTop - contentTop - 24, cardGap);
  const totalPages = pages.length;

  return pages.map((pageItems, pageIdx) => {
    const pageNum = pageIdx + 1;
    const parts: string[] = [];
    // Black background
    parts.push(
      `<rect x="0" y="0" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" fill="${BLACK}"/>`,
    );
    // Yellow heading section
    parts.push(
      `<rect x="0" y="0" width="${IMAGE_WIDTH}" height="150" fill="${YELLOW}"/>`,
    );
    parts.push(
      `<text x="64" y="74" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="40" font-weight="800">${escapeXml(MP_NAME)}</text>`,
    );
    parts.push(
      `<text x="64" y="116" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="24" font-weight="600">${escapeXml(MP_SUBTITLE)}</text>`,
    );
    // Heading & date below name
    parts.push(
      `<text x="64" y="212" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="32" font-weight="800" letter-spacing="2">${escapeXml(heading)}</text>`,
    );
    parts.push(
      `<text x="64" y="254" fill="${WHITE}" font-family="${FONT_FAMILY}" font-size="23">${escapeXml(displayDate)}</text>`,
    );

    if (!pageItems.length) {
      parts.push(renderEmptyMessage(contentTop, WHITE, YELLOW, GREY));
    } else {
      let y = contentTop;
      pageItems.forEach((item) => {
        const cardH = item.bodyHeight;
        parts.push(
          `<rect x="64" y="${y}" width="${IMAGE_WIDTH - 128}" height="${cardH}" rx="10" fill="${BLACK}" stroke="${YELLOW}" stroke-width="2"/>`,
        );
        parts.push(
          textLinesSvg(
            item.timeLines,
            96,
            y + 36,
            Math.round(timeFontSize * 1.25),
            {
              fill: YELLOW,
              fontSize: timeFontSize,
              fontWeight: 800,
            },
          ),
        );
        const timeBlockH =
          item.timeLines.length * Math.round(timeFontSize * 1.25);
        parts.push(
          renderEventDetails(
            item,
            96,
            y + 42 + timeBlockH,
            {
              title: WHITE,
              venue: GREY,
              detail: GREY,
              purpose: GREY,
              pillBg: BLACK,
              pillBorder: YELLOW,
              pillText: YELLOW,
            },
            titleFontSize,
            detailFontSize,
          ),
        );
        y += cardH + cardGap;
      });
    }

    // Minimal footer
    parts.push(
      `<line x1="64" y1="${footerTop}" x2="${IMAGE_WIDTH - 64}" y2="${footerTop}" stroke="${YELLOW}" stroke-width="1.5"/>`,
    );
    parts.push(
      `<text x="64" y="${footerTop + 44}" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" letter-spacing="1">${escapeXml(SCHEDULE_FOOTER)}</text>`,
    );
    if (totalPages > 1) {
      parts.push(
        `<text x="${IMAGE_WIDTH - 64}" y="${footerTop + 44}" fill="${GREY}" font-family="${FONT_FAMILY}" font-size="20" font-weight="600" text-anchor="end">Page ${pageNum} of ${totalPages}</text>`,
      );
    }

    return { page: pageNum, totalPages, svg: wrapSvg(parts.join('')) };
  });
}

/** TEMPLATE 4 — Official Yellow Bulletin */
function renderTemplate4Pages(
  events: PublicScheduleEvent[],
  heading: string,
  displayDate: string,
): RenderedSchedulePage[] {
  const titleFontSize = 26;
  const detailFontSize = 20;
  const timeFontSize = 20;
  const blockGap = 18;
  const prepared = events.map((ev) =>
    prepareEvent(ev, {
      timeWidth: 210,
      contentWidth: 635,
      timeFontSize,
      titleFontSize,
      detailFontSize,
      rowPadY: 22,
    }),
  );
  const contentTop = 292;
  const footerTop = 1272;
  const pages = paginateEvents(prepared, footerTop - contentTop - 24, blockGap);
  const totalPages = pages.length;

  return pages.map((pageItems, pageIdx) => {
    const pageNum = pageIdx + 1;
    const parts: string[] = [];
    // Yellow background
    parts.push(
      `<rect x="0" y="0" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" fill="${YELLOW}"/>`,
    );
    // Black heading text
    parts.push(
      `<text x="64" y="84" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="42" font-weight="800">${escapeXml(MP_NAME)}</text>`,
    );
    parts.push(
      `<text x="64" y="128" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="24" font-weight="600">${escapeXml(MP_SUBTITLE)}</text>`,
    );
    parts.push(
      `<line x1="64" y1="156" x2="${IMAGE_WIDTH - 64}" y2="156" stroke="${BLACK}" stroke-width="3"/>`,
    );
    parts.push(
      `<text x="64" y="212" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" letter-spacing="2">${escapeXml(heading)}</text>`,
    );
    parts.push(
      `<text x="64" y="256" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="24" font-weight="600">${escapeXml(displayDate)}</text>`,
    );

    if (!pageItems.length) {
      parts.push(
        `<rect x="64" y="${contentTop + 40}" width="${IMAGE_WIDTH - 128}" height="180" rx="8" fill="${BLACK}"/>` +
          `<text x="${IMAGE_WIDTH / 2}" y="${contentTop + 120}" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="28" font-weight="700" text-anchor="middle">No scheduled events for this date.</text>` +
          `<text x="${IMAGE_WIDTH / 2}" y="${contentTop + 162}" fill="${GREY}" font-family="${FONT_FAMILY}" font-size="20" text-anchor="middle">Updated directly from JanaVignanam.</text>`,
      );
    } else {
      let y = contentTop;
      pageItems.forEach((item) => {
        const blockH = item.bodyHeight;
        parts.push(
          `<rect x="64" y="${y}" width="${IMAGE_WIDTH - 128}" height="${blockH}" rx="8" fill="${BLACK}"/>`,
        );
        parts.push(
          textLinesSvg(
            item.timeLines,
            94,
            y + 46,
            Math.round(timeFontSize * 1.3),
            {
              fill: YELLOW,
              fontSize: timeFontSize,
              fontWeight: 800,
            },
          ),
        );
        parts.push(
          renderEventDetails(
            item,
            340,
            y + 48,
            {
              title: WHITE,
              venue: WHITE,
              detail: GREY,
              purpose: GREY,
              pillBg: BLACK,
              pillBorder: YELLOW,
              pillText: YELLOW,
            },
            titleFontSize,
            detailFontSize,
          ),
        );
        y += blockH + blockGap;
      });
    }

    // Small black JanaVignanam footer
    parts.push(
      `<line x1="64" y1="${footerTop}" x2="${IMAGE_WIDTH - 64}" y2="${footerTop}" stroke="${BLACK}" stroke-width="2"/>`,
    );
    parts.push(
      `<text x="64" y="${footerTop + 44}" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" letter-spacing="1">${escapeXml(SCHEDULE_FOOTER)}</text>`,
    );
    if (totalPages > 1) {
      parts.push(
        `<text x="${IMAGE_WIDTH - 64}" y="${footerTop + 44}" fill="${BLACK}" font-family="${FONT_FAMILY}" font-size="20" font-weight="700" text-anchor="end">Page ${pageNum} of ${totalPages}</text>`,
      );
    }

    return { page: pageNum, totalPages, svg: wrapSvg(parts.join('')) };
  });
}

/** TEMPLATE 5 — Minimal Agenda */
function renderTemplate5Pages(
  events: PublicScheduleEvent[],
  heading: string,
  displayDate: string,
): RenderedSchedulePage[] {
  const titleFontSize = 26;
  const detailFontSize = 20;
  const timeFontSize = 20;
  const rowPadY = 22;
  const prepared = events.map((ev) =>
    prepareEvent(ev, {
      timeWidth: 215,
      contentWidth: 645,
      timeFontSize,
      titleFontSize,
      detailFontSize,
      rowPadY,
    }),
  );
  const contentTop = 290;
  const footerTop = 1250;
  const pages = paginateEvents(prepared, footerTop - contentTop - 24, 0);
  const totalPages = pages.length;

  return pages.map((pageItems, pageIdx) => {
    const pageNum = pageIdx + 1;
    const parts: string[] = [];
    // Black background
    parts.push(
      `<rect x="0" y="0" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" fill="${BLACK}"/>`,
    );
    // Thin yellow outer border
    parts.push(
      `<rect x="32" y="32" width="${IMAGE_WIDTH - 64}" height="${IMAGE_HEIGHT - 64}" fill="none" stroke="${YELLOW}" stroke-width="2.5"/>`,
    );
    // MP name in yellow, subtitle in white
    parts.push(
      `<text x="78" y="106" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="38" font-weight="800">${escapeXml(MP_NAME)}</text>`,
    );
    parts.push(
      `<text x="78" y="148" fill="${WHITE}" font-family="${FONT_FAMILY}" font-size="23" font-weight="500">${escapeXml(MP_SUBTITLE)}</text>`,
    );
    // Heading in white, date in yellow
    parts.push(
      `<text x="78" y="216" fill="${WHITE}" font-family="${FONT_FAMILY}" font-size="32" font-weight="800" letter-spacing="2">${escapeXml(heading)}</text>`,
    );
    parts.push(
      `<text x="78" y="258" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="23" font-weight="600">${escapeXml(displayDate)}</text>`,
    );
    parts.push(
      `<line x1="78" y1="282" x2="${IMAGE_WIDTH - 78}" y2="282" stroke="${YELLOW}" stroke-width="2"/>`,
    );

    if (!pageItems.length) {
      parts.push(renderEmptyMessage(contentTop, WHITE, YELLOW, GREY));
    } else {
      let y = contentTop;
      pageItems.forEach((item, idx) => {
        if (idx > 0) {
          parts.push(
            `<line x1="78" y1="${y}" x2="${IMAGE_WIDTH - 78}" y2="${y}" stroke="${YELLOW}" stroke-width="1.25"/>`,
          );
        }
        // Left column: time
        parts.push(
          textLinesSvg(
            item.timeLines,
            78,
            y + rowPadY + 21,
            Math.round(timeFontSize * 1.3),
            {
              fill: YELLOW,
              fontSize: timeFontSize,
              fontWeight: 700,
            },
          ),
        );
        // Right column: details (no card background)
        parts.push(
          renderEventDetails(
            item,
            345,
            y + rowPadY + 23,
            {
              title: WHITE,
              venue: WHITE,
              detail: GREY,
              purpose: GREY,
              pillBg: BLACK,
              pillBorder: YELLOW,
              pillText: YELLOW,
            },
            titleFontSize,
            detailFontSize,
          ),
        );
        y += item.bodyHeight;
      });
    }

    // Minimal footer
    parts.push(
      `<line x1="78" y1="${footerTop}" x2="${IMAGE_WIDTH - 78}" y2="${footerTop}" stroke="${YELLOW}" stroke-width="1.5"/>`,
    );
    parts.push(
      `<text x="78" y="${footerTop + 42}" fill="${YELLOW}" font-family="${FONT_FAMILY}" font-size="21" font-weight="800" letter-spacing="1">${escapeXml(SCHEDULE_FOOTER)}</text>`,
    );
    if (totalPages > 1) {
      parts.push(
        `<text x="${IMAGE_WIDTH - 78}" y="${footerTop + 42}" fill="${GREY}" font-family="${FONT_FAMILY}" font-size="19" font-weight="600" text-anchor="end">Page ${pageNum} of ${totalPages}</text>`,
      );
    }

    return { page: pageNum, totalPages, svg: wrapSvg(parts.join('')) };
  });
}

export function buildScheduleSvgs(params: {
  templateId: number;
  date: string;
  events: PublicScheduleEvent[];
  revisions?: Array<{ id: string; revision: number; updatedAt: string }>;
  now?: Date;
}): RenderedScheduleImageSet {
  const templateId = normalizeTemplateId(params.templateId);
  const template = SCHEDULE_TEMPLATES.find((t) => t.id === templateId)!;
  const heading = scheduleHeadingForDate(params.date, params.now || new Date());
  const displayDate = formatDisplayDate(params.date);
  const revisionHash = revisionHashOf(
    params.date,
    templateId,
    params.events,
    params.revisions || [],
  );

  let rendered: RenderedSchedulePage[];
  switch (templateId) {
    case 2:
      rendered = renderTemplate2Pages(params.events, heading, displayDate);
      break;
    case 3:
      rendered = renderTemplate3Pages(params.events, heading, displayDate);
      break;
    case 4:
      rendered = renderTemplate4Pages(params.events, heading, displayDate);
      break;
    case 5:
      rendered = renderTemplate5Pages(params.events, heading, displayDate);
      break;
    case 1:
    default:
      rendered = renderTemplate1Pages(params.events, heading, displayDate);
      break;
  }

  return {
    templateId,
    templateLabel: template.label,
    date: params.date,
    displayDate,
    heading,
    revisionHash,
    totalPages: rendered.length,
    pages: rendered.map((page) => ({
      ...page,
      filename: suggestedScheduleFilename(
        params.date,
        templateId,
        page.page,
        page.totalPages,
      ),
    })),
  };
}

function findBrowserExecutable(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.BROWSER_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean) as string[];
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return null;
}

async function rasterizeWithRsvgConvert(svg: string): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'jv-rsvg-'));
  const svgPath = join(dir, 'schedule.svg');
  const pngPath = join(dir, 'schedule.png');
  try {
    await writeFile(svgPath, svg, 'utf8');
    await execFileAsync(
      'rsvg-convert',
      [
        '-w',
        String(IMAGE_WIDTH),
        '-h',
        String(IMAGE_HEIGHT),
        '-f',
        'png',
        '-o',
        pngPath,
        svgPath,
      ],
      { timeout: 15000 },
    );
    const png = await readFile(pngPath);
    if (png.length < 100 || png[0] !== 0x89 || png[1] !== 0x50) {
      throw new Error('rsvg-convert produced an invalid PNG');
    }
    return png;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function rasterizeWithBrowser(
  svg: string,
  executable: string,
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'jv-browser-'));
  const htmlPath = join(dir, 'schedule.html');
  const pngPath = join(dir, 'schedule.png');
  const userDataDir = join(dir, 'profile');
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><style>` +
    `*{margin:0;padding:0;box-sizing:border-box;}html,body{width:${IMAGE_WIDTH}px;height:${IMAGE_HEIGHT}px;overflow:hidden;background:#0B0B0B;}` +
    `svg{display:block;width:${IMAGE_WIDTH}px;height:${IMAGE_HEIGHT}px;}` +
    `</style></head><body>${svg}</body></html>`;
  try {
    await writeFile(htmlPath, html, 'utf8');
    const fileUrl = `file:///${htmlPath.replace(/\\/g, '/')}`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        executable,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-sandbox',
          '--disable-dev-shm-usage',
          '--disable-background-networking',
          '--disable-component-update',
          '--disable-extensions',
          '--disable-sync',
          '--hide-scrollbars',
          `--user-data-dir=${userDataDir}`,
          `--window-size=${IMAGE_WIDTH},${IMAGE_HEIGHT}`,
          `--screenshot=${pngPath}`,
          fileUrl,
        ],
        { stdio: 'ignore', windowsHide: true },
      );

      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearInterval(poller);
        clearTimeout(timer);
        if (child.exitCode === null) {
          try {
            child.kill();
          } catch {
            // ignore
          }
        }
        if (err) reject(err);
        else resolve();
      };

      const poller = setInterval(() => {
        if (existsSync(pngPath)) {
          // Small settle wait so OS flushes file bytes completely
          setTimeout(() => done(), 120);
        }
      }, 100);

      const timer = setTimeout(() => {
        if (existsSync(pngPath)) done();
        else done(new Error('Browser screenshot timed out'));
      }, 20000);

      child.once('error', (err) => done(err));
      child.once('exit', (code) => {
        if (existsSync(pngPath)) done();
        else
          done(
            new Error(
              `Browser exited with code ${String(code)} without creating PNG`,
            ),
          );
      });
    });

    const png = await readFile(pngPath);
    if (png.length < 100 || png[0] !== 0x89 || png[1] !== 0x50) {
      throw new Error('Browser renderer produced an invalid PNG');
    }
    return png;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Converts a deterministic 1080x1350 SVG to a PNG buffer using available
 * system rendering engines with full English + Telugu shaping:
 * 1. rsvg-convert (librsvg + Pango + HarfBuzz, used in Railway Docker)
 * 2. Chromium / Edge headless (DirectWrite / HarfBuzz)
 */
export async function rasterizeScheduleSvg(
  svg: string,
  cacheKey?: string,
): Promise<Buffer> {
  if (cacheKey) {
    const cached = getCachedPng(cacheKey);
    if (cached) return cached;
  }

  let png: Buffer | null = null;
  let lastError: unknown = null;

  try {
    png = await rasterizeWithRsvgConvert(svg);
  } catch (err) {
    lastError = err;
  }

  if (!png) {
    const browser = findBrowserExecutable();
    if (browser) {
      try {
        png = await rasterizeWithBrowser(svg, browser);
      } catch (err) {
        lastError = err;
      }
    }
  }

  if (!png) {
    throw new Error(
      `PNG renderer is unavailable (${lastError instanceof Error ? lastError.message : 'no rsvg-convert or headless browser found'}).`,
    );
  }

  if (cacheKey) setCachedPng(cacheKey, png);
  return png;
}

export async function renderSchedulePngSet(params: {
  templateId: number;
  date: string;
  events: PublicScheduleEvent[];
  revisions?: Array<{ id: string; revision: number; updatedAt: string }>;
  now?: Date;
  page?: number;
}): Promise<RenderedScheduleImageSet> {
  const set = buildScheduleSvgs(params);
  const targetPages = params.page
    ? set.pages.filter((p) => p.page === params.page)
    : set.pages;
  for (const page of targetPages) {
    const cacheKey = `${set.date}:${set.templateId}:${set.revisionHash}:${page.page}/${set.totalPages}`;
    page.png = await rasterizeScheduleSvg(page.svg, cacheKey);
  }
  return {
    ...set,
    pages: targetPages,
  };
}
