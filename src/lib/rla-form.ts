// ─── RLA report shared form model ───
// Fifth main category: Remaining Life Assessment (RLA). This module is
// pure so both the browser bundle and the PDF renderer can use it — the
// same pattern as lib/metro-form.ts.
//
// SCOPE: the RLA FIRST PAGE (header with the two logos + centered report
// title, one large framed main image, three-column sign-off — deliberately
// NO report information table, a confirmed client requirement) plus the
// PAGE-2 sections: the two editable rich-text sections (Result, Observation
// and Summary), the Remanent Life Summary heading and the Remanent Life
// Calculation heading with its seven subheadings (headings only — no
// tables, values or placeholder content until the client approves them).
//
// EVERY optional section carries an `enabled` flag: the editor's remove
// (−) control only clears the flag (entered data is preserved) and a
// restore control brings the section back. Excluded sections never reach
// the PDF. Future RLA sections follow the same shape.

export type RlaReportType = "RLA_FIRST_PAGE";

export const RLA_TYPES: RlaReportType[] = ["RLA_FIRST_PAGE"];

export const RLA_TYPE_LABELS: Record<RlaReportType, string> = {
  RLA_FIRST_PAGE: "RLA First Page",
};

// Report title drawn under the company name on the first page.
export const RLA_REPORT_TITLE = "Remaining Life Assessment Report";

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";
import {
  emptyRlaReadings,
  RLA_HEAD_TYPES,
  type RlaCalcInput,
  type RlaHeadType,
  type RlaNozzleInput,
  type RlaPressureUnit,
  type RlaThicknessReadings,
  type RlaVesselOrientation,
} from "./rla-calculations";

// ─── Sign-off ───
// Every signatory carries editable name / designation / date and an
// optional uploaded signature image (stored on disk; only the path is
// persisted here).
export interface RlaSignatory {
  name: string;
  designation: string;
  /** ISO date (yyyy-mm-dd) or "" when not set. */
  date: string;
  /** Absolute server path of the uploaded signature image, or null. */
  signaturePath: string | null;
}

// ─── Page-2 sections ───

/** Editable rich-text section (value uses the shared "RT1:" run model —
    bold / italic / underline / text colour / highlight / justification —
    rendered in the PDF by the same engine as the other reports). */
export interface RlaRichSection {
  /** false → the section is excluded from the report AND the exported PDF;
      the entered value is kept so it can be restored later. */
  enabled: boolean;
  value: string;
}

/** Heading-only section, ready for future development. */
export interface RlaHeadingSection {
  enabled: boolean;
}

/** Keys of the seven Remanent Life Calculation subheadings, in report order. */
export const RLA_CALC_KEYS = [
  "shellLife",
  "dishEndLife",
  "nozzleLife",
  "allowableStress",
  "shellMinThickness",
  "dishEndMinThickness",
  "nozzleMinThickness",
] as const;
export type RlaCalcKey = (typeof RLA_CALC_KEYS)[number];

/** Exact wording, in the exact order the client specified. */
export const RLA_CALC_LABELS: Record<RlaCalcKey, string> = {
  shellLife: "Shell Remanent Life Calculation",
  dishEndLife: "Dish End Remanent Life Calculation",
  nozzleLife: "Nozzle Remanent Life Calculation",
  allowableStress: "Allowable Stress Values",
  shellMinThickness: "Shell Minimum Required Thickness Calculation",
  dishEndMinThickness: "Dish End Minimum Required Thickness Calculation",
  nozzleMinThickness: "Nozzle Minimum Required Thickness Calculation",
};

export const RLA_SECTION_TITLES = {
  result: "Result",
  observationSummary: "Observation and Summary",
  remanentLifeSummary: "Remanent Life Summary",
  remanentLifeCalculation: "Remanent Life Calculation",
} as const;

// ─── Drawing attachments (wizard pages 5 onwards) ───
// One drawing = one editor page = one PDF page. The heading sits ABOVE the
// drawing and the caption BELOW it. Headings are auto-assigned "Drawing 1,
// Drawing 2, …" in sequence and stay editable; removing a drawing renumbers
// the auto-named ones that follow (custom headings are never touched).
export interface RlaDrawing {
  /** Stable id for React keys across renumbering/removal. */
  id: string;
  /** Page heading — auto "Drawing N" pattern or a custom title. */
  heading: string;
  /** Editable caption printed directly below the drawing. */
  caption: string;
  /** Absolute server path of the uploaded drawing image, or null while the
      page is still empty (the upload zone shows). */
  imagePath: string | null;
  /** false → excluded from the report, the TOC and the PDF; data kept. */
  enabled: boolean;
}

