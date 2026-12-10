// ─── Hardness Testing report PDF generator ───
// NINTH main report module. Follows the SAME design standards as the
// Vessel / Tank / Piping / VBT / ECT family: identical font family and
// sizes, heading hierarchy, light-blue table headers, borders, margins and
// the shared page header (ArunTech logo | company name + title | client
// logo) and "Page N" footer.
//
// CLIENT INSTRUCTION — NO FRONT PAGE, NO TABLE OF CONTENTS:
//   The Hardness report begins DIRECTLY with "1. Item Description Details"
//   on page 1. There is no cover page, no ToC, and no blank placeholder
//   pages. Page numbering starts at 1 on that first section page and runs
//   sequentially — no two-pass generation is needed without a ToC.
//
// Report sequence (the Hardness reference format):
//   1  Item Description Details
//   2  Instrument Used
//   3  Hardness Testing Method Images   (fixed method illustrations)
//   4  Inspection Summary               (summary info + readings matrix
//                                         with automatic averages)
//   5  Purpose                          (rich text, reference default)
//   6  Calibration Standard
//   7  Reference Documents              (fixed, read-only)
//   8  Personnel Qualification and Certification
//   9  Hardness Tester Calibration Certificate (upload — one per page slot)
import PDFDocument from "pdfkit";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import {
  MARGIN,
  FONT_BOLD,
  FONT_REGULAR,
  FONT_ITALIC,
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  fitInside,
  parseRt1,
  drawRichBlock,
  richBlockHeight,
  drawPhotoCell,
  type PdfRtSeg,
} from "./pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
} from "@/lib/report-frontpage";
import {
  normalizeHardnessFormState,
  hardnessColumnAverage,
  hardnessInstrumentType,
  hardnessUnit,
  HARDNESS_MEASUREMENT_COLUMNS,
  HARDNESS_REFERENCE_DOCUMENTS,
  type HardnessFormState,
  type HardnessResultGroup,
} from "@/lib/hardness-form";

type Doc = PDFDocument.PDFDocument;

const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;
const CONTENT_BOTTOM = PAGE_H - 46;

// ── Font sizes — the same hierarchy as the Piping / Vessel / Tank / VBT /
//    ECT family (main 16 / sub 14 / body 12); tables print at 12 pt.
const FONT_SIZE_MAIN = 16;
const FONT_SIZE_SUB = 14;
const FONT_SIZE_BODY = 12;
const FONT_SIZE_TABLE = 12;
const USABLE_W = PAGE_W - 2 * MARGIN;

// Same greys / fills as the family.
const TABLE_BORDER = "#000000";
const LIGHT_BLUE_FILL = "#f1f4f9"; // existing light-blue table header/label fill
const CONTENT_TEXT = "#2b2b2b";

const HARDNESS_REPORT_TITLE = "HARDNESS TESTING";

