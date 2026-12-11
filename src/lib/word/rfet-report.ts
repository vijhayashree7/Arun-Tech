// ─── RFET (Remote Field Electromagnetic Testing) report — WORD (.docx) generator ───
// The editable counterpart of generateRfetReportPdf (src/lib/pdf/rfet-report.ts),
// built on the SHARED docx toolkit (word/docx-kit.ts) exactly like the ECT and
// Hardness Word generators: the same page furniture (logo band header on every
// page, "Page N" footer), the same validation-and-correction pass before the
// document is packed, vertically centred cells and fixed table layouts.
//
// The RFET PDF is a FRONT PAGE + NAVIGATION-ONLY module (the client's
// instruction until the RFET reference document arrives), so this generator
// mirrors it page for page and invents nothing:
//
//   Page 1 — the standard VBT-style front page: logo band header (service
//            logo | company + report title | client logo), the full-width
//            two-column information table with the PDF's exact 150 pt label
//            column, row-growth and band-centring maths, and the three-box
//            Sign-Off block pinned to the page bottom (divider rule,
//            "Sign-Off" heading, Prepared / Reviewed / Approved boxes with
//            the PDF's #999 borders).
//   Page 2 — the explicit "RFET Technical Report — Pending" notice: the
//            #f1f4f9 filled, #374151-bordered box with its centred title and
//            body text (pre-wrapped on the PDF's narrower measure).
//
// NOTHING is copied from the ECT report and no technical content is invented.
// An optional ToC page — the ECT word generator's exact approach: caller-
// supplied tocData rows printed with dot leaders and indented sub-rows — is
// rendered between the front page and the notice ONLY when a caller supplies
// tocData; the default download therefore matches the PDF page set exactly.
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import { existsSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import { loadEmbeddableImage, findServiceLogo, imageSize } from "@/lib/pdf/pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "@/lib/reviewed-by";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  buildFrontPageInfoRows,
  type FrontPageInfoReport,
} from "@/lib/report-frontpage";
import { normalizeRfetFormState, type RfetFormState } from "@/lib/rfet-form";
import {
  PAGE,
  HEADER,
  FONTS,
  TABLE,
  fitBox,
  ptToTwip,
  ptToPx,
  DOCX,
} from "@/lib/hardness-layout";
import {
  type Block,
  type ParBlock,
  type CellSpec,
  type RowSpec,
  type TableBlock,
  type DocImage,
  validateAndCorrectBlocks,
  materialise,
  wrapLinesPt,
  imageFormat,
  safeParse,
  par,
  pageBreak,
  spacer,
  keepWhole,
  textParCell,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
} from "@/lib/word/docx-kit";

const RFET_REPORT_TITLE = "REMOTE FIELD ELECTROMAGNETIC TESTING";

// ── Type scale — the shared Word family tiers (body/table 12.5 pt,
//    subheadings 14.5 pt; main titles would be 16 pt but the RFET PDF prints
//    no 16 pt element) ──
const FONT_BODY = 12.5;
const FONT_SUB = 14.5;
const BODY_HALF = Math.round(FONT_BODY * 2); // 25 half-points
const SUB_HALF = Math.round(FONT_SUB * 2);   // 29 half-points
const CELL_LINE_H = FONTS.cellLineH;         // one wrapped line in a cell (13 pt)

// ── Colours — the RFET PDF's exact palette ──
const INFO_BORDER = "888888";        // front-page information table (#888)
const SIGNOFF_BORDER = "999999";     // sign-off boxes (#999)
const CONTENT_TEXT = "2B2B2B";       // #2b2b2b secondary text
const PENDING_FILL = "F1F4F9";       // notice box fill (#f1f4f9)
const PENDING_BORDER = "374151";     // notice box outer border (#374151)
const PENDING_TITLE_COLOR = "1F2937";// notice title (#1f2937)

// ── Page geometry — the RFET PDF's numbers verbatim (PAGE.w / PAGE.margin /
//    HEADER.logoBox equal the PDF's 595.28 / 28 / FRONT_LOGO_BOX_PORTRAIT) ──
const usableWPt = PAGE.w - 2 * PAGE.margin;          // 539.28 — the PDF's USABLE_W
const contentWTwip = DOCX.contentWTwip;
const RFET_BODY_TOP = PAGE.margin + HEADER.logoBoxH + 10; // 113 — drawPageHeader's return
const bandTop = RFET_BODY_TOP + 10;                  // 123 — information band top

