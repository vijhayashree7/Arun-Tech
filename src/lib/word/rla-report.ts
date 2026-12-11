// ─── RLA (Remaining Life Assessment) report — WORD (.docx) generator ───
// The Word counterpart of generateRlaFirstPagePdf (src/lib/pdf/rla-report.ts),
// built on the SHARED docx toolkit (word/docx-kit.ts) exactly like the
// Hardness and ECT Word generators. Both exports read their page geometry
// and table column widths from the same source (the RLA PDF's constants and
// the shared hardness-layout page model), so the Word download and the PDF
// download are the same document:
//   1. Cover page — service logo LEFT, company name + report title CENTERED,
//      client logo RIGHT, the framed main image, the three sign-off boxes.
//   2. Table of Contents — entries collected from the sections that actually
//      print; page numbers EXACT via a two-pass measurement (the same
//      architecture ect-report.ts uses, and the caller may also supply the
//      measured rows through tocData).
//   3. Result → Observation and Summary (rich text through the shared RT1
//      engine) and the Remanent Life Summary heading + component table.
//   4. Remanent Life Calculation — always on its own fresh page: the main
//      heading, Design Data and Head Geometry, the seven client-specified
//      sub-sections with their calculation tables, Applicable Code References.
//   5+ Inspection photographs and drawings — ONE per page, heading ABOVE,
//      framed image, editable caption BELOW.
// Excluded (enabled=false) sections, photos and drawings never reach the
// document — and never reach the Table of Contents either, exactly like the
// PDF. An IR block list is built from the same values the PDF uses, then
// validated and corrected BEFORE the .docx is materialised.
import {
  AlignmentType,
  Document,
  Footer,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
} from "docx";
import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  parseRt1,
  sanitizeRt1Segs,
  type PdfRtSeg,
} from "@/lib/pdf/pipeline-report";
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
import { PAGE, HEADER, TABLE, ptToTwip, DOCX } from "@/lib/hardness-layout";
import {
  type Block,
  type ParBlock,
  type ImageBlock,
  type CellSpec,
  type RowSpec,
  type TableBlock,
  type RunSpec,
  type DocImage,
  type Align,
  validateAndCorrectBlocks,
  materialise,
  textWidthPt,
  wrapLinesPt,
  imageFormat,
  safeParse,
  par,
  pageBreak,
  spacer,
  textParCell,
  FONT_FAMILY,
} from "@/lib/word/docx-kit";

// ═══ Type scale (the shared Word report hierarchy) ═══
// body / table text 12.5 pt, subheadings 14.5 pt, main section titles 16 pt —
// Calibri (metric twin of the PDF's Carlito) everywhere via docx-kit.
const BODY_PT = 12.5;
const SUB_PT = 14.5;
const MAIN_PT = 16;
const BODY_HALF = Math.round(BODY_PT * 2); // 25
const SUB_HALF = Math.round(SUB_PT * 2);   // 29
const MAIN_HALF = Math.round(MAIN_PT * 2); // 32

// ═══ Page geometry — the RLA PDF's exact numbers ═══
// PAGE_W/PAGE_H/MARGIN come from the shared layout (A4 portrait, 28 pt);
// CONTENT_BOTTOM is the RLA PDF's own printable bottom (PAGE_H − 62, so
// everything ends above the page number).
const CONTENT_BOTTOM_PT = PAGE.h - 62;
const CONTENT_H_PT = CONTENT_BOTTOM_PT - PAGE.margin;
const USABLE_W = PAGE.w - 2 * PAGE.margin;
const CONTENT_W = DOCX.contentWTwip;

const FILL_HEADER = "EEF2F7";   // the RLA PDF's calc-table header fill
const BORDER_GREY = "999999";   // the RLA PDF's table/frame border colour
const NOTE_GREY = "555555";     // the small print notes
const FOOTER_GREY = "666666";   // the "Page N" footer colour
const CELL_LINE_H = 15;         // one wrapped line at 12.5 pt
const RICH_LINE_H = 16;         // rich-text line height (12.5 × 1.28)

// ── Image budgets (pt) ──
const MAIN_IMG_MAX_W = USABLE_W - 24;  // the PDF's framed main image (6 pt pad)
const MAIN_IMG_MAX_H = 495;            // cover band + image + sign-off ≤ page

// ── Calculation table geometry — the RLA PDF's exact column widths ──
const CALC_TABLE_COLS = [95, 160, 148, 64, 72];

type RlaTocEntry = { num: string; title: string; indent: boolean; page: number };