function registerFonts(doc: Doc) {
  const cdir = "/usr/share/fonts/truetype/english";
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  // Italic faces — used by the rich-text Purpose block and the certificate
  // captions; registered under the SAME names the pipeline-report family
  // resolves (FONT_ITALIC / FONT_BOLD_ITALIC → "Calibri-Italic" etc.).
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri-Italic", join(cdir, "Carlito-Italic.ttf"));
  if (existsSync(join(cdir, "Carlito-BoldItalic.ttf"))) doc.registerFont("Calibri-BoldItalic", join(cdir, "Carlito-BoldItalic.ttf"));
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function fmtDMY(d: Date | string | null | undefined): string {
  if (!d) return "";
  try {
    const dt = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dt.getTime())) return String(d);
    const dd = String(dt.getDate()).padStart(2, "0");
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${dt.getFullYear()}`;
  } catch {
    return String(d);
  }
}

// ─── Local word-wrap for table cells (plain strings) ───
// Line-aware: explicit "\n" line breaks (e.g. the personnel qualification
// block) start a NEW wrapped segment instead of being flattened.
function wrapCell(doc: Doc, text: string, maxW: number, font: string, size: number): string[] {
  doc.font(font).fontSize(size);
  const out: string[] = [];
  for (const seg of String(text ?? "").split("\n")) {
    const words = seg.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) {
      out.push("");
      continue;
    }
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const attempt = cur ? `${cur} ${w}` : w;
      if (doc.widthOfString(attempt) <= maxW || !cur) cur = attempt;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    out.push(...lines);
  }
  return out;
}

// ═══ Entry point — single pass (no ToC, so no two-pass generation) ═══
export async function generateHardnessReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const report = await db.hardnessInspection.findUnique({
    where: { id: reportId },
    include: {
      client: {
        select: {
          id: true, name: true, logoPath: true,
          contactName: true, contactPhone: true, contactEmail: true, address: true,
        },
      },
      plant: { select: { id: true, name: true, location: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`Hardness report not found: ${reportId}`);

  const state: HardnessFormState = normalizeHardnessFormState(safeParse(report.formState));

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — Hardness Testing`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(writable);
  registerFonts(doc);

  // ── Logos — uploaded logoPath first, then the normalized-name map ──
  const serviceLogoPath = findServiceLogo();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mappedFile = resolveClientLogo(report.client.name);
    clientLogoPath = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const logoPrepared = new Map<string, Buffer>();
  for (const lp of [serviceLogoPath, clientLogoPath]) {
    if (!lp || logoPrepared.has(lp)) continue;
    const prepared = await loadEmbeddableImage(lp);
    if (prepared) logoPrepared.set(lp, prepared);
  }
  const logoImageCache = new Map<string, { buf: Buffer; dims: { w: number; h: number } }>();

  const logoH = FRONT_LOGO_BOX_PORTRAIT.h;
  const logoW = FRONT_LOGO_BOX_PORTRAIT.w;
  const PAGE_HEADER_GAP_BELOW = 6;

  const drawLogoInBox = (logoPath: string | null, boxX: number, boxY: number, boxW: number, boxH: number, fallbackText: string) => {
    const hasLogo = Boolean(logoPath && existsSync(logoPath));
    if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
    if (logoPath && hasLogo) {
      try {
        let cached = logoImageCache.get(logoPath);
        if (!cached) {
          const prepared = logoPrepared.get(logoPath);
          const buf = prepared ?? readFileSync(logoPath);
          cached = { buf, dims: imageSize(buf, doc) };
          logoImageCache.set(logoPath, cached);
        }
        const logoBuf = cached.buf;
        const dims = cached.dims;
        if (dims.w > 0 && dims.h > 0) {
          const availW = boxW * 0.92;
          const availH = boxH * 0.88;
          const ratio = Math.min(availW / dims.w, availH / dims.h);
          const drawW = dims.w * ratio;
          const drawH = dims.h * ratio;
          doc.image(logoBuf, boxX + (boxW - drawW) / 2, boxY + (boxH - drawH) / 2, {
            width: drawW, height: drawH,
          });
        } else {
          doc.image(logoBuf, boxX + 4, boxY + 4, { fit: [boxW - 8, boxH - 8], align: "center", valign: "center" });
        }
      } catch {
        doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
        doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
      }
    } else {
      doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
      doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
    }
    doc.fillColor("#000");
  };

  // ── THE shared page header — the SAME arrangement as VBT / ECT /
  //    Piping / Vessel / Tank, on page 1 AND every following page:
  //    [ArunTech logo | company name (blue) / HARDNESS TESTING | client
  //    logo]. Under the logo band a slim identification line carries the
  //    report number and inspection date on every page (header furniture —
  //    the client instruction removed the front PAGE, not the report
  //    identification).
  const drawPageHeader = (topY: number): number => {
    const hPad = 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = USABLE_W - 2 * (logoW + hPad);
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + 21, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(HARDNESS_REPORT_TITLE, centerX, topY + 40, { width: centerW, align: "center" });
    doc.fillColor("#000");
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, PAGE_W - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    // No Report No. / Date line anywhere in the final report (client
    // instruction) — the header keeps only the logos, company name and
    // title, and the rule sits directly beneath them with no blank row.
    let below = topY + logoH + PAGE_HEADER_GAP_BELOW;
    doc.moveTo(MARGIN, below).lineTo(PAGE_W - MARGIN, below).stroke("#999");
    return below + 8;
  };

  function drawPageFooter(doc: Doc, pageNo: number): void {
    const pg: any = doc.page as any;
    const margins = pg.margin ?? pg.margins;
    const prevBottom = margins.bottom;
    margins.bottom = 14;
    doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#333");
    doc.text(`Page ${pageNo}`, MARGIN, PAGE_H - 30, { width: USABLE_W, align: "center", lineBreak: false });
    margins.bottom = prevBottom;
    doc.fillColor("#000");
  }

  const photoBuf = new Map<string, Buffer | null>();
  const loadPhoto = async (id: string): Promise<Buffer | null> => {
    if (photoBuf.has(id)) return photoBuf.get(id)!;
    const rec = report.photos.find((p) => p.id === id);
    let buf: Buffer | null = null;
    if (rec) {
      try { buf = await loadEmbeddableImage(rec.filePath); } catch { buf = null; }
    }
    photoBuf.set(id, buf);
    return buf;
  };
  const photosIn = (category: string) =>
    report.photos
      .filter((p) => p.category === category)
      .sort((a, b) => a.sortOrder - b.sortOrder);

  // ── PAGE 1 — begins DIRECTLY with section 1 (no front page, no ToC) ──
  // Content top on a fresh page (the standard header's rule + gap). Every
  // full-page grid geometry is measured from here so a photograph placed on
  // a PARTIALLY filled page keeps exactly the standard full-page size.
  const HEADER_CONTENT_TOP = MARGIN + logoH + PAGE_HEADER_GAP_BELOW + 8;
  let pageNo = 1;
  let y = drawPageHeader(MARGIN);
  drawPageFooter(doc, pageNo);

  const addHardnessPage = (): number => {
    doc.addPage();
    pageNo += 1;
    y = drawPageHeader(MARGIN); // same standard header on EVERY page
    drawPageFooter(doc, pageNo); // ...and the "Page N" footer on EVERY page
    return y;
  };

  // ── section helpers (same pattern as the family; no ToC recording) ──
  const sectionHeading = (num: string, title: string): void => {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
    doc.text(`${num}. ${title}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
    y += FONT_SIZE_SUB + 10;
    doc.fillColor("#000");
  };
  const ensureSpace = (minSpace: number): void => {
    if (y + minSpace > CONTENT_BOTTOM) {
      addHardnessPage();
    }
  };
  const cellPad = 5;
  const lineH = 13;

  // Fixed-format two-column table: label cell (light blue) + value cell —
  // the family's standard label/value table (Sections 1, 2, 6).
  const drawTwoColTable = (rows: Array<[string, string]>, labelW = USABLE_W * 0.38): void => {
    const valueW2 = USABLE_W - labelW;
    for (const [label, value] of rows) {
      const labelLines = wrapCell(doc, label, labelW - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE);
      const valueLines = wrapCell(doc, value, valueW2 - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE);
      const rowH = Math.max(22, Math.max(labelLines.length, valueLines.length) * lineH + 2 * cellPad);
      if (y + rowH > CONTENT_BOTTOM) { addHardnessPage(); }
      doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + labelW, y, valueW2, rowH).stroke(TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let ly = y + (rowH - labelLines.length * lineH) / 2 + 2;
      for (const ln of labelLines) {
        doc.text(ln, MARGIN + cellPad, ly, { width: labelW - 2 * cellPad, lineBreak: false });
        ly += lineH;
      }
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      ly = y + (rowH - valueLines.length * lineH) / 2 + 2;
      for (const ln of valueLines) {
        doc.text(ln, MARGIN + labelW + cellPad, ly, { width: valueW2 - 2 * cellPad, lineBreak: false });
        ly += lineH;
      }
      doc.fillColor("#000");
      y += rowH;
    }
    y += 14;
  };

  // Generic multi-column bordered table with a light-blue header row.
  const drawDataTable = (
    headers: string[],
    widths: number[],
    rowsData: Array<{ cells: string[] }>,
    opts: { align?: Array<"left" | "center">; minRowH?: number } = {},
  ): void => {
    // Serial-number headings ("Sl. No.", "Item Tag. No.", ...) get enough
    // column width and, when still too wide, wrap NATURALLY onto two
    // centred lines INSIDE the header cell — never overlapping the
    // neighbouring column or the row below (the header height grows to fit).
    const headLineH = 13;
    const headLines = headers.map((h, c) =>
      wrapCell(doc, h, widths[c] - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE));
    const headH = Math.max(22, Math.max(...headLines.map((l) => l.length)) * headLineH + 2 * cellPad);
    if (y + headH > CONTENT_BOTTOM) { addHardnessPage(); }
    let x = MARGIN;
    for (let c = 0; c < headers.length; c++) {
      doc.rect(x, y, widths[c], headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      let hy = y + (headH - headLines[c].length * headLineH) / 2 + 2;
      for (const ln of headLines[c]) {
        doc.text(ln, x + cellPad, hy, {
          width: widths[c] - 2 * cellPad, align: "center", lineBreak: false,
        });
        hy += headLineH;
      }
      x += widths[c];
    }
    doc.fillColor("#000");
    y += headH;
    for (const r of rowsData) {
      const cellLines = r.cells.map((cell, c) =>
        wrapCell(doc, cell, widths[c] - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE));
      const rowH = Math.max(opts.minRowH ?? 22, Math.max(...cellLines.map((l) => l.length)) * lineH + 2 * cellPad);
      if (y + rowH > CONTENT_BOTTOM) { addHardnessPage(); }
      x = MARGIN;
      for (let c = 0; c < r.cells.length; c++) {
        doc.rect(x, y, widths[c], rowH).stroke(TABLE_BORDER);
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000000");
        const lines = cellLines[c];
        let ly = y + (rowH - lines.length * lineH) / 2 + 2;
        for (const ln of lines) {
          doc.text(ln, x + cellPad, ly, {
            width: widths[c] - 2 * cellPad,
            align: opts.align?.[c] ?? "left",
            lineBreak: false,
          });
          ly += lineH;
        }
        x += widths[c];
      }
      doc.fillColor("#000");
      y += rowH;
    }
    y += 14;
  };

  // ═══ 1. ITEM DESCRIPTION DETAILS — one table row per item entry ═══
  // The editor supports unlimited rows (Add Row (+) above the table); every
  // stored row prints here with the same three columns and widths.
  {
    ensureSpace(150);
    sectionHeading("1", "Item Description Details");
    const tagW = USABLE_W * 0.26;
    const descW = USABLE_W * 0.42;
    drawDataTable(
      ["Item Tag. No.", "Item Description", "Item MOC"],
      [tagW, descW, USABLE_W - tagW - descW],
      state.items.map((it) => ({ cells: [it.itemTagNo, it.itemDescription, it.itemMoc] })),
      { align: ["left", "left", "left"] },
    );
  }

  // ═══ 2. INSTRUMENT USED ═══
  {
    ensureSpace(120);
    sectionHeading("2", "Instrument Used");
    drawTwoColTable([
      ["Instrument Make & Model", state.instrument.makeModel],
      ["Instrument Sl. No.", state.instrument.slNo],
      ["Type of Instrument", hardnessInstrumentType(state)],
    ]);
  }

  // ═══ 3. HARDNESS TESTING METHOD IMAGES — USER uploads only ═══
  // Exactly the Vessel photograph presentation (renderPhotosGallery): the
  // gallery starts on its OWN fresh page, SIX photographs per page in a 2×3
  // grid, each inside ONE combined bordered cell with the automatic
  // "Figure N" number and the optional user caption ABOVE the photograph
  // (drawPhotoCell — fit, never stretch/crop; portrait and landscape both
  // keep their aspect ratio). More than six photographs continue onto
  // further pages with the identical grid. No fixed reference images — the
  // section shows only what the user uploaded; with nothing uploaded the
  // heading stays (the numbered section order is fixed) with a note.
  {
    ensureSpace(120);
    sectionHeading("3", "Hardness Testing Method Images");
    const methodPhotos = photosIn("METHOD");
    if (methodPhotos.length === 0) {
      doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text("No method photographs uploaded yet.", MARGIN, y, { width: USABLE_W, lineBreak: false });
      doc.fillColor("#000");
      y += 30;
    } else {
      const photoBufs: Array<Buffer | null> = await Promise.all(
        methodPhotos.map((p) => loadPhoto(p.id)),
      );
      const GRID_COLS = 2;              // photographs per row
      const ROWS_PER_FULL_PAGE = 3;     // → six photographs per full page
      const gapX = 12;
      const gapY = 12;
      const captionH = 36; // figure number + caption strip above each photo
      const cellW = Math.floor((USABLE_W - (GRID_COLS - 1) * gapX) / GRID_COLS);
      // STANDARD row height — measured once from a FULL page. Every row on
      // every page (full or partial) uses exactly this size, so a photograph
      // placed into leftover space keeps the standard six-image dimensions
      // and presentation: never enlarged, never shrunk.
      const stdRowH = Math.floor(
        (CONTENT_BOTTOM - HEADER_CONTENT_TOP - (ROWS_PER_FULL_PAGE - 1) * gapY) / ROWS_PER_FULL_PAGE,
      );
      const photoBoxH = stdRowH - captionH;
      // Draw ONE row (up to two photographs) at (y). A partial row keeps the
      // standard cell geometry and left-to-right order.
      const drawPhotoRow = (group: typeof methodPhotos, rowTop: number, firstIndex: number): void => {
        group.forEach((photo, g) => {
          const px = MARGIN + g * (cellW + gapX);
          drawPhotoCell(
            doc,
            photo as unknown as Parameters<typeof drawPhotoCell>[1],
            px, rowTop, cellW, photoBoxH,
            FONT_REGULAR,
            photoBufs[firstIndex + g],
            { figureNo: firstIndex + g + 1, hideFilenameFallback: true, captionStripH: captionH, combinedBorder: true, centeredCaption: true },
          );
        });
      };
      // 1) Fill the CURRENT page first: rows that still fit here carry the
      //    next photographs at the standard size (a fresh page is started
      //    ONLY when not even one standard row fits).
      let idx = 0;
      let rowsLeft = Math.max(
        0,
        Math.floor((CONTENT_BOTTOM - y + gapY) / (stdRowH + gapY)),
      );
      while (idx < methodPhotos.length && rowsLeft >= 1) {
        const group = methodPhotos.slice(idx, idx + GRID_COLS);
        drawPhotoRow(group, y, idx);
        idx += group.length;
        y += stdRowH + gapY;
        rowsLeft -= 1;
      }
      // 2) Remaining photographs continue on fresh pages — the standard
      //    six-per-page grid (three standard rows), no wasted space.
      while (idx < methodPhotos.length) {
        y = addHardnessPage();
        const rows = Math.min(ROWS_PER_FULL_PAGE, Math.ceil((methodPhotos.length - idx) / GRID_COLS));
        for (let r = 0; r < rows; r++) {
          const group = methodPhotos.slice(idx, idx + GRID_COLS);
          if (group.length === 0) break;
          drawPhotoRow(group, y, idx);
          idx += group.length;
          y += stdRowH + gapY;
        }
      }
      y += 8;
    }
  }

  // ═══ 4. INSPECTION SUMMARY ═══
  {
    ensureSpace(200);
    sectionHeading("4", "Inspection Summary");

    // 4a — summary information (label light-blue + value).
    const unitStr = hardnessUnit(state);
    drawTwoColTable([
      ["MOC", state.summary.moc],
      ["Acceptance Criteria", state.summary.acceptanceCriteria],
      ["Value", [state.summary.acceptanceValue, unitStr].filter(Boolean).join(" ")],
    ]);

    // 4b/4c — the readings matrix: ONE bordered grid per joint, in the
    // reference's exact column order (Sl.No. | Description | Joint No. |
    // Parent Metal-1 | HAZ-1 | Weld | HAZ-2 | Parent Metal-2 | Result).
    // Every joint holds its OWN reading rows — unlimited via Add Reading (+)
    // in the editor — each with its own Accept / Reject selection, plus the
    // computed Average row (never stored, never typed over; empty readings
    // are ignored). Sl.No. / Description / Joint No. span the joint's
    // reading rows so a joint always reads as ONE group. A block that fits
    // stays whole on its page (a joint's rows are never separated from their
    // identification); only a block taller than a full page splits at a
    // reading-row boundary with the column headings repeated.
    const idW = 40;     // Sl.No. — heading fits with a clear margin
    const descW = 90;   // Description — wide enough for long words
    // ("Circumferential") to wrap at WORD boundaries, never mid-word
    const jointW = 56;  // Joint No.
    const resultW = 52;
    const measW = Math.floor(
      (USABLE_W - idW - descW - jointW - resultW) / HARDNESS_MEASUREMENT_COLUMNS.length,
    );
    const resultW2 = USABLE_W - idW - descW - jointW - measW * HARDNESS_MEASUREMENT_COLUMNS.length;
    const widths = [idW, descW, jointW, ...HARDNESS_MEASUREMENT_COLUMNS.map(() => measW), resultW2];
    const unitSuffix = unitStr ? ` (${unitStr})` : "";
    const headers = [
      "Sl.No.", "Description", "Joint No.",
      ...HARDNESS_MEASUREMENT_COLUMNS.map((c) => `${c.label}${unitSuffix}`),
      "Result",
    ];
    const headFontSize = 9;
    const headLineH = 11;
    const headH = Math.max(
      24,
      Math.max(...headers.map((h, c) =>
        wrapCell(doc, h, widths[c] - 2 * cellPad, FONT_BOLD, headFontSize).length,
      )) * headLineH + 2 * cellPad,
    );
    const freshPageAvail = CONTENT_BOTTOM - HEADER_CONTENT_TOP;

    const drawHeaderRow = (): void => {
      let x = MARGIN;
      for (let c = 0; c < headers.length; c++) {
        doc.rect(x, y, widths[c], headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.font(FONT_BOLD).fontSize(headFontSize).fillColor("#000");
        const hs = wrapCell(doc, headers[c], widths[c] - 2 * cellPad, FONT_BOLD, headFontSize);
        let hy = y + (headH - hs.length * headLineH) / 2 + 2;
        for (const ln of hs) {
          doc.text(ln, x + cellPad, hy, { width: widths[c] - 2 * cellPad, align: "center", lineBreak: false });
          hy += headLineH;
        }
        x += widths[c];
      }
      doc.fillColor("#000");
      y += headH;
    };

    const rowHeightOf = (row: { values: Record<string, string>; result: string }): number => {
      const measLines = HARDNESS_MEASUREMENT_COLUMNS.map((c) =>
        wrapCell(doc, row.values[c.key] ?? "", measW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE).length);
      const resLines = wrapCell(doc, row.result ?? "", resultW2 - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE).length;
      return Math.max(24, Math.max(...measLines, resLines) * lineH + 2 * cellPad);
    };

    // Draws the identification cells (Sl.No. / Description / Joint No.) as
    // one rowspan block beside `height` worth of reading rows.
    const drawIdentification = (group: HardnessResultGroup, height: number, withText: boolean): void => {
      const idLines = withText ? wrapCell(doc, group.slNo, idW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE) : [""];
      const descLines = withText ? wrapCell(doc, group.description, descW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE) : [""];
      const jointLines = withText ? wrapCell(doc, group.jointNo, jointW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE) : [""];
      const cells = [
        { w: idW, lines: idLines, align: "center" as const },
        { w: descW, lines: descLines, align: "left" as const },
        { w: jointW, lines: jointLines, align: "center" as const },
      ];
      let x = MARGIN;
      for (const cell of cells) {
        doc.rect(x, y, cell.w, height).stroke(TABLE_BORDER);
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        let ly = y + (height - cell.lines.length * lineH) / 2 + 2;
        for (const ln of cell.lines) {
          doc.text(ln, x + cellPad, ly, { width: cell.w - 2 * cellPad, align: cell.align, lineBreak: false });
          ly += lineH;
        }
        x += cell.w;
      }
      doc.fillColor("#000");
    };

    const drawAverageRow = (group: HardnessResultGroup): void => {
      const avgSpanW = idW + descW + jointW;
      // The Average row never orphans at the very bottom edge — continue it
      // on a fresh page when there is no room to finish it here.
      if (y + 26 > CONTENT_BOTTOM) { addHardnessPage(); }
      doc.rect(MARGIN, y, avgSpanW, 26).stroke(TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      doc.text("Average", MARGIN + cellPad, y + 8, { width: avgSpanW - 2 * cellPad, lineBreak: false });
      let x = MARGIN + avgSpanW;
      for (const col of HARDNESS_MEASUREMENT_COLUMNS) {
        doc.rect(x, y, measW, 26).stroke(TABLE_BORDER);
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        const avg = hardnessColumnAverage(group, col.key);
        doc.text(avg, x + cellPad, y + 8, { width: measW - 2 * cellPad, align: "center", lineBreak: false });
        x += measW;
      }
      doc.rect(x, y, resultW2, 26).stroke(TABLE_BORDER);
      doc.fillColor("#000");
      y += 26;
    };

    // One reading row WITHOUT the identification columns (used when the
    // identification rowspan was drawn separately).
    const drawReadingRowOnly = (row: { values: Record<string, string>; result: string }, rowH: number): void => {
      let x = MARGIN + idW + descW + jointW;
      for (const col of HARDNESS_MEASUREMENT_COLUMNS) {
        doc.rect(x, y, measW, rowH).stroke(TABLE_BORDER);
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        const lines = wrapCell(doc, row.values[col.key] ?? "", measW - 2 * cellPad, FONT_REGULAR, FONT_SIZE_TABLE);
        let ly = y + (rowH - lines.length * lineH) / 2 + 2;
        for (const ln of lines) {
          doc.text(ln, x + cellPad, ly, { width: measW - 2 * cellPad, align: "center", lineBreak: false });
          ly += lineH;
        }
        x += measW;
      }
      doc.rect(x, y, resultW2, rowH).stroke(TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      const resLines = wrapCell(doc, row.result ?? "", resultW2 - 2 * cellPad, FONT_BOLD, FONT_SIZE_TABLE);
      let rly = y + (rowH - resLines.length * lineH) / 2 + 2;
      for (const ln of resLines) {
        doc.text(ln, x + cellPad, rly, { width: resultW2 - 2 * cellPad, align: "center", lineBreak: false });
        rly += lineH;
      }
      doc.fillColor("#000");
      y += rowH;
    };

    const drawWholeBlock = (group: HardnessResultGroup): void => {
      drawHeaderRow();
      const rows = group.readings;
      const rowHs = rows.map((r) => rowHeightOf(r));
      const identH = rowHs.reduce((a, b) => a + b, 0);
      drawIdentification(group, identH, true);
      rows.forEach((row, r) => {
        drawReadingRowOnly(row, rowHs[r]);
      });
      drawAverageRow(group);
      y += 12;
    };

    const drawSplitBlock = (group: HardnessResultGroup): void => {
      // Block taller than a full page: split at reading-row boundaries, the
      // column headings repeat on every fragment, identification text rides
      // on the first fragment only.
      let idx = 0;
      let firstFragment = true;
      while (idx < group.readings.length) {
        addHardnessPage();
        drawHeaderRow();
        if (firstFragment) {
          let fitH = 0;
          let r = idx;
          while (r < group.readings.length && fitH + rowHeightOf(group.readings[r]) <= CONTENT_BOTTOM - y - 26) {
            fitH += rowHeightOf(group.readings[r]);
            r += 1;
          }
          if (r === idx) { r = idx + 1; }
          const identH = group.readings.slice(idx, r).reduce((a, rr) => a + rowHeightOf(rr), 0);
          drawIdentification(group, identH, true);
          for (let i = idx; i < r; i++) {
            drawReadingRowOnly(group.readings[i], rowHeightOf(group.readings[i]));
          }
          idx = r;
          firstFragment = false;
        } else {
          while (idx < group.readings.length && y + rowHeightOf(group.readings[idx]) + 26 <= CONTENT_BOTTOM) {
            drawReadingRowOnly(group.readings[idx], rowHeightOf(group.readings[idx]));
            idx += 1;
          }
        }
        if (idx >= group.readings.length) {
          drawAverageRow(group);
          y += 12;
        }
      }
    };

    for (const group of state.resultGroups) {
      const rows = group.readings.length > 0
        ? group.readings
        : [{ id: "", values: { pm1: "", haz1: "", weld: "", haz2: "", pm2: "" }, result: "" }];
      const rowHs = rows.map((r) => rowHeightOf(r));
      const blockH = headH + rowHs.reduce((a, b) => a + b, 0) + 26 + 12;
      if (blockH <= CONTENT_BOTTOM - y) {
        drawWholeBlock({ ...group, readings: rows });
      } else if (blockH <= freshPageAvail) {
        // Move the joint to the next page WHOLE — its readings are never
        // separated from each other or from their identification.
        addHardnessPage();
        drawWholeBlock({ ...group, readings: rows });
      } else {
        drawSplitBlock({ ...group, readings: rows });
      }
    }
    y += 2;
  }

  // ═══ 5. PURPOSE ═══
  // A normal professional paragraph directly under the heading — no border,
  // no box, no card container (client instruction). The text wraps to the
  // full page width, flows across pages, and keeps the rich formatting
  // (bold / italic / underline / highlight / colour / alignment) entered in
  // the editor. An empty purpose prints nothing below the heading.
  {
    sectionHeading("5", "Purpose");
    const segs: PdfRtSeg[] | null = parseRt1(state.purpose);
    const bodyText = state.purpose?.trim() ? state.purpose : "";
    if (segs) {
      const res = drawRichBlock(doc, MARGIN, y, USABLE_W, segs, FONT_SIZE_BODY, {
        lineH: lineH + 1,
        maxY: CONTENT_BOTTOM,
        onPageBreak: () => {
          drawPageFooter(doc, pageNo);
          return addHardnessPage();
        },
      });
      y = res.y + 14;
    } else if (bodyText) {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      const lines = wrapCell(doc, bodyText, USABLE_W, FONT_REGULAR, FONT_SIZE_BODY);
      if (y + lines.length * lineH > CONTENT_BOTTOM) { addHardnessPage(); }
      for (const ln of lines) {
        doc.text(ln, MARGIN, y, { width: USABLE_W, lineBreak: false });
        y += lineH;
      }
      doc.fillColor("#000");
      y += 14;
    }
  }

  // ═══ 6. CALIBRATION STANDARD ═══
  {
    ensureSpace(110);
    sectionHeading("6", "Calibration Standard");
    // Exactly the reference's two columns: parameter | verified record.
    drawDataTable(
      ["Reference-standard parameter", "Verified record"],
      [USABLE_W * 0.38, USABLE_W - USABLE_W * 0.38],
      [
        { cells: ["Calibration Standard", state.calibration.calibrationStandard] },
        { cells: ["Calibration", state.calibration.calibration] },
        { cells: ["Acceptance Criteria", state.calibration.acceptanceCriteria] },
      ],
    );
  }

  // ═══ 7. REFERENCE DOCUMENTS ═══
  // Fixed reference content — printed verbatim, never editable — presented
  // as a plain numbered bullet list (client instruction: NO table, no
  // borders, no boxes). Each document is its own bullet point; long
  // descriptions wrap naturally with a hanging indent under the standard
  // report font and size.
  {
    sectionHeading("7", "Reference Documents");
    const bulletIndent = 22; // number/bullet column; text hangs beneath it
    HARDNESS_REFERENCE_DOCUMENTS.forEach((refDoc, idx) => {
      const label = refDoc.description
        ? `${refDoc.title}: ${refDoc.description}`
        : refDoc.title;
      const lines = wrapCell(doc, label, USABLE_W - bulletIndent, FONT_REGULAR, FONT_SIZE_BODY);
      const blockH = lines.length * lineH + 4;
      if (y + blockH > CONTENT_BOTTOM) { addHardnessPage(); }
      // The bullet marker on its own line, text beside it with a hanging
      // indent — all without any borders or table cells.
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(`${idx + 1}.`, MARGIN, y, { lineBreak: false });
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      let ly = y;
      for (const ln of lines) {
        doc.text(ln, MARGIN + bulletIndent, ly, { width: USABLE_W - bulletIndent, lineBreak: false });
        ly += lineH;
      }
      doc.fillColor("#000");
      y += blockH;
    });
    y += 14;
  }

  // ═══ 8. PERSONNEL QUALIFICATION AND CERTIFICATION ═══
  {
    ensureSpace(140);
    sectionHeading("8", "Personnel Qualification and Certification");
    const slW = 52;     // "Sl. No." heading fits on one centred line
    const nameW = 118;  // adjacent column adjusted — total width unchanged
    const posW = 150;
    const qualW = USABLE_W - slW - nameW - posW;
    drawDataTable(
      ["Sl. No.", "Name", "Position", "Qualification"],
      [slW, nameW, posW, qualW],
      state.personnel.map((p, i) => ({
        cells: [String(i + 1), p.name, p.position, p.qualification],
      })),
      { align: ["center", "left", "left", "left"] },
    );
  }

  // ═══ 9. HARDNESS TESTER CALIBRATION CERTIFICATE ═══
  // EXACTLY the Vessel certification presentation: section heading on the
  // first certificate page, then TWO certificates per A4 portrait page in
  // FIXED half-page slots. Each certificate carries its automatic
  // "Certificate N" heading and its optional manual caption ABOVE the image
  // (the caption never replaces the heading), inside a fixed-height,
  // light-bordered image area — the same slot geometry on every page,
  // including a lone final certificate in the top half. Aspect ratio is
  // always preserved (fit — never stretch or crop).
  {
    const certs = photosIn("CERTIFICATE");
    if (certs.length > 0) {
      const CERT_HEADING_H = 18; // "Certificate N" line (bold 12pt)
      const CERT_CAPTION_H = 18; // manual caption line — reserved even when blank
      const CERT_GAP = 24;       // vertical gap between the two slots
      const SECTION_HEADING_H = 26; // section title zone on its first page
      // STANDARD certificate slot — the Vessel two-per-page geometry. Every
      // certificate keeps exactly this size; a certificate is placed into
      // leftover space ONLY when the complete slot fits at this standard
      // size (never squeezed, never split across pages).
      const stdCertSlotH = Math.floor((CONTENT_BOTTOM - HEADER_CONTENT_TOP - CERT_GAP) / 2);

      const drawSectionHeading = (): void => {
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
        doc.text("Hardness Tester Calibration Certificate", MARGIN, y, { width: USABLE_W, lineBreak: false });
        doc.fillColor("#000");
        y += SECTION_HEADING_H;
      };

      const drawCertSlot = async (cert: { id: string; caption: string | null; fileName: string }, slotY: number, num: number, slotH: number): Promise<void> => {
        // Automatic heading — always shown, never replaced by the caption.
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text(`Certificate ${num}`, MARGIN, slotY, { width: USABLE_W, align: "center", lineBreak: false });
        // Manual caption — italic, centred beneath the heading; blank stays
        // blank (filenames are never used as captions).
        const cap = (cert.caption ?? "").trim();
        if (cap) {
          doc.font(FONT_ITALIC).fontSize(FONT_SIZE_BODY).fillColor("#000");
          doc.text(cap, MARGIN, slotY + CERT_HEADING_H, { width: USABLE_W, align: "center", lineBreak: false });
          doc.fillColor("#000");
        }
        // FIXED image area for this slot size — identical presentation on
        // every page; the image always fits inside (never stretched/cropped).
        const certImgH = Math.max(60, slotH - CERT_HEADING_H - CERT_CAPTION_H);
        const imgY = slotY + CERT_HEADING_H + CERT_CAPTION_H;
        doc.rect(MARGIN, imgY, USABLE_W, certImgH).stroke("#ddd");
        const buf = await loadPhoto(cert.id);
        if (buf) {
          try {
            const dims = imageSize(buf, doc);
            if (dims.w > 0 && dims.h > 0) {
              const fit = fitInside(dims.w, dims.h, USABLE_W - 12, certImgH - 12);
              doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, imgY + (certImgH - fit.h) / 2, {
                width: fit.w, height: fit.h,
              });
            } else {
              doc.image(buf, MARGIN, imgY, { fit: [USABLE_W, certImgH], align: "center", valign: "center" });
            }
          } catch { /* skip unreadable image */ }
        }
      };

      // 1) At least half a page available after the previous section AND the
      //    complete standard certificate (section heading + slot) fits →
      //    place ONE certificate here instead of forcing a fresh page.
      let idx = 0;
      let headingPrinted = false;
      if (CONTENT_BOTTOM - y >= SECTION_HEADING_H + stdCertSlotH) {
        drawSectionHeading();
        headingPrinted = true;
        await drawCertSlot(certs[0], y, 1, stdCertSlotH);
        idx = 1;
        y += stdCertSlotH + CERT_GAP;
      }
      // 2) Remaining certificates: fresh pages, TWO per page (Vessel
      //    standard) — the page carrying the section heading keeps the
      //    approved first-page geometry, later pages the standard slots.
      while (idx < certs.length) {
        y = addHardnessPage();
        if (!headingPrinted) {
          drawSectionHeading();
          headingPrinted = true;
        }
        const slotH = Math.floor((CONTENT_BOTTOM - y - CERT_GAP) / 2);
        await drawCertSlot(certs[idx], y, idx + 1, slotH);
        if (idx + 1 < certs.length) {
          await drawCertSlot(certs[idx + 1], y + slotH + CERT_GAP, idx + 2, slotH);
        }
        idx += 2;
      }
      y = CONTENT_BOTTOM + 1; // any following content would start a fresh page
    }
  }

  // (Every page — including the last — already received its footer when the
  // page was created, so no end-of-report footer call is needed.)
  doc.end();
}
