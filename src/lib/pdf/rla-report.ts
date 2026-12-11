// ─── RLA (Remaining Life Assessment) report PDF generation ───
// Fifth main category, independent generator — the Piping / Vessel / Tank
// generator (pipeline-report.ts) and the Metro generator (metro-report.ts)
// are NOT modified.
//
// PAGE STRUCTURE (mirrors the editor's page-by-page wizard exactly):
//   1. Cover page — ArunTech logo LEFT, company name + report title
//      CENTERED, client logo RIGHT (same arrangement as the other reports),
//      the framed main image and the three sign-off boxes anchored at the
//      bottom. Deliberately NO report information table (client decision).
//   2. Table of Contents — generated automatically from the sections that
//      are actually included; page numbers are EXACT (two-pass generation,
//      the same architecture pipeline-report.ts uses).
//   3. Result, Observation and Summary (rich text through the shared RT1
//      engine) and the Remanent Life Summary heading — in this order.
//   4. Remanent Life Calculation — always on its own fresh page: the main
//      heading plus the seven client-specified subheadings (headings only).
//   5+ Drawing attachments — ONE drawing per page: editable heading ABOVE
//      the drawing, editable caption BELOW it, image fitted with its aspect
//      ratio preserved (never stretched or cropped).
//
// Excluded sections (enabled=false) and drawings never reach the PDF — and
// therefore never reach the Table of Contents either. Empty rich sections
// stay hidden (same as the other report families); heading-only sections
// always print. No unnecessary blank pages are emitted: page 3 exists only
// when at least one of its sections prints.
import PDFDocument from "pdfkit";
import type PDFKit from "pdfkit";
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { PassThrough } from "stream";
import { db } from "@/lib/db";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "../reviewed-by";
import {
  FONT_REGULAR,
  FONT_BOLD,
  MARGIN,
  findServiceLogo,
  loadEmbeddableImage,
  imageSize,
  fitInside,
  // Shared rich-text engine (narrative sections) — the SAME layout and
  // drawing code the Piping / Vessel / Tank reports use for their rich-text
  // fields, so fonts, colours, highlights and justification behave
  // identically.
  parseRt1,
  sanitizeRt1Segs,
  drawRichBlock,
  richBlockHeight,
  type PdfRtSeg,
} from "./pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
} from "@/lib/report-frontpage";
import {
  RLA_REPORT_TITLE,
  RLA_SECTION_TITLES,
  RLA_CALC_KEYS,
  RLA_CALC_LABELS,
  normalizeRlaFormState,
  type RlaFormState,
  type RlaSignatory,
  type RlaDrawing,
} from "@/lib/rla-form";
import {
  computeRla,
  fmt,
  RLA_HEAD_LABEL,
  RLA_HEAD_CLAUSE,
  type RlaCalcResult,
  type RlaCalcStep,
  type RlaComponentResult,
} from "@/lib/rla-calculations";

type Doc = PDFKit.PDFDocument;

const PAGE_W = 595.28; // A4 portrait — same as every other report
const PAGE_H = 841.89;
// Printable bottom: everything must end above the page number (same
// limit the other report families use).
const CONTENT_BOTTOM = PAGE_H - 62;

const LOGO_BOX_W = 100; // FRONT_LOGO_BOX_PORTRAIT — shared first-page boxes
const LOGO_BOX_H = 75;

const SIGN_BOX_H = 96; // taller than pipeline's 64: room for a signature image

// ── Body typography — identical to the other report families ──
// 14 pt is pipeline-report's section-heading size (FONT_SIZE_SUB); 13 is
// its TOC main-row size; 12 is its body size (FONT_SIZE_BODY). Rich bodies
// use the same 1.28 line-height multiple.
const FONT_SIZE_SECTION = 14;
const FONT_SIZE_TOC_MAIN = 13;
const FONT_SIZE_BODY = 12.5;
const RICH_LINE_H = FONT_SIZE_BODY * 1.28;
const USABLE_W = PAGE_W - 2 * MARGIN;

// ── Table of Contents entries (collected during the first render pass) ──
interface RlaTocEntry {
  num: string;   // "1", "2", ...
  title: string;
  page: number;  // absolute page number where the heading is drawn
}

function drawFooter(doc: Doc, pageNo: number) {
  // Page number only, same style as the other reports. Drawn WITHOUT a
  // width — pdfkit's LineWrapper would otherwise see the y position below
  // the printable bottom and push the footer onto a phantom extra page
  // (the same trap pipeline-report.ts documents).
  doc.fontSize(7).fillColor("#666").font(FONT_REGULAR);
  const footerText = `Page ${pageNo}`;
  const footerW = doc.widthOfString(footerText);
  const footerX = MARGIN + (PAGE_W - 2 * MARGIN - footerW) / 2;
  doc.text(footerText, footerX, PAGE_H - 18, { lineBreak: false });
  doc.fillColor("#000");
}

function registerFonts(doc: Doc) {
  // Same Calibri faces (metric-compatible Carlito TTFs) as the other
  // report generators.
  const cdir = "/usr/share/fonts/truetype/english";
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri-Italic", join(cdir, "Carlito-Italic.ttf"));
  if (existsSync(join(cdir, "Carlito-BoldItalic.ttf"))) doc.registerFont("Calibri-BoldItalic", join(cdir, "Carlito-BoldItalic.ttf"));
}

/** Draw a logo fitted inside a fixed box, aspect ratio preserved, centered
    (object-fit: contain) — mirrors drawLogoInBox in pipeline-report.ts. */
