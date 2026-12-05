// ─── VBT report PDF generator (approved design) ─────────────────────────
// Reproduces the approved VBT report exactly:
//   • every page: header band (ArunTech logo | company name | Storage Tank |
//     VACUUM BOX TESTING | client logo) + "Page N" footer
//   • page 1: General Information table + Sign-Off (Vessel-UT cover style)
//   • page 2: Table of Contents (two-pass — exact page numbers)
//   • sections: 2 Results and Conclusions, 3 Observations, 4 Tank Bottom
//     Plate Drawing (ONE drawing per page, bold "Drawing N – Caption"
//     heading, image centred in the printable area), 5 Test Parameters,
//     6 Test Locations, 7 Tank Technical Details (fixed units appended),
//     8 Reference Standards, 9 List of Inspection Activities,
//     9.1 Vacuum Box Test Photographs (2×3 grid, "Figure N" captions),
//     10 Calibration Certificate (one per page, "Instrument Calibration
//     Certificate" caption)
//   • completely empty sections are hidden (Part 10) — the ToC only lists
//     sections that were actually rendered
import PDFDocument from "pdfkit";
import { PassThrough } from "stream";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import {
  MARGIN,
  FONT_BOLD,
  FONT_REGULAR,
  loadEmbeddableImage,
  imageSize,
  fitInside,
  parseRt1,
  sanitizeRt1Segs,
  drawRichBlock,
  type PdfRtSeg,
} from "./pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import { REPORT_COMPANY_NAME } from "@/lib/report-frontpage";
import {
  normalizeVbtFormState,
  type VbtFormState,
  type VbtJointWeldRow,
} from "@/lib/vbt-form";

type Doc = PDFDocument.PDFDocument;

const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;
const CONTENT_BOTTOM = PAGE_H - 46;

const LOGO_BOX_W = 100;

const VBT_RED = "#C00000";
const VBT_BLUE = "#0070C0";
const TABLE_BORDER = "#000000";
const LIGHT_BLUE_FILL = "#f1f4f9"; // existing light-blue table label fill

const FONT_SIZE_SECTION = 12.5;
const FONT_SIZE_BODY = 11;
const FONT_SIZE_TABLE = 10;
const RICH_LINE_H = FONT_SIZE_BODY * 1.34;
const USABLE_W = PAGE_W - 2 * MARGIN;

const VBT_EQUIPMENT_LABEL = "Storage Tank";
const VBT_REPORT_HEADER_TITLE = "VACUUM BOX TESTING";
const VBT_CERT_CAPTION = "Instrument Calibration Certificate";

interface VbtTocEntry {
  num: string;
  title: string;
  indent: boolean;
  page: number;
}

// Fixed ToC order — entries whose section has no content are dropped
// (Part 10: hidden sections never appear in the ToC).
const VBT_TOC_ORDER: Array<{ num: string; title: string; indent?: boolean }> = [
  { num: "1", title: "General Information" },
  { num: "2", title: "Results and Conclusions" },
  { num: "3", title: "Observations" },
  { num: "4", title: "Tank Bottom Plate Drawing" },
  { num: "5", title: "Test Parameters" },
  { num: "6", title: "Test Locations" },
  { num: "7", title: "Tank Technical Details" },
  { num: "8", title: "Reference Standards" },
  { num: "9", title: "List of Inspection Activities" },
  { num: "9.1", title: "Vacuum Box Test Photographs", indent: true },
  { num: "10", title: "Calibration Certificate" },
  { num: "10.1", title: "Instrument Calibration", indent: true },
];

function registerFonts(doc: Doc) {
  const cdir = "/usr/share/fonts/truetype/english";
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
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

function fmtIso(d: Date | string | null | undefined): string {
  if (!d) return "—";
  try {
    const dt = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dt.getTime())) return String(d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  } catch {
    return String(d);
  }
}

/** Append the fixed unit to a bare numeric value ("1.2" → "1.2 m").
    Values that already carry text print verbatim. */
function withUnit(value: string, unit: string): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  return /^-?\d+(\.\d+)?$/.test(v) ? `${v} ${unit}` : v;
}