/** Drawings that still match the auto pattern exactly are renumbered to
    their position among the ENABLED drawings; custom headings survive. */
const AUTO_HEADING_RE = /^Drawing \d+$/;

export function renumberRlaDrawings(drawings: RlaDrawing[]): RlaDrawing[] {
  let seq = 0;
  return drawings.map((d) => {
    if (!d.enabled) return d;
    seq += 1;
    if (AUTO_HEADING_RE.test(d.heading.trim())) return { ...d, heading: `Drawing ${seq}` };
    return d;
  });
}

const MAX_DRAWINGS = 50;

function normalizeDrawing(raw: unknown, index: number): RlaDrawing {
  const d = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const p = str(d.imagePath, 512);
  return {
    id: str(d.id, 64) || `d${index}`,
    heading: str(d.heading, 200),
    caption: str(d.caption, 1000),
    imagePath: p && p.includes("/") ? p : null,
    enabled: d.enabled !== false,
  };
}

/** Wizard page model (mirrors the PDF): 1 Cover, 2 Table of Contents,
    3 Result / Observation and Summary / Remanent Life Summary,
    4 Remanent Life Calculation, 5 Inspection Photographs,
    6+ one page per drawing. */
export const RLA_WIZARD_FIXED_PAGES = [
  { num: 1, label: "Cover Page" },
  { num: 2, label: "Table of Contents" },
  { num: 3, label: "Result & Summary" },
  { num: 4, label: "Remanent Life Calculation" },
  { num: 5, label: "Inspection Photographs" },
] as const;

export function defaultDrawing(id: string): RlaDrawing {
  return { id, heading: "Drawing 1", caption: "", imagePath: null, enabled: true };
}

// ─── RLA calculation input (design data / head geometry / components) ──

const HEAD_TYPE_VALUES = RLA_HEAD_TYPES.map((h) => h.value) as RlaHeadType[];
const PRESSURE_UNITS: RlaPressureUnit[] = ["MPa", "KGF_CM2", "PSI"];

export function defaultRlaCalcInput(): RlaCalcInput {
  return {
    vesselOrientation: "HORIZONTAL",
    headType: "ELL_2_1",
    designPressure: "",
    pressureUnit: "KGF_CM2",
    allowableStress: "",
    stressUnit: "PSI",
    jointEfficiency: "",
    corrosionAllowance: "",
    shellMoc: "",
    headMoc: "",
    nozzleMoc: "",
    shellDiameterMm: "",
    shellDesignThicknessMm: "",
    readingsShell: emptyRlaReadings(),
    dishDiameterMm: "",
    dishCrownRadiusMm: "",
    dishKnuckleRadiusMm: "",
    dishEllipsoidK: "",
    dishFlatC: "",
    dishApexAngleDeg: "",
    dishDesignThicknessMm: "",
    readingsDish: emptyRlaReadings(),
    nozzles: [],
  };
}

const MAX_NOZZLES = 30;

function normalizeReadings(raw: unknown): RlaThicknessReadings {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v.slice(0, 100) : "");
  return {
    tInitial: s(r.tInitial),
    tPrevious: s(r.tPrevious),
    tActual: s(r.tActual),
    intervalLt: s(r.intervalLt),
    intervalSt: s(r.intervalSt),
  };
}

function normalizeNozzle(raw: unknown, index: number): RlaNozzleInput {
  const n = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap = 200) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    id: s(n.id, 64) || `n${index}`,
    label: s(n.label, 120),
    odMm: s(n.odMm, 100),
    designThickness: s(n.designThickness, 100),
    tb3: s(n.tb3, 100),
    tb2: s(n.tb2, 100),
    readings: normalizeReadings(n.readings),
  };
}