function drawLogoInBox(
  doc: Doc,
  logoPath: string | null,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  fallbackText: string,
) {
  const hasLogo = Boolean(logoPath && existsSync(logoPath));
  if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
  if (hasLogo && logoPath) {
    try {
      const buf = readFileSync(logoPath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const availW = boxW * 0.92;
        const availH = boxH * 0.88;
        const ratio = Math.min(availW / dims.w, availH / dims.h);
        const drawW = dims.w * ratio;
        const drawH = dims.h * ratio;
        doc.image(buf, boxX + (boxW - drawW) / 2, boxY + (boxH - drawH) / 2, {
          width: drawW,
          height: drawH,
        });
      } else {
        doc.image(buf, boxX + 4, boxY + 4, { fit: [boxW - 8, boxH - 8], align: "center", valign: "center" });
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
}

/** One bordered sign-off box: label, signature (image or a signing line),
    name, designation, date. Same border style and column rhythm as the
    sign-off blocks on the Piping / Vessel / Tank first pages. */
function drawSignBox(
  doc: Doc,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  sign: RlaSignatory,
) {
  doc.rect(x, y, w, h).stroke("#999");
  const pad = 6;
  const innerW = w - 2 * pad;
  // Label (top, bold like the pipeline boxes)
  doc.font(FONT_BOLD).fontSize(9).fillColor("#000");
  doc.text(label, x + pad, y + 4, { width: innerW });
  // Signature: uploaded image (aspect-preserved, centered) or a signing
  // line so the printed report can still be signed by hand.
  const sigTop = y + 18;
  const sigH = 26;
  if (sign.signaturePath && existsSync(sign.signaturePath)) {
    try {
      const buf = readFileSync(sign.signaturePath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const ratio = Math.min((innerW - 4) / dims.w, sigH / dims.h);
        doc.image(buf, x + pad + (innerW - dims.w * ratio) / 2, sigTop, {
          width: dims.w * ratio,
          height: dims.h * ratio,
        });
      } else {
        doc.image(buf, x + pad, sigTop, { fit: [innerW, sigH], align: "center", valign: "center" });
      }
    } catch {
      // Unreadable signature file — fall back to the line.
      doc.moveTo(x + pad, sigTop + sigH).lineTo(x + w - pad, sigTop + sigH).stroke("#bbb");
    }
  } else {
    doc.moveTo(x + pad + innerW * 0.25, sigTop + sigH)
      .lineTo(x + pad + innerW * 0.75, sigTop + sigH)
      .stroke("#bbb");
  }
  // Name / designation / date
  doc.font(FONT_BOLD).fontSize(9.5).fillColor("#000");
  doc.text(sign.name || "—", x + pad, y + 48, { width: innerW });
  doc.font(FONT_REGULAR).fontSize(9).fillColor("#2b2b2b");
  doc.text(sign.designation || "—", x + pad, y + 63, { width: innerW });
  doc.fontSize(9).fillColor("#2b2b2b");
  doc.text(`Date: ${sign.date || "—"}`, x + pad, y + 78, { width: innerW });
  doc.fillColor("#000");
}

// ─── Table of Contents page (page 2) ───
// Pass 1 draws only the heading (the page is reserved so every body page
// number is already final); pass 2 fills in the collected section entries
// with their exact page numbers. Same visual language as the pipeline TOC:
// bold main rows, dotted leaders, right-aligned page numbers.
function drawTocPage(doc: Doc, tocData: RlaTocEntry[] | null, topY: number) {
  let ty = topY + 14;
  doc.font(FONT_BOLD).fontSize(16).fillColor("#000");
  doc.text("TABLE OF CONTENTS", MARGIN, ty, { width: USABLE_W });
  ty += 30;
  doc.moveTo(MARGIN, ty - 10).lineTo(PAGE_W - MARGIN, ty - 10).stroke("#999");
  ty += 16;
  if (tocData && tocData.length > 0) {
    let row = 30;
    // Tighten the rhythm only if a huge drawing list would not fit on the
    // single reserved TOC page (overflowing would shift every page number).
    const availH = CONTENT_BOTTOM - ty;
    const neededH = () => tocData.length * row;
    while (neededH() > availH && row > 20) row -= 1;
    for (const e of tocData) {
      const label = `${e.num}. ${e.title}`;
      const pageStr = String(e.page);
      const pageStrW = doc.widthOfString(pageStr);
      // Manual truncation keeps every entry on one line (drawing without
      // `width` avoids pdfkit's LineWrapper and any phantom page breaks).
      const maxLabelW = PAGE_W - 2 * MARGIN - pageStrW - 30;
      let label2 = label;
      if (doc.widthOfString(label2) > maxLabelW) {
        const keep = Math.floor((maxLabelW / Math.max(1, doc.widthOfString(label2))) * label2.length);
        label2 = label2.slice(0, Math.max(1, keep - 1)) + "…";
      }
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TOC_MAIN).fillColor("#000");
      const labelX = MARGIN;
      doc.text(label2, labelX, ty, { lineBreak: false });
      // Dotted leader between the title and the right-aligned page number.
      const dotStart = labelX + doc.widthOfString(label2) + 6;
      const dotEnd = PAGE_W - MARGIN - pageStrW - 6;
      if (dotEnd > dotStart + 8) {
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#9ca3af");
        const dot = " .";
        const dotW = doc.widthOfString(dot);
        for (let dx = dotStart; dx + dotW < dotEnd; dx += dotW) {
          doc.text(dot, dx, ty + 1, { lineBreak: false });
        }
        doc.fillColor("#000");
      }
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TOC_MAIN).fillColor("#000");
      doc.text(pageStr, PAGE_W - MARGIN - pageStrW, ty, { lineBreak: false });
      ty += row;
    }
  }
  doc.fillColor("#000");
}

// ─── One drawing per page: editable heading ABOVE, caption BELOW ───
function drawDrawingPage(doc: Doc, drawing: RlaDrawing, buf: Buffer) {
  const contentTop = MARGIN;
  // Heading at the TOP of the page (auto "Drawing N" or the custom title).
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
  const headingText = drawing.heading.trim() || "Drawing";
  doc.text(headingText, MARGIN, contentTop, { width: USABLE_W });
  const headingH = doc.heightOfString(headingText, { width: USABLE_W });
  doc.fillColor("#000");

  const caption = drawing.caption.trim();
  // Reserve caption space so the drawing never pushes its own caption off
  // the page ("caption directly below the drawing").
  doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
  const capH = caption ? doc.heightOfString(caption, { width: USABLE_W }) : 0;

  const availTop = contentTop + headingH + 8;
  const availH = CONTENT_BOTTOM - availTop - (caption ? capH + 8 : 0);
  const dims = imageSize(buf, doc);
  const fit = dims.w > 0 && dims.h > 0
    ? fitInside(dims.w, dims.h, USABLE_W - 12, Math.max(60, availH - 12))
    : { w: 0, h: 0 };
  if (fit.w > 0) {
    const frameW = fit.w + 12;
    const frameH = fit.h + 12;
    // Vertically center the framed drawing in the space under the heading.
    const frameX = MARGIN + (USABLE_W - frameW) / 2;
    const frameY = availTop + Math.max(0, (availH - frameH) / 2);
    doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
    try {
      doc.image(buf, frameX + 6, frameY + 6, { width: fit.w, height: fit.h });
    } catch {
      doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
      doc.text("[The drawing could not be embedded]", frameX, frameY + frameH / 2 - 6, {
        width: frameW, align: "center",
      });
      doc.fillColor("#000");
    }
    // Caption directly below the drawing, centered under the frame.
    if (caption) {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(caption, MARGIN, frameY + frameH + 8, { width: USABLE_W, align: "center" });
      doc.fillColor("#000");
    }
  } else {
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#999");
    doc.text("[The drawing could not be read]", MARGIN, availTop + availH / 2 - 6, {
      width: USABLE_W, align: "center",
    });
    doc.fillColor("#000");
  }
}

// ─── Calculation report tables ────────────────────────────────────────
// Compact grid tables for the calculation pages: wrapped cells, bold grey
// header row, row-by-row page-break flow (a table never overruns the
// printable bottom; it continues on the next page instead).

const TABLE_FONT = 9.5;
const TABLE_LINE_H = TABLE_FONT * 1.3;

function wrapRlaCell(doc: Doc, text: string, width: number, fontSize: number): string[] {
  doc.font(FONT_REGULAR).fontSize(fontSize);
  const out: string[] = [];
  for (const rawLine of text.split("\n")) {
    const words = rawLine.split(" ");
    let line = "";
    for (const w of words) {
      const candidate = line ? `${line} ${w}` : w;
      if (doc.widthOfString(candidate) <= width - 6 || !line) {
        line = candidate;
      } else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

/** Draw a simple grid table. rows are string cells; a trailing null row
    ([]) draws a full-width merged line (used for note rows). Returns the y
    position after the table (moving to new pages via opts.onPageBreak). */
function drawRlaTable(
  doc: Doc,
  yIn: number,
  colWidths: number[],
  header: string[],
  rows: string[][],
  opts: { maxY: number; onPageBreak: () => number },
): number {
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  let y = yIn;
  const drawRow = (cells: string[], isHeader: boolean): number => {
    const wrapped = cells.map((c, i) => wrapRlaCell(doc, c, colWidths[i], TABLE_FONT));
    const lineCount = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = lineCount * TABLE_LINE_H + 4;
    if (y + rowH > opts.maxY) {
      y = opts.onPageBreak();
      // Re-draw the header on the continuation page.
      doc.font(FONT_BOLD).fontSize(TABLE_FONT).fillColor("#000");
      doc.rect(MARGIN, y, totalW, TABLE_LINE_H + 4).fill("#eef2f7");
      doc.rect(MARGIN, y, totalW, TABLE_LINE_H + 4).stroke("#999");
      let hx = MARGIN;
      header.forEach((h, i) => {
        doc.text(h, hx + 3, y + 2, { width: colWidths[i] - 6, lineBreak: false });
        hx += colWidths[i];
      });
      doc.fillColor("#000");
      y += TABLE_LINE_H + 4;
    }
    if (isHeader) {
      doc.rect(MARGIN, y, totalW, rowH).fill("#eef2f7");
    }
    doc.rect(MARGIN, y, totalW, rowH).stroke("#999");
    let cx = MARGIN;
    doc.font(isHeader ? FONT_BOLD : FONT_REGULAR).fontSize(TABLE_FONT).fillColor("#000");
    wrapped.forEach((lines, i) => {
      // Cell separators.
      if (i > 0) doc.moveTo(cx, y).lineTo(cx, y + rowH).stroke("#bbb");
      let ly = y + Math.max(2, (rowH - lines.length * TABLE_LINE_H) / 2 + 1);
      for (const ln of lines) {
        doc.text(ln, cx + 3, ly, { width: colWidths[i] - 6, lineBreak: false });
        ly += TABLE_LINE_H;
      }
      cx += colWidths[i];
    });
    doc.fillColor("#000");
    return y + rowH;
  };
  y = drawRow(header, true);
  for (const r of rows) y = drawRow(r, false);
  return y;
}

function calcStepTableRows(steps: RlaCalcStep[]): string[][] {
  return steps.map((st) => [
    st.label,
    st.formula,
    st.substitution,
    `${fmt(st.value)} ${st.unit}`.trim(),
    st.reference,
  ]);
}

const CALC_TABLE_COLS = [95, 160, 148, 64, 72];

function rateStepsOf(c: RlaComponentResult): RlaCalcStep[] {
  return c.steps.filter(
    (st) =>
      st.label.includes("corrosion rate") ||
      st.label.includes("Corrosion Rate") ||
      st.label.includes("remaining life") ||
      st.label.includes("Remaining life") ||
      st.label.includes("Half remaining"),
  );
}

// ─── One photograph per page: heading ABOVE, caption BELOW (same rhythm
// as the drawing pages, so the report reads uniformly) ───
function drawPhotoPage(doc: Doc, buf: Buffer, caption: string, index: number) {
  const contentTop = MARGIN;
  const headingText = `Photograph ${index}`;
  doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
  doc.text(headingText, MARGIN, contentTop, { width: USABLE_W });
  const headingH = doc.heightOfString(headingText, { width: USABLE_W });
  doc.fillColor("#000");

  const cap = caption.trim();
  doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
  const capH = cap ? doc.heightOfString(cap, { width: USABLE_W }) : 0;

  const availTop = contentTop + headingH + 8;
  const availH = CONTENT_BOTTOM - availTop - (cap ? capH + 8 : 0);
  const dims = imageSize(buf, doc);
  const fit = dims.w > 0 && dims.h > 0
    ? fitInside(dims.w, dims.h, USABLE_W - 12, Math.max(60, availH - 12))
    : { w: 0, h: 0 };
  if (fit.w > 0) {
    const frameW = fit.w + 12;
    const frameH = fit.h + 12;
    const frameX = MARGIN + (USABLE_W - frameW) / 2;
    const frameY = availTop + Math.max(0, (availH - frameH) / 2);
    doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
    doc.image(buf, frameX + 6, frameY + 6, { width: fit.w, height: fit.h });
    if (cap) {
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
      doc.text(cap, MARGIN, frameY + frameH + 8, { width: USABLE_W, align: "center" });
      doc.fillColor("#000");
    }
  }
}

// ─── Public entry point — two-pass generation (exact TOC page numbers) ───
//   Pass 1 renders the whole report into a discard sink with the TOC page
//   reserved (heading only) and records the exact page number of every
//   included section and drawing. Pass 2 re-renders with the collected
//   entries written onto the reserved TOC page — the body layout is
//   identical in both passes, so the recorded page numbers are exact.
//   (The same architecture pipeline-report.ts uses.)
export async function generateRlaFirstPagePdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const collected: RlaTocEntry[] = [];
  {
    const sink = new PassThrough();
    sink.resume();
    await new Promise<void>((resolve, reject) => {
      sink.on("finish", () => resolve());
      sink.on("error", reject);
      renderRlaReportPdf(sink, reportId, null, collected).catch(reject);
    });
  }
  await renderRlaReportPdf(writable, reportId, collected, []);
}

async function renderRlaReportPdf(
  out: import("stream").Writable,
  reportId: string,
  tocData: RlaTocEntry[] | null,
  collected: RlaTocEntry[],
): Promise<void> {
  const report = await db.rlaAssessment.findUnique({
    where: { id: reportId },
    include: { client: { select: { id: true, name: true, logoPath: true } } },
  });
  if (!report) throw new Error(`RLA report not found: ${reportId}`);

  const state: RlaFormState =
    normalizeRlaFormState("RLA_FIRST_PAGE", safeParse(report.formState)) ??
    normalizeRlaFormState("RLA_FIRST_PAGE", {})!;

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — ${RLA_REPORT_TITLE}`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(out);
  registerFonts(doc);

  // ── Client logo resolution — same priority as the shared header:
  // uploaded logoPath first, then the normalized-name map, else placeholder.
  const serviceLogoPath = findServiceLogo();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mappedFile = resolveClientLogo(report.client.name);
    clientLogoPath = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }

  // ═══ PAGE 1 — COVER ═══
  const topY = MARGIN;
  const hPad = 5;
  const centerX = MARGIN + LOGO_BOX_W + hPad;
  const centerW = PAGE_W - 2 * MARGIN - 2 * (LOGO_BOX_W + hPad);
  doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
  doc.text(REPORT_COMPANY_NAME, centerX, topY + 16, { width: centerW, align: "center" });
  doc.fillColor("#000");
  doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
  doc.text("Remaining Life Assessment Report", centerX, topY + 40, { width: centerW, align: "center" });
  doc.fillColor("#000");
  // Equipment name — the client asked for it on the cover (no report number
  // and no information table, per the same confirmed requirement).
  if (state.equipmentName.trim()) {
    doc.font(FONT_REGULAR).fontSize(11).fillColor("#444");
    doc.text(state.equipmentName.trim().slice(0, 120), centerX, topY + 58, { width: centerW, align: "center" });
    doc.fillColor("#000");
  }
  drawLogoInBox(doc, serviceLogoPath, MARGIN, topY, LOGO_BOX_W, LOGO_BOX_H, "ARUNTECH\nLogo");
  const clientShort = report.client.name.length > 28
    ? report.client.name.slice(0, 28)
    : report.client.name;
  drawLogoInBox(doc, clientLogoPath, PAGE_W - MARGIN - LOGO_BOX_W, topY, LOGO_BOX_W, LOGO_BOX_H, `${clientShort}\nClient Logo`);

  // Main image section — fills the band between the header and the
  // sign-off; the image is fit inside (object-fit: contain) and centered on
  // BOTH axes, so there is no excessive blank space and no stretching or
  // cropping. The section is framed with the same border weight used by the
  // report tables.
  const signOffBlockH = 16 + SIGN_BOX_H + 8; // heading + boxes + gap
  const signOffTop = CONTENT_BOTTOM - signOffBlockH - 6;
  const imgTop = topY + LOGO_BOX_H + 10;
  const imgBottom = signOffTop - 14;
  const imgX = MARGIN;
  const imgW = PAGE_W - 2 * MARGIN;
  const imgH = imgBottom - imgTop;

  const mainPath = state.mainImagePath;
  if (mainPath && existsSync(mainPath)) {
    try {
      const prepared = await loadEmbeddableImage(mainPath);
      const buf = prepared ?? readFileSync(mainPath);
      const dims = imageSize(buf, doc);
      if (dims.w > 0 && dims.h > 0) {
        const availW = imgW - 24;
        const availH = imgH - 24;
        const ratio = Math.min(availW / dims.w, availH / dims.h);
        const drawW = dims.w * ratio;
        const drawH = dims.h * ratio;
        // The FRAME hugs the image (6pt padding) instead of spanning the
        // whole band, and the framed image is centered BOTH horizontally
        // and vertically in the available area — no letterbox blank space
        // inside the frame, no stretching, no cropping. (The full-band
        // outer guide is NOT drawn when an image exists.)
        const frameW = drawW + 12;
        const frameH = drawH + 12;
        const frameX = imgX + (imgW - frameW) / 2;
        const frameY = imgTop + (imgH - frameH) / 2;
        doc.rect(frameX, frameY, frameW, frameH).stroke("#999");
        doc.image(buf, frameX + 6, frameY + 6, { width: drawW, height: drawH });
      } else {
        doc.image(buf, imgX + 6, imgTop + 6, { fit: [imgW - 12, imgH - 12], align: "center", valign: "center" });
      }
    } catch (err) {
      doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
      doc.text("[The main image could not be embedded]", imgX, imgTop + imgH / 2 - 6, {
        width: imgW, align: "center",
      });
      doc.fillColor("#000");
      console.error("[RLA PDF] main image embed failed:", err);
    }
  } else {
    // No image yet: keep a clean full-band frame with a quiet placeholder
    // so the page still looks composed before the first upload.
    doc.rect(imgX, imgTop, imgW, imgH).stroke("#bbb");
    doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#999");
    doc.text("Main image will appear here — upload one from the RLA editor.", imgX, imgTop + imgH / 2 - 6, {
      width: imgW, align: "center",
    });
    doc.fillColor("#000");
  }

  // Sign-off (anchored at the bottom of the first page)
  doc.moveTo(MARGIN, signOffTop - 6).lineTo(PAGE_W - MARGIN, signOffTop - 6).stroke("#ccc");
  doc.font(FONT_BOLD).fontSize(12).fillColor("#000");
  doc.text("Sign-Off", MARGIN, signOffTop);
  const boxY = signOffTop + 16;
  const signW = (PAGE_W - 2 * MARGIN - 2 * 4) / 3;
  drawSignBox(doc, MARGIN, boxY, signW, SIGN_BOX_H, "Inspected By", state.inspectedBy);
  // Reviewed By is company-fixed (../reviewed-by.ts): the standard reviewer
  // prints even when a legacy state has no stored name/designation.
  drawSignBox(
    doc, MARGIN + signW + 4, boxY, signW, SIGN_BOX_H, "Reviewed By",
    {
      ...state.reviewedBy,
      name: state.reviewedBy.name || REVIEWED_BY_NAME,
      designation: state.reviewedBy.designation || REVIEWED_BY_DESIGNATION,
    },
  );
  drawSignBox(doc, MARGIN + 2 * (signW + 4), boxY, signW, SIGN_BOX_H, "Approved By", state.approvedBy);

  drawFooter(doc, 1);
  let pageNo = 1;
  const addRlaPage = (): number => {
    doc.addPage();
    pageNo += 1;
    drawFooter(doc, pageNo);
    return MARGIN;
  };

  // ═══ PAGE 2 — TABLE OF CONTENTS (reserved) ═══
  drawTocPage(doc, tocData, addRlaPage());

  // ═══ PAGE 3+ — BODY ═══
  // y === 0 is the "no body page yet" sentinel (the same trick the pipeline
  // generator uses): page 3 is created lazily by the first section that
  // actually prints, so an all-excluded report never emits a blank page.
  let y = 0;
  const ensureBodyPage = (): number => {
    if (y === 0) y = addRlaPage();
    return y;
  };
  const pushToc = (title: string, page: number): void => {
    collected.push({ num: String(collected.length + 1), title, page });
  };

  const drawSectionHeading = (
    headingText: string,
    headingSize: number,
    gapBefore: number,
    /** Vertical space that must still be available below the heading so it
        never sits alone at the bottom of a page (≈3 body lines). */
    followSpace: number,
  ): void => {
    y = ensureBodyPage();
    doc.font(FONT_BOLD).fontSize(headingSize);
    const headingH = doc.heightOfString(headingText, { width: USABLE_W }) + 3;
    if (y + gapBefore + headingH + followSpace > CONTENT_BOTTOM) {
      y = addRlaPage();
    }
    y += gapBefore;
    doc.font(FONT_BOLD).fontSize(headingSize).fillColor("#000");
    doc.text(headingText, MARGIN, y, { width: USABLE_W });
    y += headingH;
    doc.fillColor("#000");
  };

  const drawRichBody = (segs: PdfRtSeg[]): void => {
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
    const bodyH = richBlockHeight(doc, USABLE_W, segs, FONT_SIZE_BODY, RICH_LINE_H);
    if (y + bodyH > CONTENT_BOTTOM && bodyH <= CONTENT_BOTTOM - MARGIN) {
      y = addRlaPage();
    }
    const drawn = drawRichBlock(doc, MARGIN, y, USABLE_W, segs, FONT_SIZE_BODY, {
      lineH: RICH_LINE_H,
      maxY: CONTENT_BOTTOM,
      onPageBreak: () => addRlaPage(),
      justify: true, // narrative sections justify — same as the other reports
    });
    y = drawn.y + 6;
    doc.fillColor("#000");
  };

  /** A rich-text section: heading + entered content kept together (the
      body height is measured BEFORE the heading is drawn — the page-break
      rule). Skipped entirely when the section is removed or empty. */
  const drawRichSection = (title: string, section: { enabled: boolean; value: string }): void => {
    if (!section.enabled) return;
    const richSegsRaw = parseRt1(section.value);
    const segs = richSegsRaw ? sanitizeRt1Segs(richSegsRaw) : null;
    if (!segs || !segs.length) return;
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
    const bodyH = richBlockHeight(doc, USABLE_W, segs, FONT_SIZE_BODY, RICH_LINE_H);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SECTION);
    const headingH = doc.heightOfString(title, { width: USABLE_W }) + 3;
    const gapBefore = 8;
    const gapAfter = 8;
    const minBodyPreviewH = FONT_SIZE_BODY * 3 + 4;
    const needed =
      bodyH > CONTENT_BOTTOM - MARGIN
        ? gapBefore + headingH + gapAfter + minBodyPreviewH
        : gapBefore + headingH + gapAfter + bodyH + 6;
    y = ensureBodyPage();
    if (y + needed > CONTENT_BOTTOM) y = addRlaPage();
    pushToc(title, pageNo);
    y += gapBefore;
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SECTION).fillColor("#000");
    doc.text(title, MARGIN, y, { width: USABLE_W });
    y += headingH + gapAfter;
    doc.fillColor("#000");
    drawRichBody(segs);
  };

  // ── The RLA calculation (shared engine — the editor shows exactly this) ──
  const calc: RlaCalcResult = computeRla(
    state.calc,
    report.inspectionDate instanceof Date
      ? report.inspectionDate.toISOString().slice(0, 10)
      : String(report.inspectionDate ?? "").slice(0, 10),
  );

  // ── PAGE 3: Result → Observation and Summary → Remanent Life Summary ──
  drawRichSection(RLA_SECTION_TITLES.result, state.result);
  drawRichSection(RLA_SECTION_TITLES.observationSummary, state.observationSummary);
  if (state.remanentLifeSummary.enabled) {
    drawSectionHeading(RLA_SECTION_TITLES.remanentLifeSummary, FONT_SIZE_SECTION, 8, 40);
    pushToc(RLA_SECTION_TITLES.remanentLifeSummary, pageNo);
    // Component-wise summary table (only rows that actually computed).
    const sumRows: string[][] = [];
    for (const c of [calc.shell, calc.dish, ...calc.nozzles]) {
      if (!c || c.tRequired === null) continue;
      sumRows.push([
        c.name,
        c.tInitial !== null ? fmt(c.tInitial, 2) : "\u2014",
        fmt(c.tActual, 2),
        fmt(c.tRequired),
        c.rate !== null ? fmt(c.rate, 4) : "\u2014",
        c.remainingLife !== null ? fmt(c.remainingLife, 1) : "\u2014",
        c.halfLife !== null ? fmt(c.halfLife, 1) : "\u2014",
      ]);
    }
    if (sumRows.length > 0) {
      y += 6;
      y = drawRlaTable(
        doc, y,
        [128, 72, 72, 80, 82, 55, 50],
        ["Component", "Nominal t (mm)", "Actual t (mm)", "Required t (mm)", "CR (mm/yr)", "RL (yr)", "\u00bd RL (yr)"],
        sumRows,
        { maxY: CONTENT_BOTTOM, onPageBreak: () => addRlaPage() },
      );
      if (calc.summary) {
        y += 8;
        doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
        doc.text("Next Inspection Recommendation", MARGIN, y, { width: USABLE_W });
        y += doc.heightOfString("Next Inspection Recommendation", { width: USABLE_W }) + 4;
        doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY);
        const recLines = [
          `Governing component: ${calc.summary.governing} (\u00bd remaining life ${fmt(calc.summary.governingHalfLife, 1)} years).`,
          `Next internal / on-stream inspection (API 510, 6.5.1 \u2014 the lesser of \u00bd RL or 10 years): ${calc.summaryExtra?.nextInternalDue ?? "\u2014"} (${fmt(calc.summary.internalIntervalYears, 1)} years).`,
          `Next external visual inspection (API 510, 6.4.1 \u2014 the lesser of 5 years and the internal interval): ${calc.summaryExtra?.nextExternalDue ?? "\u2014"} (${fmt(calc.summary.externalIntervalYears, 1)} years).`,
        ];
        for (const ln of recLines) {
          const wrapped = wrapRlaCell(doc, ln, USABLE_W, FONT_SIZE_BODY);
          for (const wl of wrapped) {
            if (y + 16 > CONTENT_BOTTOM) y = addRlaPage();
            doc.text(wl, MARGIN, y, { width: USABLE_W });
            y += 15;
          }
        }
        const apiNote =
          "The period between internal / on-stream inspections and thickness measurement inspections shall not exceed one-half the remaining life of the vessel or 10 years, whichever is less (API 510, 11th edition, 6.5.1.1 and 6.5.1.2). Each aboveground vessel shall be given a visual external inspection at an interval that does not exceed the lesser of five years or the required internal / on-stream inspection (API 510, 11th edition, 6.4.1).";
        for (const wl of wrapRlaCell(doc, apiNote, USABLE_W, 9.5)) {
          if (y + 14 > CONTENT_BOTTOM) y = addRlaPage();
          doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#555");
          doc.text(wl, MARGIN, y, { width: USABLE_W });
          y += 12;
        }
        doc.fillColor("#000");
      }
    }
  }

  // ── PAGE 4: Remanent Life Calculation — ALWAYS on its own fresh page ──
  const calcAny =
    state.remanentLifeCalculation.enabled ||
    RLA_CALC_KEYS.some((k) => state.remanentLifeCalculation.subs[k].enabled);
  const tableFlow = { maxY: CONTENT_BOTTOM, onPageBreak: () => addRlaPage() };
  const readingsTable = (title: string, r: RlaComponentResult): number => {
    const intervals = title === "Shell"
      ? state.calc.readingsShell
      : title === "Dish end"
        ? state.calc.readingsDish
        : null;
    return drawRlaTable(
      doc, y,
      [107.8, 107.8, 107.8, 107.8, 107.8],
      ["Component", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Intervals LT / ST (yr)"],
      [[
        title,
        r.tInitial !== null ? fmt(r.tInitial, 2) : "\u2014",
        r.tPrevious !== null ? fmt(r.tPrevious, 2) : "\u2014",
        fmt(r.tActual, 2),
        intervals ? `${intervals.intervalLt || "\u2014"} / ${intervals.intervalSt || "\u2014"}` : "\u2014",
      ]],
      tableFlow,
    );
  };

  if (calcAny) {
    y = addRlaPage(); // separate page, exactly as the client specified
    if (state.remanentLifeCalculation.enabled) {
      drawSectionHeading(RLA_SECTION_TITLES.remanentLifeCalculation, FONT_SIZE_SECTION, 0, 40);
      pushToc(RLA_SECTION_TITLES.remanentLifeCalculation, pageNo);
      // Design data and head geometry (the inspector-verifiable inputs).
      drawSectionHeading("Design Data and Head Geometry", FONT_SIZE_BODY, 4, 60);
      y = drawRlaTable(
        doc, y,
        [150, 180, 90, 119],
        ["Parameter", "Value", "Unit", "Reference"],
        [
          ["Equipment", state.equipmentName.trim() || "\u2014", "", ""],
          ["Vessel orientation", state.calc.vesselOrientation === "VERTICAL" ? "Vertical pressure vessel" : "Horizontal pressure vessel", "", ""],
          ["Head type (dish end)", RLA_HEAD_LABEL[state.calc.headType], "", RLA_HEAD_CLAUSE[state.calc.headType]],
          ["Design pressure P", fmt(Number(state.calc.designPressure) || null, 4), state.calc.pressureUnit === "MPa" ? "MPa" : state.calc.pressureUnit === "KGF_CM2" ? "kg/cm\u00b2" : "psi", "\u2014"],
          ["Allowable stress S", fmt(Number(state.calc.allowableStress) || null, 2), state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : "psi", "ASME Sec. II, Part D"],
          ["Weld joint efficiency E", fmt(Number(state.calc.jointEfficiency) || null, 2), "\u2014", "ASME VIII-1, UW-12"],
          ["Corrosion allowance CA", fmt(Number(state.calc.corrosionAllowance) || null, 2), "mm", "\u2014"],
          ["Shell inside diameter D", fmt(Number(state.calc.shellDiameterMm) || null, 1), "mm", "\u2014"],
          ["Shell design thickness", fmt(Number(state.calc.shellDesignThicknessMm) || null, 2), "mm", "\u2014"],
          ["Dish end inside diameter D", fmt(Number(state.calc.dishDiameterMm) || null, 1), "mm", "\u2014"],
          ["Dish end design thickness", fmt(Number(state.calc.dishDesignThicknessMm) || null, 2), "mm", "\u2014"],
          ["Shell MOC", state.calc.shellMoc || "\u2014", "", ""],
          ["Head MOC", state.calc.headMoc || "\u2014", "", ""],
          ["Nozzle MOC", state.calc.nozzleMoc || "\u2014", "", ""],
        ],
        tableFlow,
      );
      y += 6;
    }
    for (const key of RLA_CALC_KEYS) {
      if (!state.remanentLifeCalculation.subs[key].enabled) continue;
      drawSectionHeading(RLA_CALC_LABELS[key], FONT_SIZE_BODY, 6, 60);
      switch (key) {
        case "shellLife": {
          if (calc.shell) {
            y = readingsTable("Shell", calc.shell);
            y += 4;
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(rateStepsOf(calc.shell)), tableFlow);
          }
          break;
        }
        case "dishEndLife": {
          if (calc.dish) {
            y = readingsTable("Dish end", calc.dish);
            y += 4;
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(rateStepsOf(calc.dish)), tableFlow);
          }
          break;
        }
        case "nozzleLife": {
          for (const nz of calc.nozzles) {
            drawSectionHeading(nz.label, 10.5, 4, 60);
            if (nz.tActual !== null) {
              y = drawRlaTable(
                doc, y,
                [107.8, 107.8, 107.8, 107.8, 107.8],
                ["Nozzle", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Pipe OD (mm)"],
                [[nz.label, nz.tInitial !== null ? fmt(nz.tInitial, 2) : "\u2014", nz.tPrevious !== null ? fmt(nz.tPrevious, 2) : "\u2014", fmt(nz.tActual, 2), nz.odMm !== null ? fmt(nz.odMm, 2) : "\u2014"]],
                tableFlow,
              );
              y += 4;
              y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(rateStepsOf(nz)), tableFlow);
            }
            y += 4;
          }
          break;
        }
        case "allowableStress": {
          y = drawRlaTable(
            doc, y,
            [110, 175, 130, 124],
            ["Component", "MOC", "Max. allowable stress S", "Joint efficiency E"],
            [
              ["Shell", state.calc.shellMoc || "\u2014", `${fmt(Number(state.calc.allowableStress) || null, 2)} ${state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : "psi"}`, fmt(Number(state.calc.jointEfficiency) || null, 2)],
              ["Dish end", state.calc.headMoc || "\u2014", "\u2014", "\u2014"],
              ["Nozzles", state.calc.nozzleMoc || "\u2014", "\u2014", "\u2014"],
            ],
            tableFlow,
          );
          y += 4;
          break;
        }
        case "shellMinThickness": {
          if (calc.shell) {
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(calc.shell.steps), tableFlow);
            y += 4;
          }
          break;
        }
        case "dishEndMinThickness": {
          if (calc.dish) {
            y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(calc.dish.steps), tableFlow);
            y += 4;
          }
          break;
        }
        case "nozzleMinThickness": {
          for (const nz of calc.nozzles) {
            drawSectionHeading(nz.label, 10.5, 4, 60);
            if (nz.steps.length > 0) {
              y = drawRlaTable(doc, y, CALC_TABLE_COLS, ["Step", "Formula", "Substitution", "Result", "Reference"], calcStepTableRows(nz.steps), tableFlow);
              y += 4;
            }
          }
          break;
        }
      }
    }
    // Applicable code references (RLA Calculation Software.pdf §7).
    if (state.remanentLifeCalculation.enabled) {
      drawSectionHeading("Applicable Code References", FONT_SIZE_BODY, 8, 80);
      const refs: string[][] = [
        ["Cylindrical shell", "ASME VIII-1, UG-27(c)(1)"],
        [state.calc.headType === "TORI_STANDARD" ? "Standard torispherical head" : state.calc.headType === "TORI_GENERAL" ? "General torispherical head" : state.calc.headType === "HEMISPHERICAL" ? "Hemispherical head" : state.calc.headType === "FLAT" ? "Flat head" : state.calc.headType === "CONICAL" ? "Conical head" : "Ellipsoidal head", RLA_HEAD_CLAUSE[state.calc.headType]],
        ["Nozzle neck thickness", "ASME VIII-1, UG-45 + UG-16(b)"],
        ["Allowable stress", "ASME Section II, Part D"],
        ["Joint efficiency", "ASME VIII-1, UW-12"],
        ["Remaining life calculation", "API 510, Section 7.1 / 7.2 (11th edition)"],
        ["General metal loss", "API 579-1, Part 4"],
        ["Local metal loss", "API 579-1, Part 5"],
        ["Pitting corrosion", "API 579-1, Part 6"],
      ];
      y = drawRlaTable(doc, y, [269, 270], ["Assessment", "Code reference"], refs, tableFlow);
      y += 4;
      const note = "The formulas above are for internal pressure and are subject to the respective code applicability limits. Verify the clause references and formula applicability limits against the controlled copy of the applicable ASME code edition before issuing the final client report.";
      for (const wl of wrapRlaCell(doc, note, USABLE_W, 9.5)) {
        if (y + 14 > CONTENT_BOTTOM) y = addRlaPage();
        doc.font(FONT_REGULAR).fontSize(9.5).fillColor("#555");
        doc.text(wl, MARGIN, y, { width: USABLE_W });
        y += 12;
      }
      doc.fillColor("#000");
    }
  }

  // ── Inspection photographs — one per page, caption below (after the
  // calculation, before the drawings) ──
  for (const [pi, photo] of state.photos.entries()) {
    if (!photo.enabled || !photo.path || !existsSync(photo.path)) continue;
    try {
      const prepared = await loadEmbeddableImage(photo.path);
      const buf = prepared ?? readFileSync(photo.path);
      y = addRlaPage();
      pushToc(photo.caption.trim() || `Photograph ${pi + 1}`, pageNo);
      drawPhotoPage(doc, buf, photo.caption, pi + 1);
    } catch (err) {
      console.error("[RLA PDF] photo embed failed:", err);
    }
  }

  // ── PAGE 5+: drawings — ONE per page, in list order ──
  for (const drawing of state.drawings) {
    if (!drawing.enabled || !drawing.imagePath || !existsSync(drawing.imagePath)) continue;
    y = addRlaPage();
    pushToc(drawing.heading.trim() || "Drawing", pageNo);
    try {
      const prepared = await loadEmbeddableImage(drawing.imagePath);
      const buf = prepared ?? readFileSync(drawing.imagePath);
      drawDrawingPage(doc, drawing, buf);
    } catch (err) {
      console.error("[RLA PDF] drawing embed failed:", err);
      doc.font(FONT_REGULAR).fontSize(9).fillColor("#999");
      doc.text("[The drawing file could not be embedded]", MARGIN, MARGIN + 30, {
        width: USABLE_W, align: "center",
      });
      doc.fillColor("#000");
    }
  }

  doc.end();
  await new Promise<void>((resolve) => doc.on("end", () => resolve()));
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}