/** Draw an image inside a bordered cell, aspect ratio preserved, centered. */
function drawImageInBox(
  doc: Doc,
  buf: Buffer | null,
  x: number,
  y: number,
  w: number,
  h: number,
  fallback: string,
) {
  doc.rect(x, y, w, h).stroke("#bbb");
  if (!buf) {
    doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#999");
    doc.text(fallback, x + 4, y + h / 2 - 5, { width: w - 8, align: "center" });
    doc.fillColor("#000");
    return;
  }
  try {
    const dims = imageSize(buf, doc);
    if (dims.w > 0 && dims.h > 0) {
      const fit = fitInside(dims.w, dims.h, w - 6, h - 6);
      doc.image(buf, x + (w - fit.w) / 2, y + (h - fit.h) / 2, {
        width: fit.w,
        height: fit.h,
      });
    } else {
      doc.image(buf, x + 3, y + 3, { fit: [w - 6, h - 6], align: "center", valign: "center" });
    }
  } catch {
    doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#999");
    doc.text(fallback, x + 4, y + h / 2 - 5, { width: w - 8, align: "center" });
    doc.fillColor("#000");
  }
}

// ─── Local word-wrap for table cells (plain strings) ───
function wrapCell(doc: Doc, text: string, maxW: number, font: string, size: number): string[] {
  doc.font(font).fontSize(size);
  const words = String(text ?? "").split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [""];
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
  return lines;
}

// ─── Page header band (EVERY page, cover included) ───
// [ArunTech logo | company name (red) / Storage Tank (blue) /
//  VACUUM BOX TESTING (black bold) | client logo]
function drawPageHeader(
  doc: Doc,
  serviceLogoBuf: Buffer | null,
  clientLogoBuf: Buffer | null,
): number {
  const topY = MARGIN;
  const H = 64;
  doc.rect(MARGIN, topY, PAGE_W - 2 * MARGIN, H).stroke(VBT_RED);
  const sideW = LOGO_BOX_W + 6;
  doc.moveTo(MARGIN + sideW, topY).lineTo(MARGIN + sideW, topY + H).stroke(VBT_RED);
  doc.moveTo(PAGE_W - MARGIN - sideW, topY).lineTo(PAGE_W - MARGIN - sideW, topY + H).stroke(VBT_RED);
  drawImageInBox(doc, serviceLogoBuf, MARGIN + 1, topY + 1, sideW - 2, H - 2, "ARUNTECH\nLogo");
  drawImageInBox(doc, clientLogoBuf, PAGE_W - MARGIN - sideW + 1, topY + 1, sideW - 2, H - 2, "Client Logo");
  const cX = MARGIN + sideW;
  const cW = PAGE_W - 2 * MARGIN - 2 * sideW;
  doc.font(FONT_BOLD).fontSize(11.5).fillColor(VBT_RED);
  doc.text(REPORT_COMPANY_NAME.toUpperCase(), cX, topY + 8, { width: cW, align: "center", lineBreak: false });
  doc.font(FONT_BOLD).fontSize(10.5).fillColor(VBT_BLUE);
  doc.text(VBT_EQUIPMENT_LABEL, cX, topY + 26, { width: cW, align: "center", lineBreak: false });
  doc.font(FONT_BOLD).fontSize(11).fillColor("#000");
  doc.text(VBT_REPORT_HEADER_TITLE, cX, topY + 41, { width: cW, align: "center", lineBreak: false });
  doc.fillColor("#000");
  return topY + H + 14;
}

function drawPageFooter(doc: Doc, pageNo: number): void {
  // The footer sits below the normal bottom margin — shrink the page's
  // bottom margin around the call so pdfkit's line-fit check never
  // auto-creates a page (an auto-break here produced blank pages).
  const pg: any = doc.page as any;
  const margins = pg.margin ?? pg.margins;
  const prevBottom = margins.bottom;
  margins.bottom = 14;
  doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#333");
  doc.text(`Page ${pageNo}`, MARGIN, PAGE_H - 30, { width: USABLE_W, align: "center", lineBreak: false });
  margins.bottom = prevBottom;
  doc.fillColor("#000");
}

