// ─── RFET (Remote Field Electromagnetic Testing) report PDF generator ───
// FRONT PAGE + NAVIGATION ONLY module for now (the client's instruction):
// the RFET technical specification is pending its own reference document,
// so this generator prints the standard VBT-style front page followed by a
// single explicit pending-notice page. NOTHING is copied from the ECT
// report and no technical content is invented — the PDF can never present
// an incomplete technical report.
import PDFDocument from "pdfkit";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "../reviewed-by";
import {
  MARGIN,
  FONT_BOLD,
  FONT_REGULAR,
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  fitInside,
} from "./pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
  buildFrontPageInfoRows,
  type FrontPageInfoReport,
} from "@/lib/report-frontpage";
import { normalizeRfetFormState, type RfetFormState } from "@/lib/rfet-form";

type Doc = PDFDocument.PDFDocument;

const PAGE_W = 595.28;
const PAGE_H = 841.89;

const FONT_SIZE_BODY = 12.5;
const USABLE_W = PAGE_W - 2 * MARGIN;

const INFO_BORDER = "#888";
const SIGNOFF_BORDER = "#999";
const CONTENT_TEXT = "#2b2b2b";
const TABLE_OUTER_BORDER = "#374151";

const RFET_REPORT_TITLE = "REMOTE FIELD ELECTROMAGNETIC TESTING";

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