// ═══ Image loading — the same pipeline the PDF uses ═══
async function loadDocImage(filePath: string): Promise<DocImage | null> {
  try {
    const buf = await loadEmbeddableImage(filePath);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  } catch {
    return null;
  }
}

// ═══ Table builders ═══

// A calc-style grid table: light-blue header row, grey single-line borders,
// wrapped cells with computed exact row heights (never overflows), left
// aligned text — the drawRlaTable look in Word units.
function gridTable(
  headers: string[],
  widthsPt: number[],
  rowsData: string[][],
  opts: { minRowH?: number } = {},
): TableBlock {
  const widths = widthsPt.map(ptToTwip);
  widths[widths.length - 1] += CONTENT_W - widths.reduce((a, b) => a + b, 0);
  const wrapW = (c: number) => Math.max(24, widthsPt[c] - 2 * TABLE.cellPad);
  const headLines = headers.map((h, c) => wrapLinesPt(h, wrapW(c), BODY_PT, true).length);
  const headH = Math.max(TABLE.minRowH, Math.max(...headLines) * CELL_LINE_H + 2 * TABLE.cellPad);
  const rows: RowSpec[] = [{
    header: true,
    exactHeightTwip: ptToTwip(headH),
    cells: headers.map((h, c) => textParCell(h, {
      wTwip: widths[c], fill: FILL_HEADER, bold: true, borderHex: BORDER_GREY, sizeHalfPt: BODY_HALF,
    }, ptToTwip(CELL_LINE_H))),
  }];
  for (const r of rowsData) {
    const lines = Math.max(1, ...r.map((cell, c) => wrapLinesPt(cell, wrapW(c), BODY_PT).length));
    const h = Math.max(opts.minRowH ?? TABLE.minRowH, lines * CELL_LINE_H + 2 * TABLE.cellPad);
    rows.push({
      exactHeightTwip: ptToTwip(h),
      cells: r.map((cell, c) => textParCell(cell, {
        wTwip: widths[c], borderHex: BORDER_GREY, sizeHalfPt: BODY_HALF,
      }, ptToTwip(CELL_LINE_H))),
    });
  }
  return { kind: "table", colWidths: widths, rows, borders: "grid" };
}

// A full-width bordered image area (one cell, grey border, image centered
// with its aspect ratio preserved) — the PDF's #999 drawing/photo frame.
function imageFrame(img: DocImage, maxWPt: number, maxHPt: number): TableBlock {
  return {
    kind: "table",
    colWidths: [CONTENT_W],
    borders: "none",
    rows: [{
      cells: [{
        wTwip: CONTENT_W,
        borderHex: BORDER_GREY,
        children: [{ kind: "image", img, maxWPt, maxHPt, align: "center" } as ImageBlock],
      }],
    }],
  };
}

// The cover's placeholder band when the main image is missing / unreadable —
// a quiet framed area with the same text the PDF prints.
function placeholderFrame(text: string, heightPt: number): TableBlock {
  return {
    kind: "table",
    colWidths: [CONTENT_W],
    borders: "none",
    rows: [{
      exactHeightTwip: ptToTwip(heightPt),
      cells: [{
        wTwip: CONTENT_W,
        borderHex: "BBBBBB",
        children: [par([{ text, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }], { align: "center" })],
      }],
    }],
  };
}

// ═══ Calculation helpers — copied verbatim from the RLA PDF generator ═══

function calcStepTableRows(steps: RlaCalcStep[]): string[][] {
  return steps.map((st) => [
    st.label,
    st.formula,
    st.substitution,
    `${fmt(st.value)} ${st.unit}`.trim(),
    st.reference,
  ]);
}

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

// ═══ ToC page-number measurement — render the pass-one docx with soffice and
// locate each heading's page via pdftotext landmarks. Falls back to blank
// numbers when the renderer is unavailable. ═══
function measureTocPages(docx: Buffer, landmarks: string[]): Map<string, number> {
  const out = new Map<string, number>();
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), "rla-word-toc-"));
    const docxPath = join(dir, "measure.docx");
    const pdfPath = join(dir, "measure.pdf");
    writeFileSync(docxPath, docx);
    const r = spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, docxPath], { timeout: 90_000 });
    if (r.status !== 0 || !existsSync(pdfPath)) return out;
    const text = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (text.status !== 0) return out;
    const pages = (text.stdout as string).split("\f");
    // scan only the pages AFTER the ToC — every heading also appears as a
    // ToC row, which would otherwise match its own entry.
    const tocIdx = pages.findIndex((p) => p.includes("TABLE OF CONTENTS"));
    let bodyStart = tocIdx >= 0 ? tocIdx + 1 : 0;
    // skip ToC continuation pages (pages dense with dotted-leader rows) so a
    // spilled ToC never reports its own rows as section pages
    while (bodyStart < pages.length && ((pages[bodyStart].match(/\.\s*\.\s*\./g) ?? []).length >= 3)) {
      bodyStart += 1;
    }
    for (const lm of landmarks) {
      for (let i = bodyStart; i < pages.length; i++) {
        if (pages[i].includes(lm)) { out.set(lm, i + 1); break; }
      }
    }
  } catch {
    // no renderer available — the ToC prints without page numbers
  } finally {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
  return out;
}