// ─── Cover page: General Information table + Sign-Off ───
function drawCoverPage(
  doc: Doc,
  state: VbtFormState,
  report: {
    reportNumber: string;
    inspectionDate: Date | string;
    clientName: string;
    location: string;
    plantName: string;
    inspectorName: string;
  },
  serviceLogoBuf: Buffer | null,
  clientLogoBuf: Buffer | null,
): number {
  let y = drawPageHeader(doc, serviceLogoBuf, clientLogoBuf);

  // ── General Information table ──
  const dash = (v: string) => (v && v.trim() ? v.trim() : "—");
  const rows: Array<[string, string]> = [
    ["Report No.", dash(report.reportNumber)],
    ["Date", dash(fmtDMY(report.inspectionDate))],
    ["Client", dash(report.clientName)],
    ["Location", dash(report.location)],
    ["Plant Name", dash(report.plantName)],
    ["Unit Name", dash(state.unit)],
    ["Equipment / Tank Description", dash(state.tankName)],
    ["Equipment Identification No.", dash(state.tankNo)],
    ["From Date", dash(fmtDMY(report.inspectionDate))],
    ["To Date", dash(fmtDMY(report.inspectionDate))],
    ["Material of Construction (MOC)", dash(state.technical.material)],
    ["Applicable Standard", "—"],
    ["Inspector", dash(report.inspectorName)],
  ];
  const labelW = USABLE_W * 0.36;
  const valueW = USABLE_W - labelW;
  const lineH = 12;
  const pad = 5;
  for (const [label, value] of rows) {
    const labelLines = wrapCell(doc, label, labelW - 2 * pad, FONT_BOLD, FONT_SIZE_TABLE);
    const valueLines = wrapCell(doc, value, valueW - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
    const rowH = Math.max(22, Math.max(labelLines.length, valueLines.length) * lineH + 2 * pad);
    doc.rect(MARGIN, y, labelW, rowH).stroke(TABLE_BORDER);
    doc.rect(MARGIN + labelW, y, valueW, rowH).stroke(TABLE_BORDER);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
    let ly = y + (rowH - labelLines.length * lineH) / 2 + 2;
    for (const ln of labelLines) {
      doc.text(ln, MARGIN + pad, ly, { width: labelW - 2 * pad, lineBreak: false });
      ly += lineH;
    }
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor(VBT_BLUE);
    ly = y + (rowH - valueLines.length * lineH) / 2 + 2;
    for (const ln of valueLines) {
      doc.text(ln, MARGIN + labelW + pad, ly, { width: valueW - 2 * pad, lineBreak: false });
      ly += lineH;
    }
    doc.fillColor("#000");
    y += rowH;
  }

  // ── Sign-Off ──
  y += 14;
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
  doc.text("Sign-Off", MARGIN, y, { width: USABLE_W, lineBreak: false });
  y += 18;
  doc.moveTo(MARGIN, y - 4).lineTo(PAGE_W - MARGIN, y - 4).stroke("#999");

  const cols = [
    { title: "Inspected By", name: report.inspectorName || "—", designation: dash(state.signPrepared.designation), date: `Date: ${fmtIso(report.inspectionDate)}` },
    { title: "Reviewed By", name: dash(state.signReviewed.name), designation: dash(state.signReviewed.designation), date: `Date: ${state.signReviewed.date?.trim() || "—"}` },
    { title: "Approved By", name: dash(state.signApproved.name), designation: dash(state.signApproved.designation), date: `Date: ${state.signApproved.date?.trim() || "—"}` },
  ];
  const colW = USABLE_W / 3;
  const headH = 22;
  const bodyH = 58;
  cols.forEach((c, i) => {
    const x = MARGIN + i * colW;
    doc.rect(x, y, colW, headH).stroke(TABLE_BORDER);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
    doc.text(c.title, x + pad, y + headH / 2 - 6, { width: colW - 2 * pad, align: "center", lineBreak: false });
    doc.rect(x, y + headH, colW, bodyH).stroke(TABLE_BORDER);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
    doc.text(c.name, x + pad, y + headH + 6, { width: colW - 2 * pad, lineBreak: false });
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#333");
    doc.text(c.designation, x + pad, y + headH + 22, { width: colW - 2 * pad, lineBreak: false });
    doc.text(c.date, x + pad, y + headH + 38, { width: colW - 2 * pad, lineBreak: false });
    doc.fillColor("#000");
  });
  y += headH + bodyH;
  return y;
}

// ─── Two-pass entry point (exact ToC page numbers) ───
export async function generateVbtReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const collected: VbtTocEntry[] = [];
  let totalPageCount = 0;
  {
    const sink = new PassThrough();
    sink.resume();
    await new Promise<void>((resolve, reject) => {
      sink.on("finish", () => resolve());
      sink.on("error", reject);
      renderVbtReportPdf(sink, reportId, null, collected, (n) => { totalPageCount = n; }).catch(reject);
    });
  }
  await renderVbtReportPdf(writable, reportId, collected, [], () => undefined, totalPageCount);
}