export function normalizeRlaCalcInput(raw: unknown): RlaCalcInput {
  const def = defaultRlaCalcInput();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return def;
  const r = raw as Record<string, unknown>;
  const s = (v: unknown, cap = 100) => (typeof v === "string" ? v.slice(0, cap) : "");
  return {
    vesselOrientation: r.vesselOrientation === "VERTICAL" ? "VERTICAL" : "HORIZONTAL",
    headType: HEAD_TYPE_VALUES.includes(r.headType as RlaHeadType)
      ? (r.headType as RlaHeadType)
      : def.headType,
    designPressure: s(r.designPressure),
    pressureUnit: PRESSURE_UNITS.includes(r.pressureUnit as RlaPressureUnit)
      ? (r.pressureUnit as RlaPressureUnit)
      : def.pressureUnit,
    allowableStress: s(r.allowableStress),
    stressUnit: PRESSURE_UNITS.includes(r.stressUnit as RlaPressureUnit)
      ? (r.stressUnit as RlaPressureUnit)
      : def.stressUnit,
    jointEfficiency: s(r.jointEfficiency),
    corrosionAllowance: s(r.corrosionAllowance),
    shellMoc: s(r.shellMoc, 200),
    headMoc: s(r.headMoc, 200),
    nozzleMoc: s(r.nozzleMoc, 200),
    shellDiameterMm: s(r.shellDiameterMm),
    shellDesignThicknessMm: s(r.shellDesignThicknessMm),
    readingsShell: normalizeReadings(r.readingsShell),
    dishDiameterMm: s(r.dishDiameterMm),
    dishCrownRadiusMm: s(r.dishCrownRadiusMm),
    dishKnuckleRadiusMm: s(r.dishKnuckleRadiusMm),
    dishEllipsoidK: s(r.dishEllipsoidK),
    dishFlatC: s(r.dishFlatC),
    dishApexAngleDeg: s(r.dishApexAngleDeg),
    dishDesignThicknessMm: s(r.dishDesignThicknessMm),
    readingsDish: normalizeReadings(r.readingsDish),
    nozzles: Array.isArray(r.nozzles)
      ? (r.nozzles as unknown[]).slice(0, MAX_NOZZLES).map(normalizeNozzle)
      : [],
  };
}

// ─── Inspection photographs (page 5; one caption + order per photo) ──
export interface RlaPhoto {
  /** Stable id for React keys and upload replace/delete calls. */
  id: string;
  /** Absolute server path of the uploaded photograph file. */
  path: string;
  /** Editable caption printed below the photo. */
  caption: string;
  /** false → excluded from the report and the PDF; data kept. */
  enabled: boolean;
}

const MAX_PHOTOS = 30;

function normalizePhoto(raw: unknown, index: number): RlaPhoto {
  const p = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown, cap: number) => (typeof v === "string" ? v.slice(0, cap) : "");
  const path = s(p.path, 512);
  return {
    id: s(p.id, 64) || `p${index}`,
    path: path && path.includes("/") ? path : "",
    caption: s(p.caption, 1000),
    enabled: p.enabled !== false,
  };
}

export interface RlaFormState {
  /** Equipment name printed on the cover (e.g. "CSA Horizontal Storage Tank"). */
  equipmentName: string;
  /** Absolute server path of the uploaded main first-page image, or null. */
  mainImagePath: string | null;
  inspectedBy: RlaSignatory;
  reviewedBy: RlaSignatory;
  approvedBy: RlaSignatory;
  // ── Page-3 sections ──
  result: RlaRichSection;
  observationSummary: RlaRichSection;
  remanentLifeSummary: RlaHeadingSection;
  // ── Page-4 calculation (design data, head geometry, components) ──
  calc: RlaCalcInput;
  remanentLifeCalculation: {
    enabled: boolean;
    subs: Record<RlaCalcKey, RlaHeadingSection>;
  };
  // ── Page-5 inspection photographs (caption + order live in formState) ──
  photos: RlaPhoto[];
  // ── Pages 6+: one entry per drawing page ──
  drawings: RlaDrawing[];
}

export function emptyRlaSignatory(): RlaSignatory {
  return { name: "", designation: "", date: "", signaturePath: null };
}

/** Reviewed By is company-fixed (see reviewed-by.ts): empty stored values
 *  fall back to the standard reviewer; non-empty historical values pass
 *  through so approved reports keep their record. */
function normalizeReviewedSignatory(raw: unknown): RlaSignatory {
  const s = normalizeSignatory(raw);
  return {
    ...s,
    name: s.name || REVIEWED_BY_NAME,
    designation: s.designation || REVIEWED_BY_DESIGNATION,
  };
}

export function defaultRlaFormState(_type?: RlaReportType): RlaFormState {
  return {
    equipmentName: "",
    mainImagePath: null,
    inspectedBy: emptyRlaSignatory(),
    reviewedBy: { name: REVIEWED_BY_NAME, designation: REVIEWED_BY_DESIGNATION, date: "", signaturePath: null },
    approvedBy: emptyRlaSignatory(),
    result: { enabled: true, value: "" },
    observationSummary: { enabled: true, value: "" },
    remanentLifeSummary: { enabled: true },
    calc: defaultRlaCalcInput(),
    remanentLifeCalculation: {
      enabled: true,
      subs: Object.fromEntries(RLA_CALC_KEYS.map((k) => [k, { enabled: true }])) as Record<
        RlaCalcKey,
        RlaHeadingSection
      >,
    },
    photos: [],
    // Page 6 always exists in the wizard: one empty Drawing page waiting
    // for its upload.
    drawings: [defaultDrawing("d1")],
  };
}