// ── Sign-off block — the PDF's fixed bottom-of-page-1 position ──
const SIGN_BOX_H = 64;
const SIGN_LABEL_H = 20;
const SIGN_BOX_GAP = 4;                              // gap between the three boxes
const signOffBlockH = SIGN_LABEL_H + SIGN_BOX_H + 8; // 92
const bottomSignOffY = PAGE.h - 62 - signOffBlockH - 6; // 681.89
const maxRowY = bottomSignOffY - 12;                 // 669.89

// ── Information band — the PDF's row-growth + centring constants ──
const INFO_LABEL_W = 150;                            // the PDF's tvLabelW
const ROW_H_CAP = 44;
const bandH = Math.max(0, Math.floor(maxRowY - 14 - bandTop)); // 532

// ── Pending notice — the PDF's exact wording ──
const PENDING_TITLE = "RFET Technical Report — Pending";
const PENDING_NOTICE_TEXT =
  "The RFET technical sections (observations, instrument details, " +
  "calibration, results and certificates) will be implemented once the " +
  "client's RFET reference document and option lists are provided. No " +
  "technical content is invented or carried over from other modules.";

type RfetTocEntry = { num: string; title: string; indent: boolean; page: number };

async function loadDocImage(filePath: string): Promise<DocImage | null> {
  const buf = await loadEmbeddableImage(filePath);
  if (!buf) return null;
  const fmt = imageFormat(buf);
  if (!fmt) return null;
  const dims = imageSize(buf, null as never);
  if (!dims || dims.w <= 0 || dims.h <= 0) return null;
  return { buf, fmt, w: dims.w, h: dims.h };
}

function fmtDMY(d: string | Date | null | undefined): string {
  if (!d) return "";
  try {
    const dt = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dt.getTime())) return String(d);
    return `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}/${dt.getFullYear()}`;
  } catch {
    return String(d);
  }
}