async function renderVbtReportPdf(
  out: import("stream").Writable,
  reportId: string,
  tocData: VbtTocEntry[] | null,
  collected: VbtTocEntry[],
  onPageCount: (n: number) => void,
  pageTotal: number | null = null,
): Promise<void> {
  const report = await db.vbtInspection.findUnique({
    where: { id: reportId },
    include: {
      client: { select: { id: true, name: true, logoPath: true } },
      plant: { select: { id: true, name: true, location: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`VBT report not found: ${reportId}`);

  const state: VbtFormState = normalizeVbtFormState(safeParse(report.formState));

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — Vacuum Box Testing`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(out);
  registerFonts(doc);

  // ── Logos — uploaded logoPath first, then the normalized-name map ──
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mappedFile = resolveClientLogo(report.client.name);
    clientLogoPath = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const clientLogoBuf = clientLogoPath && existsSync(clientLogoPath) ? readFileSync(clientLogoPath) : null;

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

  // ── PAGE 1 — COVER (General Information + Sign-Off) ──
  drawCoverPage(
    doc,
    state,
    {
      reportNumber: report.reportNumber,
      inspectionDate: report.inspectionDate,
      clientName: report.client.name,
      location: report.plant?.location ?? report.location ?? "",
      plantName: report.plant?.name ?? "",
      inspectorName: report.inspectorName ?? "",
    },
    null, // service logo drawn from the shared logo dir by the header
    clientLogoBuf,
  );
  let pageNo = 1;
  drawPageFooter(doc, pageNo);
  // Section 1 (General Information) lives on the cover.
  collected.push({ num: "1", title: "General Information", indent: false, page: 1 });

  const addVbtPage = (): number => {
    doc.addPage();
    pageNo += 1;
    drawPageHeader(doc, null, clientLogoBuf);
    return PAGE_H; // reset marker — callers set y themselves
  };

  // ── PAGE 2 — TABLE OF CONTENTS (reserved in both passes) ──
  addVbtPage();
  let y = 108;
  doc.font(FONT_BOLD).fontSize(13).fillColor("#000");
  doc.text("TABLE OF CONTENTS", MARGIN, y, { width: USABLE_W, align: "center", lineBreak: false });
  y += 26;
  doc.moveTo(MARGIN, y).lineTo(PAGE_W - MARGIN, y).stroke("#999");
  y += 16;
  const tocRows: VbtTocEntry[] = tocData && tocData.length > 0
    ? tocData
    : VBT_TOC_ORDER.map((e) => ({ num: e.num, title: e.title, indent: !!e.indent, page: 0 }));
  for (const e of tocRows) {
    const label = `${e.indent ? "     " : ""}${e.num}. ${e.title}`;
    doc.font(FONT_BOLD).fontSize(11).fillColor("#000");
    doc.text(label, MARGIN + 6, y, { lineBreak: false });
    const labelW = doc.widthOfString(label);
    const pageStr = e.page > 0 ? String(e.page) : "";
    const pageStrW = doc.widthOfString(pageStr || "0");
    const dotStart = MARGIN + 6 + labelW + 6;
    const dotEnd = PAGE_W - MARGIN - 6 - pageStrW - 6;
    if (dotEnd > dotStart + 8) {
      doc.font(FONT_REGULAR).fontSize(10).fillColor("#9ca3af");
      const dot = " .";
      const dotW = doc.widthOfString(dot);
      for (let dx = dotStart; dx + dotW < dotEnd; dx += dotW) {
        doc.text(dot, dx, y + 1, { lineBreak: false });
      }
      doc.fillColor("#000");
    }
    if (pageStr) {
      doc.font(FONT_BOLD).fontSize(11).fillColor("#000");
      doc.text(pageStr, PAGE_W - MARGIN - 6 - pageStrW, y, { lineBreak: false });
    }
    doc.fillColor("#000");
    y += 24;
  }
  drawPageFooter(doc, pageNo);

  // ── section helpers (Part 10: a heading is only drawn when its section
  //    has content, and the ToC only records rendered sections) ──
  const recordToc = (num: string, title: string, indent: boolean) => {
    const existing = collected.find((e) => e.num === num);
    if (existing) existing.page = pageNo;
    else collected.push({ num, title, indent, page: pageNo });
  };
  const sectionHeading = (num: string, title: string, indent = false): void => {
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SECTION).fillColor("#000");
    doc.text(`${num}. ${title}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
    y += FONT_SIZE_SECTION + 10;
    recordToc(num, title, indent);
    doc.fillColor("#000");
  };
  const startSection = (num: string, title: string, indent = false, minSpace = 90): boolean => {
    if (y + minSpace > CONTENT_BOTTOM) {
      addVbtPage();
      y = 108;
    }
    sectionHeading(num, title, indent);
    return true;
  };

  const drawRichText = (value: string): void => {
    const plain = (value ?? "").trim();
    if (!plain) return;
    const segs: PdfRtSeg[] | null = parseRt1(value);
    const rich = segs && segs.length > 0 ? sanitizeRt1Segs(segs) : null;
    if (rich) {
      const drawn = drawRichBlock(doc, MARGIN, y, USABLE_W, rich, FONT_SIZE_BODY, {
        lineH: RICH_LINE_H,
        maxY: CONTENT_BOTTOM,
        onPageBreak: () => { addVbtPage(); return 108; },
        justify: true,
      });
      y = drawn.y + 10;
    } else {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      for (const para of plain.split(/\n+/)) {
        const h = doc.heightOfString(para, { width: USABLE_W });
        if (y + h > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
        doc.text(para, MARGIN, y, { width: USABLE_W, align: "justify" });
        y += h + 8;
      }
      y += 4;
    }
  };

  y = 108;

  // ── 2. RESULTS AND CONCLUSIONS (hidden when empty — Part 10) ──
  if ((state.results ?? "").trim()) {
    startSection("2", "Results and Conclusions");
    drawRichText(state.results);
    y += 6;
  }

  // ── 3. OBSERVATIONS (hidden when empty) ──
  if ((state.observations ?? "").trim()) {
    if (y + 120 > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
    sectionHeading("3", "Observations");
    drawRichText(state.observations);
    y += 6;
  }

  // ── 4. TANK BOTTOM PLATE DRAWING — one drawing per page ──
  const drawingPhotos = photosIn("DRAWING");
  if (drawingPhotos.length > 0) {
    let drawingSeq = 0;
    for (const p of drawingPhotos) {
      drawingSeq += 1;
      // Part 9: the automatic number is ALWAYS shown; the caption is a
      // separate field shown alongside it — "Drawing N – Caption".
      const cap = (p.caption ?? "").trim();
      const heading = cap ? `Drawing ${drawingSeq} – ${cap}` : `Drawing ${drawingSeq}`;
      addVbtPage();
      y = 104;
      // Bold heading, centred above the drawing.
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY + 1).fillColor("#000");
      const headW = doc.widthOfString(heading);
      doc.text(heading, MARGIN + (USABLE_W - headW) / 2, y, { lineBreak: false });
      doc.fillColor("#000");
      if (drawingSeq === 1) recordToc("4", "Tank Bottom Plate Drawing", false);
      y += 26;
      const buf = await loadPhoto(p.id);
      const availTop = y + 4;
      const availH = CONTENT_BOTTOM - availTop - 12;
      const dims = buf ? imageSize(buf, doc) : { w: 0, h: 0 };
      // Faint outline of the printable area; the image is fitted and
      // centred inside it (landscape and portrait alike).
      doc.rect(MARGIN, availTop, USABLE_W, availH).stroke("#ddd");
      if (dims.w > 0 && dims.h > 0) {
        const fit = fitInside(dims.w, dims.h, USABLE_W - 10, Math.max(60, availH - 10));
        doc.image(buf!, MARGIN + (USABLE_W - fit.w) / 2, availTop + (availH - fit.h) / 2, {
          width: fit.w, height: fit.h,
        });
      } else {
        doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
        doc.text("[The drawing could not be embedded]", MARGIN, availTop + availH / 2 - 6, {
          width: USABLE_W, align: "center",
        });
        doc.fillColor("#000");
      }
      drawPageFooter(doc, pageNo);
    }
  }

  // The approved layout starts the tabular sections on a fresh page after
  // the drawing pages (Part 11: keep headings with their content).
  if (drawingPhotos.length > 0) {
    addVbtPage();
    y = 108;
  }

  // ── 5. TEST PARAMETERS — 2-column table, light-blue label fill ──
  {
    const paramRows: Array<[string, string]> = [
      ["Type of Vacuum Box Used", state.typeOfVacuumBoxUsed],
      ["Test Pressure", state.testPressure],
      ["Test Medium", state.testMedium],
      ["Test Surface Temperature (°C)", state.testSurfaceTemperature],
      ["Duration of Test (Hours)", state.durationOfTest],
      ["Vacuum Box - Flat — Sl.No.", state.vacuumBoxFlatSerial],
      ["Vacuum Box – Flat, Calibration Due", fmtDMY(state.vacuumBoxFlatCalDue)],
      ["Vacuum Box - Corner — Sl.No.", state.vacuumBoxCornerSerial],
      ["Vacuum Box – Corner, Calibration Due", fmtDMY(state.vacuumBoxCornerCalDue)],
      ["Pressure Gauge Serial No.", state.pressureGaugeSerialNo],
      ["Pressure Gauge Calibration Due.", fmtDMY(state.pressureGaugeCalDue)],
      ["Acceptance Criteria", state.acceptanceCriteria],
    ];
    const filled = paramRows.filter(([, v]) => (v ?? "").trim());
    if (filled.length > 0) {
      if (y + 120 > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
      sectionHeading("5", "Test Parameters");
      const labelW = USABLE_W * 0.38;
      const valueW = USABLE_W - labelW;
      const lineH = 12;
      const pad = 5;
      for (const [label, value] of filled) {
        const labelLines = wrapCell(doc, label, labelW - 2 * pad, FONT_BOLD, FONT_SIZE_TABLE);
        const valueLines = wrapCell(doc, value, valueW - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
        const rowH = Math.max(20, Math.max(labelLines.length, valueLines.length) * lineH + 2 * pad);
        if (y + rowH > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
        doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.rect(MARGIN + labelW, y, valueW, rowH).stroke(TABLE_BORDER);
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        let ly = y + (rowH - labelLines.length * lineH) / 2 + 2;
        for (const ln of labelLines) {
          doc.text(ln, MARGIN + pad, ly, { width: labelW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        ly = y + (rowH - valueLines.length * lineH) / 2 + 2;
        for (const ln of valueLines) {
          doc.text(ln, MARGIN + labelW + pad, ly, { width: valueW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        doc.fillColor("#000");
        y += rowH;
      }
      y += 14;
    }
  }

  // ── 6. TEST LOCATIONS — grouped joint/weld rows (hidden when empty) ──
  {
    const rows = state.jointWeldRows.filter((r) =>
      (r.location ?? "").trim() || (r.joint ?? "").trim() || (r.weld ?? "").trim());
    if (rows.length > 0) {
      if (y + 120 > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
      sectionHeading("6", "Test Locations");
      const colLoc = USABLE_W * 0.34;
      const colJoint = USABLE_W * 0.33;
      const colWeld = USABLE_W - colLoc - colJoint;
      const lineH = 12;
      const pad = 5;
      const headH = 20;
      if (y + headH > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
      doc.rect(MARGIN, y, colLoc, headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + colLoc, y, colJoint, headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.rect(MARGIN + colLoc + colJoint, y, colWeld, headH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
      doc.text("Test Location", MARGIN + pad, y + headH / 2 - 6, { width: colLoc - 2 * pad, align: "center", lineBreak: false });
      doc.text("Type of Joint", MARGIN + colLoc + pad, y + headH / 2 - 6, { width: colJoint - 2 * pad, align: "center", lineBreak: false });
      doc.text("Type of Weld", MARGIN + colLoc + colJoint + pad, y + headH / 2 - 6, { width: colWeld - 2 * pad, align: "center", lineBreak: false });
      doc.fillColor("#000");
      y += headH;
      for (const r of rows) {
        const locLines = wrapCell(doc, r.location || "—", colLoc - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
        const jointLines = wrapCell(doc, r.joint || "—", colJoint - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
        const weldLines = wrapCell(doc, r.weld || "—", colWeld - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
        const rowH = Math.max(20, Math.max(locLines.length, jointLines.length, weldLines.length) * lineH + 2 * pad);
        if (y + rowH > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
        doc.rect(MARGIN, y, colLoc, rowH).stroke(TABLE_BORDER);
        doc.rect(MARGIN + colLoc, y, colJoint, rowH).stroke(TABLE_BORDER);
        doc.rect(MARGIN + colLoc + colJoint, y, colWeld, rowH).stroke(TABLE_BORDER);
        const drawCol = (lines: string[], x: number, w: number) => {
          doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
          let ly = y + (rowH - lines.length * lineH) / 2 + 2;
          for (const ln of lines) {
            doc.text(ln, x + pad, ly, { width: w - 2 * pad, align: "center", lineBreak: false });
            ly += lineH;
          }
          doc.fillColor("#000");
        };
        drawCol(locLines, MARGIN, colLoc);
        drawCol(jointLines, MARGIN + colLoc, colJoint);
        drawCol(weldLines, MARGIN + colLoc + colJoint, colWeld);
        y += rowH;
      }
      y += 14;
    }
  }

  // ── 7. TANK TECHNICAL DETAILS — fixed units appended (hidden when empty) ──
  {
    const tech = state.technical;
    const rows: Array<[string, string]> = [
      ["Tank No", tech.tankNo],
      ["Tank Description", tech.tankDescription],
      ["Tank Diameter", withUnit(tech.tankDiameter, "m")],
      ["Tank Height", withUnit(tech.tankHeight, "m")],
      ["Capacity", withUnit(tech.capacity, "m³")],
      ["Material", tech.material],
      ["Bottom Plate Thickness", withUnit(tech.bottomPlateThickness, "mm")],
      ["No. of Annular Plates", tech.noOfAnnularPlates],
      ["No. of Sketch Plates", tech.noOfSketchPlates],
      ["No. of Welds for Flat Test", tech.noOfWeldsForFlatTest],
      ["Total Length of Welds-Flat", withUnit(tech.totalLengthOfWeldsFlat, "m")],
      ["Total Length of Welds-Corner", withUnit(tech.totalLengthOfWeldsCorner, "m")],
      ["Type of Construction", tech.typeOfConstruction],
    ];
    const filled = rows.filter(([, v]) => (v ?? "").trim());
    if (filled.length > 0) {
      if (y + 120 > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
      sectionHeading("7", "Tank Technical Details");
      const labelW = USABLE_W * 0.38;
      const valueW = USABLE_W - labelW;
      const lineH = 12;
      const pad = 5;
      for (const [label, value] of filled) {
        const labelLines = wrapCell(doc, label, labelW - 2 * pad, FONT_BOLD, FONT_SIZE_TABLE);
        const valueLines = wrapCell(doc, value, valueW - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
        const rowH = Math.max(20, Math.max(labelLines.length, valueLines.length) * lineH + 2 * pad);
        if (y + rowH > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
        doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.rect(MARGIN + labelW, y, valueW, rowH).stroke(TABLE_BORDER);
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        let ly = y + (rowH - labelLines.length * lineH) / 2 + 2;
        for (const ln of labelLines) {
          doc.text(ln, MARGIN + pad, ly, { width: labelW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        ly = y + (rowH - valueLines.length * lineH) / 2 + 2;
        for (const ln of valueLines) {
          doc.text(ln, MARGIN + labelW + pad, ly, { width: valueW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        doc.fillColor("#000");
        y += rowH;
      }
      y += 14;
    }
  }

  // ── 8. REFERENCE STANDARDS (hidden when empty) ──
  {
    const standards = state.standards.filter((s) => (s.code ?? "").trim() || (s.description ?? "").trim());
    if (standards.length > 0) {
      if (y + 120 > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
      sectionHeading("8", "Reference Standards");
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text("The following documents shall be referred to in conjunction with this procedure:", MARGIN, y, {
        width: USABLE_W, lineBreak: false,
      });
      y += 20;
      const sW = USABLE_W * 0.78;
      const codeW = sW * 0.32;
      const descW = sW - codeW;
      const lineH = 12;
      const pad = 5;
      for (const s of standards) {
        const codeLines = wrapCell(doc, s.code, codeW - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
        const descLines = wrapCell(doc, s.description, descW - 2 * pad, FONT_REGULAR, FONT_SIZE_TABLE);
        const rowH = Math.max(20, Math.max(codeLines.length, descLines.length) * lineH + 2 * pad);
        if (y + rowH > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
        doc.rect(MARGIN, y, codeW, rowH).fillAndStroke(LIGHT_BLUE_FILL, TABLE_BORDER);
        doc.rect(MARGIN + codeW, y, descW, rowH).stroke(TABLE_BORDER);
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        let ly = y + (rowH - codeLines.length * lineH) / 2 + 2;
        for (const ln of codeLines) {
          doc.text(ln, MARGIN + pad, ly, { width: codeW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        ly = y + (rowH - descLines.length * lineH) / 2 + 2;
        for (const ln of descLines) {
          doc.text(ln, MARGIN + codeW + pad, ly, { width: descW - 2 * pad, lineBreak: false });
          ly += lineH;
        }
        doc.fillColor("#000");
        y += rowH;
      }
      y += 14;
    }
  }

  // ── 9. LIST OF INSPECTION ACTIVITIES (hidden when empty) ──
  {
    const activities = state.activities.filter((a) => (a.label ?? "").trim());
    if (activities.length > 0) {
      if (y + 100 > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
      sectionHeading("9", "List of Inspection Activities");
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text("The Inspection details are given below", MARGIN, y, { width: USABLE_W, lineBreak: false });
      y += 20;
      for (const a of activities) {
        const lines = wrapCell(doc, a.label, USABLE_W - 60, FONT_REGULAR, FONT_SIZE_BODY);
        const h = lines.length * 16 + 6;
        if (y + h > CONTENT_BOTTOM) { addVbtPage(); y = 108; }
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text("•", MARGIN + 24, y + 1, { width: 12, lineBreak: false });
        doc.text(a.label, MARGIN + 42, y, { width: USABLE_W - 60 });
        y += h;
      }
      y += 6;
    }
  }

  // ── 9.1 VACUUM BOX TEST PHOTOGRAPHS — 2×3 grid, "Figure N" captions ──
  {
    const galleryPhotos = photosIn("INSPECTION");
    if (galleryPhotos.length > 0) {
      addVbtPage();
      y = 104;
      sectionHeading("9.1", "Vacuum Box Test Photographs", true);
      const bufs: Array<{ buf: Buffer | null }> = [];
      for (const p of galleryPhotos) bufs.push({ buf: await loadPhoto(p.id) });
      const GRID_COLS = 2;
      const GRID_ROWS = 3;
      const gap = 6;
      let idx = 0;
      let firstPage = true;
      while (idx < bufs.length) {
        if (!firstPage) { addVbtPage(); y = 104; }
        firstPage = false;
        const gridTop = y + 6;
        const cellW = (USABLE_W - (GRID_COLS - 1) * gap) / GRID_COLS;
        const captionH = 16;
        const cellH = Math.floor((CONTENT_BOTTOM - gridTop - (GRID_ROWS - 1) * gap - GRID_ROWS * captionH) / GRID_ROWS);
        for (let r = 0; r < GRID_ROWS && idx < bufs.length; r++) {
          for (let c = 0; c < GRID_COLS && idx < bufs.length; c++) {
            const cx = MARGIN + c * (cellW + gap);
            const cy = gridTop + r * (cellH + captionH + gap);
            drawImageInBox(doc, bufs[idx].buf, cx, cy, cellW, cellH, "");
            doc.font(FONT_REGULAR).fontSize(8.5).fillColor("#333");
            doc.text(`Figure ${idx + 1}`, cx, cy + cellH + 3, { width: cellW, align: "center", lineBreak: false });
            doc.fillColor("#000");
            idx += 1;
          }
        }
        y = gridTop + GRID_ROWS * (cellH + captionH) + (GRID_ROWS - 1) * gap + 10;
      }
    }
  }

  // ── 10. CALIBRATION CERTIFICATE — one per page, caption below ──
  {
    const certPhotos = photosIn("CERTIFICATE");
    let certSeq = 0;
    for (const p of certPhotos) {
      certSeq += 1;
      const buf = await loadPhoto(p.id);
      if (certSeq === 1) {
        addVbtPage();
        y = 104;
        sectionHeading("10", "Calibration Certificate");
        recordToc("10", "Calibration Certificate", false);
      } else {
        addVbtPage();
        y = 104;
      }
      const availTop = y + 4;
      const availH = CONTENT_BOTTOM - availTop - 40;
      const dims = buf ? imageSize(buf, doc) : { w: 0, h: 0 };
      const fit = dims.w > 0 && dims.h > 0
        ? fitInside(dims.w, dims.h, USABLE_W * 0.86, Math.max(80, availH))
        : { w: 0, h: 0 };
      if (fit.w > 0) {
        doc.image(buf!, MARGIN + (USABLE_W - fit.w) / 2, availTop, { width: fit.w, height: fit.h });
        y = availTop + fit.h + 14;
      } else {
        doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
        doc.text("[The certificate could not be embedded]", MARGIN, availTop + 20, { width: USABLE_W, align: "center" });
        doc.fillColor("#000");
        y = availTop + 60;
      }
      // Sub-entry caption under the certificate.
      const capText = (p.caption ?? "").trim() || VBT_CERT_CAPTION;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
      const capW = doc.widthOfString(capText);
      doc.text(capText, MARGIN + (USABLE_W - capW) / 2, Math.min(y, CONTENT_BOTTOM - 16), { lineBreak: false });
      doc.fillColor("#000");
      if (certSeq === 1) recordToc("10.1", "Instrument Calibration", true);
    }
  }

  onPageCount(pageNo);
  doc.end();
}