function normalizeSignatory(raw: unknown): RlaSignatory {
  const s = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => String(v ?? "").trim();
  const sig = str(s.signaturePath);
  return {
    name: str(s.name),
    designation: str(s.designation),
    // Accept any date-ish string; the editor sends yyyy-mm-dd.
    date: str(s.date),
    signaturePath: sig && sig.length < 512 ? sig : null,
  };
}

// Rich values can grow large (long narrative text); 300 KB comfortably
// exceeds any real report while capping abuse.
const MAX_RICH_VALUE = 300_000;

function normalizeRichSection(raw: unknown, def: RlaRichSection): RlaRichSection {
  const s = (raw ?? {}) as Record<string, unknown>;
  const value = typeof s.value === "string" ? s.value.slice(0, MAX_RICH_VALUE) : "";
  return { enabled: s.enabled !== false, value };
}

function normalizeHeadingSection(raw: unknown, def: RlaHeadingSection): RlaHeadingSection {
  const s = (raw ?? {}) as Record<string, unknown>;
  return { enabled: s.enabled !== false };
}

/** Parse + sanitize an unknown formState payload. Returns null when it is
    not an object (the API then rejects the request). Older reports whose
    formState predates the page-2 sections are merged with the defaults —
    every section starts enabled with empty content. */
export function normalizeRlaFormState(
  _type: RlaReportType,
  raw: unknown,
): RlaFormState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const def = defaultRlaFormState();
  const calcRaw = (r.remanentLifeCalculation ?? {}) as Record<string, unknown>;
  const subsRaw = (calcRaw.subs ?? {}) as Record<string, unknown>;
  return {
    equipmentName:
      typeof r.equipmentName === "string" ? r.equipmentName.trim().slice(0, 200) : "",
    mainImagePath:
      typeof r.mainImagePath === "string" && r.mainImagePath.trim() && r.mainImagePath.length < 512
        ? r.mainImagePath.trim()
        : null,
    inspectedBy: normalizeSignatory(r.inspectedBy),
    reviewedBy: normalizeReviewedSignatory(r.reviewedBy),
    approvedBy: normalizeSignatory(r.approvedBy),
    result: normalizeRichSection(r.result, def.result),
    observationSummary: normalizeRichSection(r.observationSummary, def.observationSummary),
    remanentLifeSummary: normalizeHeadingSection(r.remanentLifeSummary, def.remanentLifeSummary),
    calc: normalizeRlaCalcInput(r.calc),
    remanentLifeCalculation: {
      enabled: calcRaw.enabled !== false,
      subs: Object.fromEntries(
        RLA_CALC_KEYS.map((k) => [k, normalizeHeadingSection(subsRaw[k], { enabled: true })]),
      ) as Record<RlaCalcKey, RlaHeadingSection>,
    },
    photos: Array.isArray(r.photos)
      ? (r.photos as unknown[]).slice(0, MAX_PHOTOS).map(normalizePhoto).filter((p) => p.path)
      : [],
    // Older reports saved before the drawings pages existed get one empty
    // drawing page so the wizard's page 5 is present. Reports WITH a
    // drawings array keep exactly what was saved (an explicit empty array
    // means the user removed every drawing page).
    drawings: Array.isArray(r.drawings)
      ? renumberRlaDrawings((r.drawings as unknown[]).slice(0, MAX_DRAWINGS).map(normalizeDrawing))
      : [defaultDrawing("d1")],
  };
}

/** Kind keys used by the upload endpoint ("drawing" pages and "photo"
    entries upload/replace image files; the entry metadata itself is
    persisted through formState). */
export const RLA_UPLOAD_KINDS = [
  "main",
  "sig-inspected",
  "sig-reviewed",
  "sig-approved",
  "drawing",
  "photo",
] as const;
export type RlaUploadKind = (typeof RLA_UPLOAD_KINDS)[number];

/** Which signatory a signature upload kind belongs to (null for "main",
    "drawing" and "photo" — those are handled by their own formState branches). */
export function signatoryKeyForKind(kind: RlaUploadKind): keyof Omit<RlaFormState, "result" | "observationSummary" | "remanentLifeSummary" | "remanentLifeCalculation" | "drawings" | "calc" | "photos" | "equipmentName"> | null {
  if (kind === "main" || kind === "drawing" || kind === "photo") return null;
  if (kind === "sig-inspected") return "inspectedBy";
  if (kind === "sig-reviewed") return "reviewedBy";
  return "approvedBy";
}