// ═══ Entry point ═══
export async function generateRlaReportWord(
  reportId: string,
  tocData?: Array<{ num: string; title: string; indent: boolean; page: number }>,
): Promise<Buffer> {
  // ── Data loading — the SAME DB model + form-state normalizer the PDF
  //    generator uses (copied from renderRlaReportPdf). ──
  const report = await db.rlaAssessment.findUnique({
    where: { id: reportId },
    include: { client: { select: { id: true, name: true, logoPath: true } } },
  });
  if (!report) throw new Error(`RLA report not found: ${reportId}`);
  const state: RlaFormState =
    normalizeRlaFormState("RLA_FIRST_PAGE", safeParse(report.formState)) ??
    normalizeRlaFormState("RLA_FIRST_PAGE", {})!;

  // ── The shared RLA calculation (the editor shows exactly this) ──
  const calc: RlaCalcResult = computeRla(
    state.calc,
    report.inspectionDate instanceof Date
      ? report.inspectionDate.toISOString().slice(0, 10)
      : String(report.inspectionDate ?? "").slice(0, 10),
  );

  // ── Client logo resolution — same priority as the PDF: uploaded logoPath
  //    first, then the normalized-name map, else the placeholder box. ──
  const serviceLogoPath = findServiceLogo();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mappedFile = resolveClientLogo(report.client.name);
    clientLogoPath = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const serviceLogo = serviceLogoPath ? await loadDocImage(serviceLogoPath) : null;
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;
  const signImgs = await Promise.all(
    [state.inspectedBy, state.reviewedBy, state.approvedBy].map(
      async (s) => (s.signaturePath ? loadDocImage(s.signaturePath) : null),
    ),
  );
  const mainImage = state.mainImagePath && existsSync(state.mainImagePath)
    ? await loadDocImage(state.mainImagePath)
    : null;

  // ── Print conditions — a section prints only when enabled AND non-empty
  //    (empty rich sections stay hidden; heading-only sections always print) ──
  const richSegs = (value: string): PdfRtSeg[] | null => {
    const raw = parseRt1(value);
    const segs = raw ? sanitizeRt1Segs(raw) : null;
    return segs && segs.length > 0 ? segs : null;
  };
  const resultSegs = richSegs(state.result.value);
  const obsSegs = richSegs(state.observationSummary.value);
  const resultPrints = state.result.enabled && !!resultSegs;
  const obsPrints = state.observationSummary.enabled && !!obsSegs;
  const summaryPrints = state.remanentLifeSummary.enabled;
  const calcAny =
    state.remanentLifeCalculation.enabled ||
    RLA_CALC_KEYS.some((k) => state.remanentLifeCalculation.subs[k].enabled);
  const hasPhotos = state.photos.some((p) => p.enabled && !!p.path && existsSync(p.path));
  const hasDrawings = state.drawings.some((d) => d.enabled && !!d.imagePath && existsSync(d.imagePath));
  const hasBody = resultPrints || obsPrints || summaryPrints || calcAny || hasPhotos || hasDrawings;

  // ═══ COVER BLOCKS (page 1) ═══
  const cover: Block[] = [];
  {
    // Logo band — service logo | company + report title + equipment | client
    // logo, NO borders (the PDF cover draws the same arrangement).
    const logoWPt = HEADER.logoBoxW * 0.92;
    const logoHPt = HEADER.logoBoxH * 0.88;
    const midW = CONTENT_W - 2 * ptToTwip(HEADER.logoBoxW);
    const centerChildren: ParBlock[] = [
      par(
        [{ text: REPORT_COMPANY_NAME, bold: true, sizeHalfPt: Math.round(REPORT_COMPANY_FONT_PT * 2), color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() }],
        { align: "center", lineTwip: ptToTwip(REPORT_COMPANY_FONT_PT + 2) },
      ),
      par(
        [{ text: RLA_REPORT_TITLE, bold: true, sizeHalfPt: Math.round(REPORT_TITLE_FONT_PT * 2) }],
        { align: "center", lineTwip: ptToTwip(REPORT_TITLE_FONT_PT + 2), afterTwip: ptToTwip(4) },
      ),
    ];
    const equipment = state.equipmentName.trim();
    if (equipment) {
      centerChildren.push(par(
        [{ text: equipment.slice(0, 120), sizeHalfPt: BODY_HALF, color: "444444" }],
        { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
      ));
    }
    const logoCell = (img: DocImage | null): CellSpec => ({
      wTwip: ptToTwip(HEADER.logoBoxW),
      ...(img ? {} : { borderHex: "DDDDDD" }),
      children: img
        ? [{ kind: "image", img, maxWPt: logoWPt, maxHPt: logoHPt, align: "center" } as ImageBlock]
        : [spacer(56)],
    });
    cover.push({
      kind: "table",
      colWidths: [ptToTwip(HEADER.logoBoxW), midW, ptToTwip(HEADER.logoBoxW)],
      borders: "none",
      rows: [{
        cantSplit: true,
        cells: [
          logoCell(serviceLogo),
          { wTwip: midW, children: centerChildren },
          logoCell(clientLogo),
        ],
      }],
    } as TableBlock);
    cover.push(spacer(10));
    // Main image — framed and centered, aspect ratio preserved (never
    // stretched or cropped), the same quiet placeholder when absent.
    if (mainImage) {
      cover.push(imageFrame(mainImage, MAIN_IMG_MAX_W, MAIN_IMG_MAX_H));
    } else {
      cover.push(placeholderFrame(
        state.mainImagePath
          ? "[The main image could not be embedded]"
          : "Main image will appear here — upload one from the RLA editor.",
        470,
      ));
    }
    cover.push(spacer(10));
    cover.push(par(
      [{ text: "Sign-Off", bold: true, sizeHalfPt: BODY_HALF }],
      { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4), keepNext: true },
    ));
    // The three sign-off boxes (Inspected By / Reviewed By / Approved By) —
    // bordered cells with the signature image (or a signing zone), name,
    // designation and date, exactly the PDF's drawSignBox fields.
    const gapTw = ptToTwip(4);
    const boxTw = Math.floor((CONTENT_W - 2 * gapTw) / 3);
    const boxWPt = Math.floor(boxTw / 20);
    const signs: Array<{ label: string; sign: RlaSignatory; img: DocImage | null }> = [
      { label: "Inspected By", sign: state.inspectedBy, img: signImgs[0] },
      { label: "Reviewed By", sign: state.reviewedBy, img: signImgs[1] },
      { label: "Approved By", sign: state.approvedBy, img: signImgs[2] },
    ];
    const signCells: CellSpec[] = [];
    signs.forEach((s, i) => {
      const kids: (ParBlock | ImageBlock)[] = [
        par([{ text: s.label, bold: true, sizeHalfPt: BODY_HALF }], { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(2) }),
      ];
      if (s.img) {
        kids.push({ kind: "image", img: s.img, maxWPt: boxWPt - 16, maxHPt: 26, align: "center", afterTwip: ptToTwip(2) } as ImageBlock);
      } else {
        kids.push(spacer(24)); // the signing zone — the PDF's grey signing line
      }
      kids.push(par([{ text: s.sign.name || "—", bold: true, sizeHalfPt: BODY_HALF }], { lineTwip: ptToTwip(CELL_LINE_H) }));
      kids.push(par([{ text: s.sign.designation || "—", sizeHalfPt: BODY_HALF, color: "2B2B2B" }], { lineTwip: ptToTwip(CELL_LINE_H) }));
      kids.push(par([{ text: `Date: ${s.sign.date || "—"}`, sizeHalfPt: BODY_HALF, color: "2B2B2B" }], { lineTwip: ptToTwip(CELL_LINE_H) }));
      signCells.push({ wTwip: boxTw, borderHex: BORDER_GREY, children: kids });
      if (i < signs.length - 1) {
        signCells.push({ wTwip: gapTw, children: [par([{ text: "" }])] });
      }
    });
    cover.push({
      kind: "table",
      colWidths: [boxTw, gapTw, boxTw, gapTw, boxTw],
      borders: "none",
      rows: [{ cantSplit: true, cells: signCells }],
    } as TableBlock);
  }

  // ═══ BODY BLOCKS (pages 3+) — built first so the ToC rows are known ═══
  const bodyBlocks: Block[] = [];
  const collected: Array<{ title: string; landmark: string }> = [];
  const pushToc = (title: string, landmark: string): void => {
    collected.push({ title, landmark });
  };

  const mainHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: MAIN_HALF }],
      {
        lineTwip: ptToTwip(MAIN_PT), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(6), keepNext: true,
      },
    ));
  };
  const subHeading = (text: string, gapBefore = 0): void => {
    bodyBlocks.push(par(
      [{ text, bold: true, sizeHalfPt: SUB_HALF }],
      {
        lineTwip: ptToTwip(SUB_PT), beforeTwip: ptToTwip(gapBefore),
        afterTwip: ptToTwip(4), keepNext: true,
      },
    ));
  };

  // ── Rich-text section — the shared RT1 engine's Word rendering (the same
  //    run model the Hardness/ECT Word generators use): bold / italic /
  //    underline / colour / highlight / list markers / justification ──
  const pushRich = (segs: PdfRtSeg[]): void => {
    let listCounter = 0;
    let currentAlign: string | undefined;
    let paraRuns: RunSpec[] = [];
    const flush = () => {
      if (paraRuns.length === 0) return;
      const align: Align = currentAlign === "center" ? "center"
        : currentAlign === "right" ? "right"
        : currentAlign === "left" ? "left"
        : "both"; // the PDF renders narrative sections justified
      bodyBlocks.push(par(paraRuns, { align, lineTwip: ptToTwip(RICH_LINE_H), afterTwip: ptToTwip(6) }));
      paraRuns = [];
    };
    for (const seg of segs) {
      if (seg.lb === "ol") { flush(); listCounter += 1; paraRuns = [{ text: `${listCounter}. ` }]; currentAlign = undefined; }
      if (seg.lb === "ul") { flush(); paraRuns = [{ text: "• " }]; currentAlign = undefined; }
      if (seg.j !== undefined) currentAlign = seg.j === true ? "both" : seg.j === false ? "left" : seg.j;
      const size = seg.s && seg.s > 0 ? Math.max(14, Math.round(BODY_HALF * seg.s)) : BODY_HALF;
      const chunks = (seg.t ?? "").split("\n");
      chunks.forEach((chunk, ci) => {
        paraRuns.push({
          text: chunk,
          bold: seg.b, italics: seg.i, underline: seg.u,
          color: seg.c ? seg.c.replace("#", "").toUpperCase() : undefined,
          highlight: seg.h, sizeHalfPt: size,
        });
        if (ci < chunks.length - 1) flush();
      });
    }
    flush();
  };

  // ── PAGE 3: Result → Observation and Summary → Remanent Life Summary ──
  if (resultPrints) {
    mainHeading(RLA_SECTION_TITLES.result, 4);
    pushToc(RLA_SECTION_TITLES.result, RLA_SECTION_TITLES.result);
    pushRich(resultSegs!);
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  if (obsPrints) {
    mainHeading(RLA_SECTION_TITLES.observationSummary, 8);
    pushToc(RLA_SECTION_TITLES.observationSummary, RLA_SECTION_TITLES.observationSummary);
    pushRich(obsSegs!);
    bodyBlocks.push(spacer(TABLE.blockGap));
  }
  if (summaryPrints) {
    mainHeading(RLA_SECTION_TITLES.remanentLifeSummary, 8);
    pushToc(RLA_SECTION_TITLES.remanentLifeSummary, RLA_SECTION_TITLES.remanentLifeSummary);
    // Component-wise summary table (only rows that actually computed) — the
    // PDF's exact columns and value formatting.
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
      bodyBlocks.push(spacer(6));
      bodyBlocks.push(gridTable(
        ["Component", "Nominal t (mm)", "Actual t (mm)", "Required t (mm)", "CR (mm/yr)", "RL (yr)", "\u00bd RL (yr)"],
        [128, 72, 72, 80, 82, 55, 50],
        sumRows,
      ));
      if (calc.summary) {
        bodyBlocks.push(spacer(8));
        bodyBlocks.push(par(
          [{ text: "Next Inspection Recommendation", bold: true, sizeHalfPt: BODY_HALF }],
          { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4), keepNext: true },
        ));
        const recLines = [
          `Governing component: ${calc.summary.governing} (\u00bd remaining life ${fmt(calc.summary.governingHalfLife, 1)} years).`,
          `Next internal / on-stream inspection (API 510, 6.5.1 \u2014 the lesser of \u00bd RL or 10 years): ${calc.summaryExtra?.nextInternalDue ?? "\u2014"} (${fmt(calc.summary.internalIntervalYears, 1)} years).`,
          `Next external visual inspection (API 510, 6.4.1 \u2014 the lesser of 5 years and the internal interval): ${calc.summaryExtra?.nextExternalDue ?? "\u2014"} (${fmt(calc.summary.externalIntervalYears, 1)} years).`,
        ];
        for (const ln of recLines) {
          bodyBlocks.push(par([{ text: ln, sizeHalfPt: BODY_HALF }], { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(3) }));
        }
        const apiNote =
          "The period between internal / on-stream inspections and thickness measurement inspections shall not exceed one-half the remaining life of the vessel or 10 years, whichever is less (API 510, 11th edition, 6.5.1.1 and 6.5.1.2). Each aboveground vessel shall be given a visual external inspection at an interval that does not exceed the lesser of five years or the required internal / on-stream inspection (API 510, 11th edition, 6.4.1).";
        bodyBlocks.push(par(
          [{ text: apiNote, sizeHalfPt: BODY_HALF, color: NOTE_GREY }],
          { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
        ));
      }
    }
  }

  // ── PAGE 4: Remanent Life Calculation — ALWAYS on its own fresh page ──
  const readingsTable = (title: string, r: RlaComponentResult): void => {
    const intervals = title === "Shell"
      ? state.calc.readingsShell
      : title === "Dish end"
        ? state.calc.readingsDish
        : null;
    bodyBlocks.push(gridTable(
      ["Component", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Intervals LT / ST (yr)"],
      [107.8, 107.8, 107.8, 107.8, 107.8],
      [[
        title,
        r.tInitial !== null ? fmt(r.tInitial, 2) : "\u2014",
        r.tPrevious !== null ? fmt(r.tPrevious, 2) : "\u2014",
        fmt(r.tActual, 2),
        intervals ? `${intervals.intervalLt || "\u2014"} / ${intervals.intervalSt || "\u2014"}` : "\u2014",
      ]],
    ));
  };

  if (calcAny) {
    bodyBlocks.push(pageBreak()); // separate page, exactly as the client specified
    if (state.remanentLifeCalculation.enabled) {
      mainHeading(RLA_SECTION_TITLES.remanentLifeCalculation);
      pushToc(RLA_SECTION_TITLES.remanentLifeCalculation, RLA_SECTION_TITLES.remanentLifeCalculation);
      // Design data and head geometry (the inspector-verifiable inputs).
      subHeading("Design Data and Head Geometry", 4);
      bodyBlocks.push(gridTable(["Parameter", "Value", "Unit", "Reference"], [150, 180, 90, 119], [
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
      ]));
      bodyBlocks.push(spacer(6));
    }
    for (const key of RLA_CALC_KEYS) {
      if (!state.remanentLifeCalculation.subs[key].enabled) continue;
      subHeading(RLA_CALC_LABELS[key], 6);
      switch (key) {
        case "shellLife": {
          if (calc.shell) {
            readingsTable("Shell", calc.shell);
            bodyBlocks.push(spacer(4));
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(rateStepsOf(calc.shell)),
            ));
          }
          break;
        }
        case "dishEndLife": {
          if (calc.dish) {
            readingsTable("Dish end", calc.dish);
            bodyBlocks.push(spacer(4));
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(rateStepsOf(calc.dish)),
            ));
          }
          break;
        }
        case "nozzleLife": {
          for (const nz of calc.nozzles) {
            subHeading(nz.label, 4);
            if (nz.tActual !== null) {
              bodyBlocks.push(gridTable(
                ["Nozzle", "t initial (mm)", "t previous (mm)", "t actual (mm)", "Pipe OD (mm)"],
                [107.8, 107.8, 107.8, 107.8, 107.8],
                [[nz.label, nz.tInitial !== null ? fmt(nz.tInitial, 2) : "\u2014", nz.tPrevious !== null ? fmt(nz.tPrevious, 2) : "\u2014", fmt(nz.tActual, 2), nz.odMm !== null ? fmt(nz.odMm, 2) : "\u2014"]],
              ));
              bodyBlocks.push(spacer(4));
              bodyBlocks.push(gridTable(
                ["Step", "Formula", "Substitution", "Result", "Reference"],
                CALC_TABLE_COLS,
                calcStepTableRows(rateStepsOf(nz)),
              ));
            }
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "allowableStress": {
          bodyBlocks.push(gridTable(
            ["Component", "MOC", "Max. allowable stress S", "Joint efficiency E"],
            [110, 175, 130, 124],
            [
              ["Shell", state.calc.shellMoc || "\u2014", `${fmt(Number(state.calc.allowableStress) || null, 2)} ${state.calc.stressUnit === "MPa" ? "MPa" : state.calc.stressUnit === "KGF_CM2" ? "kg/cm\u00b2" : "psi"}`, fmt(Number(state.calc.jointEfficiency) || null, 2)],
              ["Dish end", state.calc.headMoc || "\u2014", "\u2014", "\u2014"],
              ["Nozzles", state.calc.nozzleMoc || "\u2014", "\u2014", "\u2014"],
            ],
          ));
          bodyBlocks.push(spacer(4));
          break;
        }
        case "shellMinThickness": {
          if (calc.shell) {
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(calc.shell.steps),
            ));
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "dishEndMinThickness": {
          if (calc.dish) {
            bodyBlocks.push(gridTable(
              ["Step", "Formula", "Substitution", "Result", "Reference"],
              CALC_TABLE_COLS,
              calcStepTableRows(calc.dish.steps),
            ));
            bodyBlocks.push(spacer(4));
          }
          break;
        }
        case "nozzleMinThickness": {
          for (const nz of calc.nozzles) {
            subHeading(nz.label, 4);
            if (nz.steps.length > 0) {
              bodyBlocks.push(gridTable(
                ["Step", "Formula", "Substitution", "Result", "Reference"],
                CALC_TABLE_COLS,
                calcStepTableRows(nz.steps),
              ));
              bodyBlocks.push(spacer(4));
            }
          }
          break;
        }
      }
    }
    // Applicable code references (RLA Calculation Software.pdf §7).
    if (state.remanentLifeCalculation.enabled) {
      subHeading("Applicable Code References", 8);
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
      bodyBlocks.push(gridTable(["Assessment", "Code reference"], [269, 270], refs));
      bodyBlocks.push(spacer(4));
      const note = "The formulas above are for internal pressure and are subject to the respective code applicability limits. Verify the clause references and formula applicability limits against the controlled copy of the applicable ASME code edition before issuing the final client report.";
      bodyBlocks.push(par(
        [{ text: note, sizeHalfPt: BODY_HALF, color: NOTE_GREY }],
        { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
      ));
    }
  }

  // ── Inspection photographs — one per page, heading ABOVE, caption BELOW
  //    (after the calculation, before the drawings — the PDF's order) ──
  for (const [pi, photo] of state.photos.entries()) {
    if (!photo.enabled || !photo.path || !existsSync(photo.path)) continue;
    const img = await loadDocImage(photo.path);
    if (!img) continue; // the PDF skips a failed photo entirely (no ToC entry)
    const cap = photo.caption.trim();
    pushToc(cap || `Photograph ${pi + 1}`, `Photograph ${pi + 1}`);
    bodyBlocks.push(pageBreak());
    const headH = CELL_LINE_H + 6;
    const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
    bodyBlocks.push(par(
      [{ text: `Photograph ${pi + 1}`, bold: true, sizeHalfPt: BODY_HALF }],
      { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
    ));
    bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
    if (cap) {
      bodyBlocks.push(par(
        [{ text: cap, sizeHalfPt: BODY_HALF }],
        { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
      ));
    }
  }

  // ── Drawings — ONE per page, in list order: editable heading ABOVE the
  //    framed drawing, editable caption BELOW it ──
  for (const drawing of state.drawings) {
    if (!drawing.enabled || !drawing.imagePath || !existsSync(drawing.imagePath)) continue;
    const headText = drawing.heading.trim() || "Drawing";
    pushToc(headText, headText); // the PDF lists the drawing even when the file fails
    bodyBlocks.push(pageBreak());
    const headLines = wrapLinesPt(headText, USABLE_W - 6, BODY_PT, true).length;
    const headH = headLines * CELL_LINE_H + 6;
    bodyBlocks.push(par(
      [{ text: headText, bold: true, sizeHalfPt: BODY_HALF }],
      { lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(6), keepNext: true },
    ));
    const img = await loadDocImage(drawing.imagePath);
    if (img) {
      const cap = drawing.caption.trim();
      const capH = cap ? wrapLinesPt(cap, USABLE_W - 12, BODY_PT).length * CELL_LINE_H + 8 : 0;
      bodyBlocks.push(imageFrame(img, USABLE_W - 24, Math.max(120, CONTENT_H_PT - headH - capH - 14) - 12));
      if (cap) {
        bodyBlocks.push(par(
          [{ text: cap, sizeHalfPt: BODY_HALF }],
          { align: "center", lineTwip: ptToTwip(CELL_LINE_H), afterTwip: ptToTwip(4) },
        ));
      }
    } else {
      bodyBlocks.push(par(
        [{ text: "[The drawing could not be read]", italics: true, sizeHalfPt: BODY_HALF, color: FOOTER_GREY }],
        { align: "center", lineTwip: ptToTwip(CELL_LINE_H) },
      ));
    }
  }
  // ═══ ToC rows — the SAME entry list the PDF's pushToc collects, numbered
  //     in print order; page numbers come from tocData (pass two) or stay
  //     blank in pass one for the measuring pass to fill in. ═══
  const tocEntries: RlaTocEntry[] =
    tocData && tocData.length > 0
      ? tocData
      : collected.map((c, i) => ({ num: String(i + 1), title: c.title, indent: false, page: 0 }));
  const tocRows: Block[] = [];
  {
    // Tighten the row rhythm only if a huge entry list would not fit on the
    // single reserved ToC page (the PDF's drawTocPage does the same).
    const availRowsH = CONTENT_H_PT - 30;
    const tight = tocEntries.length * (CELL_LINE_H + 6) > availRowsH;
    const rowLine = tight ? CELL_LINE_H - 1 : CELL_LINE_H;
    const rowAfter = tight ? 2 : 6;
    for (const e of tocEntries) {
      const pageStr = e.page > 0 ? String(e.page) : "";
      const pageW = textWidthPt(pageStr, BODY_PT, true);
      const label = `${e.num}. ${e.title}`;
      // Manual truncation keeps every entry on one line (the PDF's rule).
      const maxLabelW = USABLE_W - pageW - 30;
      let label2 = label;
      const labelW = textWidthPt(label2, BODY_PT, true);
      if (labelW > maxLabelW) {
        const keep = Math.floor((maxLabelW / Math.max(1, labelW)) * label2.length);
        label2 = label2.slice(0, Math.max(1, keep - 1)) + "\u2026";
      }
      tocRows.push({
        kind: "par",
        runs: [
          { text: label2, bold: true, sizeHalfPt: BODY_HALF },
          { text: "\t", sizeHalfPt: BODY_HALF },
          { text: pageStr, bold: true, sizeHalfPt: BODY_HALF },
        ],
        lineTwip: ptToTwip(rowLine),
        afterTwip: ptToTwip(rowAfter),
        indentLeftTwip: e.indent ? ptToTwip(16) : undefined,
        tabStop: { positionTwip: CONTENT_W - ptToTwip(6), leader: "dot" },
      } as ParBlock);
    }
  }

  // ═══ ASSEMBLY — cover → ToC → body, then validate & correct, then pack ═══
  const body: Block[] = [
    ...cover,
    pageBreak(),
    par(
      [{ text: "TABLE OF CONTENTS", bold: true, sizeHalfPt: MAIN_HALF }],
      { lineTwip: ptToTwip(MAIN_PT), afterTwip: ptToTwip(10), keepNext: true },
    ),
    ...tocRows,
  ];
  if (hasBody) body.push(pageBreak());
  body.push(...bodyBlocks);

  const validation = validateAndCorrectBlocks(body);
  if (validation.corrections.length > 0) {
    console.warn("[rla-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT_FAMILY, size: BODY_HALF } } } },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(PAGE.margin),       // body starts at the PDF's 28 pt margin
            right: DOCX.marginTwip,
            bottom: ptToTwip(62),             // content stops at the RLA PDF's CONTENT_BOTTOM
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),
            footer: ptToTwip(11),             // "Page N" at the PDF's footer position
          },
        },
      },
      footers: { default: pageFooter() },
      children: materialise(body),
    }],
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));

  // Pass two — measure where each heading landed and REGENERATE with real
  // ToC page numbers (only when the caller did not supply them).
  if (!tocData || tocData.length === 0) {
    const measured = measureTocPages(packed, collected.map((c) => c.landmark));
    if (measured.size > 0) {
      // every printed ToC row gets a page: direct landmark hit, or inherit
      // the next measured entry's page.
      const numbered: RlaTocEntry[] = collected.map((c, i) => ({
        num: String(i + 1),
        title: c.title,
        indent: false,
        page: measured.get(c.landmark) ?? 0,
      }));
      for (let i = numbered.length - 1; i >= 0; i--) {
        if (numbered[i].page === 0) numbered[i].page = numbered[i + 1]?.page ?? 0;
      }
      return generateRlaReportWord(reportId, numbered);
    }
  }
  return packed;
}

// ── The "Page N" footer — the same furniture as the PDF's drawFooter ──
function pageFooter(): Footer {
  return new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
      children: [
        new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: FOOTER_GREY }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: FOOTER_GREY }),
      ],
    })],
  });
}