export async function generateRfetReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const report = await db.rfetInspection.findUnique({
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
  if (!report) throw new Error(`RFET report not found: ${reportId}`);

  const state: RfetFormState = normalizeRfetFormState(safeParse(report.formState));

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — Remote Field Electromagnetic Testing`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(writable);
  registerFonts(doc);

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

  const logoH = FRONT_LOGO_BOX_PORTRAIT.h;
  const logoW = FRONT_LOGO_BOX_PORTRAIT.w;

  const drawLogoInBox = (logoPath: string | null, boxX: number, boxY: number, boxW: number, boxH: number, fallbackText: string) => {
    const hasLogo = Boolean(logoPath && existsSync(logoPath));
    if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
    if (logoPath && hasLogo) {
      try {
        const prepared = logoPrepared.get(logoPath);
        const buf = prepared ?? readFileSync(logoPath);
        const dims = imageSize(buf, doc);
        if (dims.w > 0 && dims.h > 0) {
          const ratio = Math.min(boxW * 0.92 / dims.w, boxH * 0.88 / dims.h);
          doc.image(buf, boxX + (boxW - dims.w * ratio) / 2, boxY + (boxH - dims.h * ratio) / 2, {
            width: dims.w * ratio, height: dims.h * ratio,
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
  };

  // Front-page header: [ArunTech logo | company name (blue) / REMOTE FIELD
  // ELECTROMAGNETIC TESTING | client logo]. The obsolete "Tubular Equipment"
  // heading was removed on client instruction: the two remaining lines are
  // vertically centred in the 75 pt logo band (14 pt company ≈ 17 pt + 13 pt
  // title ≈ 16 pt ≈ 33 pt → start ≈ 21 pt from the band top, the same maths
  // the ECT header now uses).
  const drawPageHeader = (topY: number): number => {
    const hPad = 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = USABLE_W - 2 * (logoW + hPad);
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + 21, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(RFET_REPORT_TITLE, centerX, topY + 40, { width: centerW, align: "center" });
    doc.fillColor("#000");
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, PAGE_W - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    return topY + logoH + 10;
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

  // ── PAGE 1 — STANDARD FRONT PAGE (VBT-style) ──
  let pageNo = 1;
  let y = drawPageHeader(MARGIN);
  drawPageFooter(doc, pageNo);

  const clientDetails = [
    report.client.contactName, report.client.contactPhone,
    report.client.contactEmail, report.client.address,
  ].map((s) => String(s ?? "").trim()).filter(Boolean).join("  ·  ");
  const infoRows = buildFrontPageInfoRows({
    reportType: "TANK_UTM",
    reportNumber: report.reportNumber,
    inspectionDate: report.inspectionDate,
    fromDate: report.inspectionDate,
    toDate: report.inspectionDate,
    client: { name: report.client.name },
    clientDetails,
    plant: { name: report.plant?.name ?? null, location: report.plant?.location ?? report.location ?? null },
    inspectionArea: state.unit,
    pipelineDescription: state.equipmentName,
    pipelineIdentificationNumber: state.equipmentIdNo,
    materialOfConstruction: "",
    applicableStandard: "",
    standardEdition: "",
    inspectorName: report.inspectorName ?? "",
  } as unknown as FrontPageInfoReport);

  const fontSizeInfo = FONT_SIZE_BODY;
  const cellPad = 5;

  const signScans = [
    { cat: "SIGN_PREPARED", label: "Prepared By", name: state.signPrepared.name, designation: state.signPrepared.designation, dateVal: fmtDMY(state.signPrepared.date) },
    // Reviewed By is company-fixed (../reviewed-by.ts); the standard also
    // covers legacy states stored before the field existed.
    { cat: "SIGN_REVIEWED", label: "Reviewed By", name: state.signReviewed.name || REVIEWED_BY_NAME, designation: state.signReviewed.designation || REVIEWED_BY_DESIGNATION, dateVal: fmtDMY(state.signReviewed.date) },
    { cat: "SIGN_APPROVED", label: "Approved By", name: state.signApproved.name, designation: state.signApproved.designation, dateVal: report.approvedAt ? fmtDMY(report.approvedAt) : "" },
  ];
  const signBoxH = 64;
  const signOffBlockH = 20 + signBoxH + 8;
  const bottomSignOffY = PAGE_H - 62 - signOffBlockH - 6;
  const signOffY = bottomSignOffY;
  const maxRowY = bottomSignOffY - 12;

  // Full-width two-column information table (no primary-photo branch — the
  // minimal RFET front page keeps the plain layout).
  {
    const tvLabelW = 150;
    const tvValueW = USABLE_W - tvLabelW;
    const measured = infoRows.map(([label, rawValue]) => {
      doc.font(FONT_BOLD).fontSize(fontSizeInfo);
      const labelH = doc.heightOfString(label, { width: tvLabelW - 2 * cellPad });
      doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
      const valStr = String(rawValue ?? "").trim() === "" ? "—" : String(rawValue);
      const valH = doc.heightOfString(valStr, { width: tvValueW - 2 * cellPad });
      return {
        label,
        valStr,
        labelH,
        valH,
        naturalH: Math.max(22, Math.max(labelH, valH) + cellPad * 2),
        rowH: 0,
      };
    });
    const bandTop = y + 10;
    const bandH = Math.max(0, maxRowY - 14 - bandTop);
    const naturalTotal = measured.reduce((acc, m) => acc + m.naturalH, 0);
    const ROW_H_CAP = 44;
    const minNatural = measured.length ? Math.min(...measured.map((m) => m.naturalH)) : 0;
    const grow = measured.length && bandH > naturalTotal
      ? Math.max(0, Math.min(ROW_H_CAP - minNatural, Math.floor((bandH - naturalTotal) / measured.length)))
      : 0;
    for (const m of measured) m.rowH = Math.max(m.naturalH, Math.min(ROW_H_CAP, m.naturalH + grow));
    const totalH = measured.reduce((acc, m) => acc + m.rowH, 0);
    y = bandTop + Math.max(0, Math.floor((bandH - totalH) / 2));
    for (const m of measured) {
      if (y + m.rowH > maxRowY) break;
      const labelY = y + Math.max(cellPad - 2, (m.rowH - m.labelH) / 2);
      const valueY = y + Math.max(cellPad - 2, (m.rowH - m.valH) / 2);
      doc.font(FONT_BOLD).fontSize(fontSizeInfo).fillColor("#000");
      doc.rect(MARGIN, y, tvLabelW, m.rowH).stroke(INFO_BORDER);
      doc.text(m.label, MARGIN + cellPad, labelY, { width: tvLabelW - 2 * cellPad, align: "left" });
      doc.font(FONT_REGULAR).fontSize(fontSizeInfo);
      doc.rect(MARGIN + tvLabelW, y, tvValueW, m.rowH).stroke(INFO_BORDER);
      doc.text(m.valStr, MARGIN + tvLabelW + cellPad, valueY, { width: tvValueW - 2 * cellPad, align: "left" });
      y += m.rowH;
    }
  }

  // ── SIGN-OFF — standard three-box block ──
  {
    const signW = (PAGE_W - 2 * MARGIN - 2 * 4) / 3;
    doc.moveTo(MARGIN, signOffY - 6).lineTo(PAGE_W - MARGIN, signOffY - 6).stroke("#ccc");
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text("Sign-Off", MARGIN, signOffY);
    const boxY = signOffY + 20;
    for (let i = 0; i < signScans.length; i++) {
      const b = signScans[i];
      const x = MARGIN + i * (signW + 4);
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.rect(x, boxY, signW, signBoxH).stroke(SIGNOFF_BORDER);
      doc.text(b.label, x + 4, boxY + 4, { width: signW - 8 });
      doc.fillColor("#000");
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY);
      doc.text(b.name || "—", x + 4, boxY + 20, { width: signW - 8 });
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(b.designation || "—", x + 4, boxY + 36, { width: signW - 8 });
      doc.fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
      doc.text(`Date: ${b.dateVal?.trim() || "—"}`, x + 4, boxY + 50, { width: signW - 8 });
      doc.fillColor("#000");
    }
  }

  // ── PAGE 2 — explicit pending notice (never a fake technical report) ──
  doc.addPage();
  pageNo += 1;
  y = drawPageHeader(MARGIN);
  drawPageFooter(doc, pageNo);
  y += 60;
  doc.rect(MARGIN, y, USABLE_W, 120).fillAndStroke("#f1f4f9", TABLE_OUTER_BORDER);
  doc.font(FONT_BOLD).fontSize(13).fillColor("#1f2937");
  doc.text("RFET Technical Report — Pending", MARGIN + 16, y + 20, { width: USABLE_W - 32, align: "center" });
  doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor(CONTENT_TEXT);
  doc.text(
    "The RFET technical sections (observations, instrument details, " +
    "calibration, results and certificates) will be implemented once the " +
    "client's RFET reference document and option lists are provided. No " +
    "technical content is invented or carried over from other modules.",
    MARGIN + 24, y + 52, { width: USABLE_W - 48, align: "center" },
  );
  doc.fillColor("#000");

  void fitInside;
  doc.end();
}