// ═══ Page furniture — the ECT word generator's exact band, with the RFET
//     report title (logo | company + title | logo, 100 × 75 pt boxes) ═══
function buildPageHeader(serviceLogo: DocImage | null, clientLogo: DocImage | null, clientName: string, title: string): Header {
  const logoBoxWPx = ptToPx(HEADER.logoBoxW) - 8;
  const logoBoxHPx = ptToPx(HEADER.logoBoxH) - 8;
  const ddd = { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" };
  const logoPar = (img: DocImage | null, fallback: string): Paragraph => {
    if (!img) {
      return new Paragraph({
        children: [new TextRun({ text: fallback, font: FONT_FAMILY, size: 14, color: "999999" })],
        alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
      });
    }
    const fit = fitBox(img.w, img.h, logoBoxWPx, logoBoxHPx);
    return new Paragraph({
      children: [new ImageRun({ data: img.buf, type: img.fmt, transformation: { width: Math.round(fit.w), height: Math.round(fit.h) } })],
      alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  };
  const logoBand = new Table({
    width: { size: contentWTwip, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [ptToTwip(HEADER.logoBoxW), contentWTwip - 2 * ptToTwip(HEADER.logoBoxW), ptToTwip(HEADER.logoBoxW)],
    borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER, insideHorizontal: NO_BORDER, insideVertical: NO_BORDER },
    rows: [new TableRow({
      height: { value: ptToTwip(HEADER.logoBoxH), rule: "exact" as never },
      cantSplit: true,
      children: [
        new TableCell({
          children: [logoPar(serviceLogo, "ARUNTECH\nLogo")],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(HEADER.logoBoxW), type: WidthType.DXA },
          borders: serviceLogo ? noBorders : { top: ddd, bottom: ddd, left: ddd, right: ddd },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [
            new Paragraph({
              children: [new TextRun({ text: REPORT_COMPANY_NAME, font: FONT_FAMILY, size: Math.round(REPORT_COMPANY_FONT_PT * 2), bold: true, color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() })],
              alignment: AlignmentType.CENTER,
              spacing: { after: ptToTwip(4), line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            new Paragraph({
              children: [new TextRun({ text: title, font: FONT_FAMILY, size: Math.round(REPORT_TITLE_FONT_PT * 2), bold: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(REPORT_TITLE_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
          ],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: contentWTwip - 2 * ptToTwip(HEADER.logoBoxW), type: WidthType.DXA },
          borders: noBorders,
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [logoPar(clientLogo, `${clientName.slice(0, 28)}\nClient Logo`)],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(HEADER.logoBoxW), type: WidthType.DXA },
          borders: clientLogo ? noBorders : { top: ddd, bottom: ddd, left: ddd, right: ddd },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
      ],
    })],
  });
  return new Header({ children: [logoBand] });
}

const pageFooter = () => new Footer({
  children: [new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
    children: [
      new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
      new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
    ],
  })],
});

// ═══ Front-page information table — the PDF's exact maths: 150 pt label
//     column, natural row heights (min 22 pt), the shared band growth up to
//     the 44 pt cap and the vertical centring inside the band. ═══
function buildInfoTable(rows: Array<[string, string | null | undefined]>): { table: TableBlock; totalHPt: number } {
  const labelWPt = INFO_LABEL_W;
  const valueWPt = usableWPt - labelWPt;
  const labelW = ptToTwip(labelWPt);
  const valueW = contentWTwip - labelW;
  const measured = rows.map(([label, rawValue]) => {
    const valStr = String(rawValue ?? "").trim() === "" ? "—" : String(rawValue);
    const lines = Math.max(
      wrapLinesPt(label, labelWPt - 2 * TABLE.cellPad, FONT_BODY, true).length,
      wrapLinesPt(valStr, valueWPt - 2 * TABLE.cellPad, FONT_BODY).length,
    );
    return {
      label,
      valStr,
      naturalH: Math.max(TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad),
    };
  });
  const naturalTotal = measured.reduce((acc, m) => acc + m.naturalH, 0);
  const minNatural = measured.length ? Math.min(...measured.map((m) => m.naturalH)) : 0;
  const grow = measured.length && bandH > naturalTotal
    ? Math.max(0, Math.min(ROW_H_CAP - minNatural, Math.floor((bandH - naturalTotal) / measured.length)))
    : 0;
  const rowHs = measured.map((m) => Math.max(m.naturalH, Math.min(ROW_H_CAP, m.naturalH + grow)));
  const rowSpecs: RowSpec[] = measured.map((m, i) => ({
    exactHeightTwip: ptToTwip(rowHs[i]),
    cells: [
      textParCell(m.label, { wTwip: labelW, bold: true, sizeHalfPt: BODY_HALF, borderHex: INFO_BORDER }),
      textParCell(m.valStr, { wTwip: valueW, sizeHalfPt: BODY_HALF, borderHex: INFO_BORDER }),
    ],
  }));
  return {
    table: { kind: "table", colWidths: [labelW, valueW], rows: keepWhole(rowSpecs), borders: "none" },
    totalHPt: rowHs.reduce((a, b) => a + b, 0),
  };
}

// ═══ Sign-Off — the divider rule (a fine underscore-leader tab line, the
//     Word twin of the PDF's #ccc rule), the bold heading and the three
//     bordered boxes (label / name / designation / date), 4 pt gaps. ═══
function buildSignOff(signScans: Array<{ label: string; name: string; designation: string; dateVal: string }>): TableBlock {
  const boxWPt = (usableWPt - 2 * SIGN_BOX_GAP) / 3;
  const boxWTwip = ptToTwip(boxWPt);
  const gapWTwip = ptToTwip(SIGN_BOX_GAP);
  const innerWPt = boxWPt - 2 * TABLE.cellPad;
  const boxes = signScans.map((b) => {
    const name = b.name || "—";
    const designation = b.designation || "—";
    const dateStr = `Date: ${b.dateVal?.trim() || "—"}`;
    const lines =
      wrapLinesPt(b.label, innerWPt, FONT_BODY).length +
      wrapLinesPt(name, innerWPt, FONT_BODY, true).length +
      wrapLinesPt(designation, innerWPt, FONT_BODY).length +
      wrapLinesPt(dateStr, innerWPt, FONT_BODY).length;
    const cell: CellSpec = {
      wTwip: boxWTwip,
      borderHex: SIGNOFF_BORDER,
      children: [
        par([{ text: b.label, sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }], { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2) }),
        par([{ text: name, bold: true, sizeHalfPt: BODY_HALF }], { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2) }),
        par([{ text: designation, sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }], { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2) }),
        par([{ text: dateStr, sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }], { lineTwip: ptToTwip(CELL_LINE_H) }),
      ],
    };
    // the PDF's fixed 64 pt box — grown only when wrapped text would not fit
    // (Word "exact" rows clip overflow, the PDF would overlap instead)
    const neededH = lines * CELL_LINE_H + (lines - 1) * 2 + 2 * TABLE.cellPad;
    return { cell, boxH: Math.max(SIGN_BOX_H, neededH) };
  });
  const rowH = Math.max(...boxes.map((b) => b.boxH));
  const cells: CellSpec[] = [];
  const widths: number[] = [];
  boxes.forEach((b, i) => {
    if (i > 0) {
      cells.push({ wTwip: gapWTwip, children: [par([{ text: "" }])] });
      widths.push(gapWTwip);
    }
    cells.push(b.cell);
    widths.push(boxWTwip);
  });
  const row: RowSpec = { cells, exactHeightTwip: ptToTwip(rowH) };
  return { kind: "table", colWidths: widths, rows: [row], borders: "none" };
}

// ═══ Page 2 — the explicit pending notice: the PDF's #f1f4f9 / #374151 box,
//     120 pt tall, title + body text centred (body pre-wrapped on the PDF's
//     narrower USABLE_W − 48 measure so the line breaks match). ═══
function buildPendingBox(): TableBlock {
  const lines = wrapLinesPt(PENDING_NOTICE_TEXT, usableWPt - 48, FONT_BODY);
  const children: ParBlock[] = [
    par(
      [{ text: PENDING_TITLE, bold: true, sizeHalfPt: SUB_HALF, color: PENDING_TITLE_COLOR }],
      { align: "center", lineTwip: ptToTwip(18), afterTwip: ptToTwip(12), keepNext: true },
    ),
    ...lines.map((ln) => par(
      [{ text: ln, sizeHalfPt: BODY_HALF, color: CONTENT_TEXT }],
      { align: "center", lineTwip: ptToTwip(CELL_LINE_H + 2) },
    )),
  ];
  return {
    kind: "table",
    colWidths: [contentWTwip],
    borders: "none",
    rows: [{
      exactHeightTwip: ptToTwip(120),
      cells: [{ wTwip: contentWTwip, fill: PENDING_FILL, borderHex: PENDING_BORDER, children }],
    }],
  };
}

// ═══ Entry point ═══
export async function generateRfetReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  // Data loading copied verbatim from the PDF generator (same DB model +
  // normalizer) — the photos relation comes along exactly as the PDF loads it.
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

  const serviceLogo = await (async (): Promise<DocImage | null> => {
    const p = findServiceLogo();
    return p ? loadDocImage(p) : null;
  })();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mapped = resolveClientLogo(report.client.name);
    clientLogoPath = mapped ? join(CLIENT_LOGO_DIR, mapped) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;

  const body: Block[] = [];

  // ═══ PAGE 1 — STANDARD FRONT PAGE (VBT-style) ═══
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

  // header bottom (113) → band top (123) → the band-centred table — the
  // PDF's vertical maths reproduced with spacer paragraphs.
  body.push(spacer(10));
  const { table: infoTable, totalHPt } = buildInfoTable(infoRows);
  const centerOffset = Math.max(0, Math.floor((bandH - totalHPt) / 2));
  if (centerOffset > 0) body.push(spacer(centerOffset));
  body.push(infoTable);

  // ── SIGN-OFF — pinned to the PDF's absolute bottom-of-page position ──
  const signScans = [
    { label: "Prepared By", name: state.signPrepared.name, designation: state.signPrepared.designation, dateVal: fmtDMY(state.signPrepared.date) },
    // Reviewed By is company-fixed (../reviewed-by.ts); the standard also
    // covers legacy states stored before the field existed.
    { label: "Reviewed By", name: state.signReviewed.name || REVIEWED_BY_NAME, designation: state.signReviewed.designation || REVIEWED_BY_DESIGNATION, dateVal: fmtDMY(state.signReviewed.date) },
    { label: "Approved By", name: state.signApproved.name, designation: state.signApproved.designation, dateVal: report.approvedAt ? fmtDMY(report.approvedAt) : "" },
  ];
  const tableBottom = bandTop + centerOffset + totalHPt;
  const dividerY = bottomSignOffY - 6;
  const preDivider = Math.max(0, dividerY - tableBottom);
  if (preDivider > 0) body.push(spacer(preDivider));
  // the PDF's thin #ccc divider rule before the Sign-Off heading
  body.push({
    kind: "par",
    runs: [{ text: "\t", sizeHalfPt: 8, color: "CCCCCC" }],
    lineTwip: ptToTwip(6),
    afterTwip: 0,
    tabStop: { positionTwip: contentWTwip, leader: "underscore" },
  } as ParBlock);
  body.push(par(
    [{ text: "Sign-Off", bold: true, sizeHalfPt: BODY_HALF }],
    // the PDF's exact +20 step: the heading line itself advances to the box top
    { lineTwip: ptToTwip(SIGN_LABEL_H), afterTwip: 0, keepNext: true },
  ));
  body.push(buildSignOff(signScans));

  // ═══ OPTIONAL TOC — the ECT word generator's approach: only when the
  //     caller supplies tocData rows (the default download mirrors the PDF,
  //     which prints no ToC). Bold top-level rows, indented sub-rows, dot
  //     leaders to a right tab stop, page numbers from the caller. ═══
  const tocEntries: RfetTocEntry[] = tocData && tocData.length > 0 ? tocData : [];
  if (tocEntries.length > 0) {
    body.push(pageBreak());
    body.push(par(
      [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: SUB_HALF }],
      { align: "center", lineTwip: ptToTwip(18), afterTwip: ptToTwip(10), keepNext: true },
    ));
    for (const e of tocEntries) {
      body.push({
        kind: "par",
        runs: [
          { text: `${e.indent ? "        " : ""}${e.num}. ${e.title}`, bold: !e.indent, sizeHalfPt: BODY_HALF },
          { text: "\t", sizeHalfPt: BODY_HALF },
          { text: e.page > 0 ? String(e.page) : "", bold: !e.indent, sizeHalfPt: BODY_HALF },
        ],
        lineTwip: ptToTwip(15),
        afterTwip: ptToTwip(6),
        indentLeftTwip: e.indent ? ptToTwip(16) : undefined,
        tabStop: { positionTwip: contentWTwip - ptToTwip(6), leader: "dot" },
      } as ParBlock);
    }
  }

  // ═══ PAGE 2 — EXPLICIT PENDING NOTICE (never a fake technical report) ═══
  body.push(pageBreak());
  body.push(spacer(60)); // the PDF's y += 60 before the notice box
  body.push(buildPendingBox());

  // ═══ VALIDATION + CORRECTION — before the document is packed ═══
  const validation = validateAndCorrectBlocks(body);
  if (validation.corrections.length > 0) {
    console.warn("[rfet-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    title: `${report.reportNumber} — Remote Field Electromagnetic Testing`,
    creator: REPORT_COMPANY_NAME,
    styles: { default: { document: { run: { font: FONT_FAMILY, size: BODY_HALF } } } },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(RFET_BODY_TOP),   // body starts at the PDF's 113 pt line
            right: DOCX.marginTwip,
            bottom: DOCX.bottomMarginTwip,
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),  // header band starts at the margin line
            footer: DOCX.footerTwip,        // "Page N" at the shared footer position
          },
        },
      },
      headers: { default: buildPageHeader(serviceLogo, clientLogo, report.client.name, RFET_REPORT_TITLE) },
      footers: { default: pageFooter() },
      children: materialise(body),
    }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
