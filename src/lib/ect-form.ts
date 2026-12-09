// ─── Eddy Current Testing (ECT) — form-state model ───
//
// Seventh main report module (alongside Piping / Vessel / Tank / Metro /
// RLA / VBT). Fully independent storage: the EctInspection table holds only
// the report identity + workflow columns; ALL report content lives in the
// `formState` JSON column (plain strings/numbers inside, never executable
// content) — the same storage model VbtInspection uses.
//
// Content model follows the client's ECT reference report format:
//   1.  RESULTS AND CONCLUSIONS            (4 editable report entries)
//   2.  OBSERVATIONS                        (exactly 9 fixed rows + optional
//                                           custom rows, colour coded)
//   3.  INSPECTION SUMMARY                  (auto-calculated percentages)
//   4.  EQUIPMENT – TUBE – EXAMINATION DETAILS
//   5.  INSTRUMENT USED                     (+ instrument image)
//   6.  PURPOSE                             (fixed text; only the highlighted
//                                           equipment name + ID are editable)
//   7.  TUBE SHEET PHOTOGRAPHS              (gallery, category TUBESHEET)
//   8.  TUBE IDENTIFICATION AND NUMBERING CONVENTION (fixed option lists)
//   9.  TUBE INSPECTION                     (9.1 horizontal Legend Key — fixed;
//                                           9.2 Tube-by-Tube Result Register)
//   10. TUBE LAYOUT AND TUBE-BY-TUBE RESULTS (single image, full page)
//   11. CALIBRATION STANDARD
//   12. CALIBRATION TUBE RESULTS            (single image, half page)
//   13. REFERENCE DOCUMENTS                 (3 fixed entries)
//   14. PERSONNEL QUALIFICATION AND CERTIFICATION (first row locked)
//   15. CERTIFICATES                        (15.1 ASNT NDT ECT Level-3,
//                                           15.2 ECT Level-2,
//                                           15.3 ECT Instrument Calibration)
// Cover: VBT-style front page (logo band, client block, title, sign-off).

export const ECT_REPORT_TYPE = "ECT" as const;
export type EctReportType = typeof ECT_REPORT_TYPE;
export const ECT_TYPES: EctReportType[] = [ECT_REPORT_TYPE];

export const ECT_REPORT_TITLE = "EDDY CURRENT TESTING";
export const ECT_HEADER_REPORT_LABEL = "INSPECTION REPORT";

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";

// ─── Colour coding (Observations + Inspection Summary + Legend Key) ───
// The reference legend maps: white for informational rows, blue / green /
// yellow / red for the four wall-loss bands, black for Plugged. Hex values
// follow the standard Office palette pending the reference document's exact
// swatches; they are defined in ONE place so a future adjustment is a
// four-constant change.
export interface EctLegendColour {
  key: string;
  label: string;          // short legend label
  hex: string;            // fill colour
  textDark: boolean;      // true → dark text on the fill, false → white text
}

export const ECT_COLOUR_WHITE = "#FFFFFF";
export const ECT_COLOUR_BLUE = "#0070C0";
export const ECT_COLOUR_GREEN = "#00B050";
export const ECT_COLOUR_YELLOW = "#FFFF00";
export const ECT_COLOUR_RED = "#FF0000";
export const ECT_COLOUR_BLACK = "#000000";

// The horizontal Legend Key — fixed content, printed as one row of swatches.
// textDark follows the contrast rule from the client: BLACK text on the
// white / green / yellow fills, WHITE text on the blue / red / black fills
// (never dark text on a dark fill or white on white).
export const ECT_LEGEND_KEY: EctLegendColour[] = [
  { key: "0-20",   label: "0–20%",             hex: ECT_COLOUR_WHITE,  textDark: true },
  { key: "21-40",  label: "21–40%",            hex: ECT_COLOUR_BLUE,   textDark: false },
  { key: "41-60",  label: "41–60%",            hex: ECT_COLOUR_GREEN,  textDark: true },
  { key: "61-80",  label: "61–80%",            hex: ECT_COLOUR_YELLOW, textDark: true },
  { key: "81-100", label: "81–100%",           hex: ECT_COLOUR_RED,    textDark: false },
  { key: "PNG",    label: "Probe Not Going (X)", hex: ECT_COLOUR_WHITE, textDark: true },
  { key: "PLUGGED", label: "Plugged",          hex: ECT_COLOUR_BLACK,  textDark: false },
];

export function ectLegendColour(key: string): EctLegendColour | undefined {
  return ECT_LEGEND_KEY.find((c) => c.key === key);
}

// ─── Observations — the nine fixed rows (reference page 3) ───
export interface EctObservationStandard {
  key: string;            // stable key, never renumbered
  description: string;    // fixed description
  colourKey: string;      // legend colour key
}

export const ECT_OBSERVATION_STANDARDS: EctObservationStandard[] = [
  { key: "TOTAL",      description: "Total No. of Tubes",          colourKey: "0-20" },
  { key: "INSPECTED",  description: "No. of Tubes Inspected",      colourKey: "0-20" },
  { key: "PLUGGED",    description: "Plugged Tubes",               colourKey: "PLUGGED" },
  { key: "WL-0-20",    description: "Wall Loss Between 0 to 20%",  colourKey: "0-20" },
  { key: "WL-21-40",   description: "Wall Loss Between 21 to 40%", colourKey: "21-40" },
  { key: "WL-41-60",   description: "Wall Loss Between 41 to 60%", colourKey: "41-60" },
  { key: "WL-61-80",   description: "Wall Loss Between 61 to 80%", colourKey: "61-80" },
  { key: "WL-81-100",  description: "Wall Loss Between 81 to 100%", colourKey: "81-100" },
  { key: "PNG",        description: "Probe Not Going (X)",         colourKey: "PNG" },
];

// Quantities live as a key → string map so the nine standard rows can never
// be added, removed or re-ordered by form edits; custom observations are a
// separate append-only list.
export interface EctObservationCustom {
  id: string;
  description: string;
  quantity: string;       // numeric string, validated in normalization
  colourKey: string;      // defaults to white; user may pick a legend colour
}

// ─── Inspection Summary — auto-calculated (reference page 5) ───
// Percentages are always computed against the Total No. of Tubes entered in
// the Observations table. Empty/zero totals render "—" instead of dividing
// by zero. Values are never stored — they are derived at render/PDF time
// from the saved observation quantities, so summary and observations can
// never disagree.
export interface EctSummaryRow {
  description: string;
  colourKey: string;
  quantity: number;
  percentage: string;     // "—" when no total, else one decimal + " %"
}

function parseQty(raw: unknown): number {
  const n = Number(String(raw ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function ectInspectionSummary(state: EctFormState): EctSummaryRow[] {
  const total = parseQty(state.observationQuantities.TOTAL);
  const pct = (qty: number): string => {
    if (!total || qty <= 0) return "—";
    return `${((qty / total) * 100).toFixed(1)} %`;
  };
  const row = (description: string, colourKey: string, qty: number): EctSummaryRow => ({
    description, colourKey, quantity: qty, percentage: pct(qty),
  });
  const q = state.observationQuantities;
  return [
    row("Total No. of Tubes", "0-20", total),
    row("Inspected Tubes", "0-20", parseQty(q.INSPECTED)),
    row("Wall Loss 0 to 20%", "0-20", parseQty(q["WL-0-20"])),
    row("Wall Loss 21 to 40%", "21-40", parseQty(q["WL-21-40"])),
    row("Wall Loss 41 to 60%", "41-60", parseQty(q["WL-41-60"])),
    row("Wall Loss 61 to 80%", "61-80", parseQty(q["WL-61-80"])),
    row("Wall Loss 81 to 100%", "81-100", parseQty(q["WL-81-100"])),
    row("Probe Not Going (PNG)", "PNG", parseQty(q.PNG)),
    row("Plugged", "PLUGGED", parseQty(q.PLUGGED)),
  ];
}

// ─── Option registry ───
// Dropdowns exist ONLY where the reference or the client specifies choices
// (Tube Identification directions, Artificial Reflectors, register results).
// Fields awaiting the client's detailed option lists (instrument make/model,
// probe types, tube materials, …) are registered here with an EMPTY options
// array: the UI renders them as plain text inputs today and automatically
// becomes dropdown + Custom the moment options are filled in. No invented
// options anywhere.
export interface EctOptionField {
  key: string;
  options: string[];
  custom: boolean;        // Custom entry allowed (saves the typed value)
}

export const ECT_OPTION_FIELDS: Record<string, EctOptionField> = {
  inspectionViewingFace: {
    key: "inspectionViewingFace",
    options: ["North", "South", "East", "West"],
    custom: false,
  },
  tubeNumbering: {
    key: "tubeNumbering",
    options: ["Left to Right", "Right to Left", "Top to Bottom", "Bottom to Top"],
    custom: false,
  },
  rowNumbering: {
    key: "rowNumbering",
    options: ["Top to Bottom", "Bottom to Top"],
    custom: false,
  },
  columnNumbering: {
    key: "columnNumbering",
    options: ["Left to Right", "Right to Left"],
    custom: false,
  },
  artificialReflectors: {
    key: "artificialReflectors",
    options: [
      "Circumferential (360 Degree) – 20%, 40% & 60% machined flaws for each type of tubes.",
      "Circumferential (180 Degree) – 20%, 40% & 60% machined flaws for each type of tubes.",
    ],
    custom: true,
  },
  // Awaiting the client's option list — plain text input (Custom entry).
  tubeMaterial: { key: "tubeMaterial", options: [], custom: true },
  // Instrument Used fields — page 4 of the reference document. The reference
  // value is the ONLY predefined option of each field (plus Custom); no
  // serial numbers or probes are invented. Make & Model and Software Details
  // ship as the DEFAULT FIXED values (EctInstrumentDefaults below); the rest
  // preselect the reference value and the user may switch to Custom.
  instrumentMakeModel: { key: "instrumentMakeModel", options: ["Olympus & MS5800"], custom: true },
  softwareDetails: { key: "softwareDetails", options: ["Multiview 6.1R0"], custom: true },
  instrumentSlNo: { key: "instrumentSlNo", options: ["1035762"], custom: true },
  probeUsed: { key: "probeUsed", options: ["ID probe – Differential with Bobbin"], custom: true },
  probeSlNo: { key: "probeSlNo", options: ["AVN-ECT-D-183"], custom: true },
  probeDiameter: { key: "probeDiameter", options: ["15"], custom: true },
  // Length of Probe is a plain numeric input (fixed "m" unit) — no dropdown.
  lengthOfProbe: { key: "lengthOfProbe", options: [], custom: false },
  calibrationTubeStandard: { key: "calibrationTubeStandard", options: [], custom: true },
  tubeMoc: { key: "tubeMoc", options: [], custom: true },
};

// The reference document's fixed instrument values (page 4). They are the
// defaults of every new ECT report and the fallback when a stored report has
// an empty Make & Model / Software Details — the user can still switch any
// field to Custom and type a different value, which is then saved verbatim.
export const ECT_INSTRUMENT_DEFAULTS = {
  instrumentMakeModel: "Olympus & MS5800",
  softwareDetails: "Multiview 6.1R0",
  instrumentSlNo: "1035762",
  probeUsed: "ID probe – Differential with Bobbin",
  probeSlNo: "AVN-ECT-D-183",
  probeDiameter: "15",
} as const;

export function ectOptionsFor(key: string): EctOptionField {
  return ECT_OPTION_FIELDS[key] ?? { key, options: [], custom: false };
}

// Result categories for the Tube-by-Tube Result Register — exactly the
// Legend Key categories, nothing invented.
export const ECT_REGISTER_RESULTS: string[] = [
  "0–20%", "21–40%", "41–60%", "61–80%", "81–100%",
  "Probe Not Going (X)", "Plugged",
];

export function ectRegisterColourKey(result: string): string {
  switch (result) {
    case "21–40%": return "21-40";
    case "41–60%": return "41-60";
    case "61–80%": return "61-80";
    case "81–100%": return "81-100";
    case "Probe Not Going (X)": return "PNG";
    case "Plugged": return "PLUGGED";
    default: return "0-20";
  }
}

// ─── Purpose (reference page 6) ───
// The paragraph is FIXED; only the highlighted equipment name and equipment
// identification number are editable. They are stored as separate fields and
// substituted into the template at render time — the surrounding wording is
// a single constant the user cannot touch in the form.
// NOTE: ECT_PURPOSE_TEXT ships as a provisional default pending the
// reference document's exact page-6 wording; swapping the constant updates
// every ECT report.
export const ECT_PURPOSE_TEXT =
  "The purpose of this inspection is to carry out Eddy Current Testing " +
  "(ECT) on the tubes of {equipmentName} ({equipmentIdNo}) to assess the " +
  "tube wall condition for wall loss, pitting and other defects, and to " +
  "record the results in accordance with the referenced procedure and " +
  "acceptance criteria.";

// ─── Reference Documents (reference page 10) — fixed entries ───
export const ECT_REFERENCE_DOCUMENTS: string[] = [
  "ASME Sec.VIII, Div.1, edition, 2025, Rules for Construction of Pressure Vessels",
  "ASME Sec-V – 2025, Article-8, Non-Destructive Examination Code",
  "Aruntech Procedure, ATL/ANDT/ECT/05",
];

// ─── Personnel (reference page 11) ───
// The FIRST row is fixed: it ships locked (name/position/qualification are
// the reference's exact page-11 values) and normalization always restores it,
// so it can neither be edited nor deleted. The qualification block prints as
// six separate lines (the reference's bullet list).
export interface EctPersonnelRow {
  id: string;
  name: string;
  position: string;
  qualification: string;
  fixed?: boolean;
}

export const ECT_PERSONNEL_QUALIFICATIONS = [
  "M.S – Quality Management",
  "API – 510, 570, 571, 577, 580, 653 & 936",
  "ASNT NDT Level-3 in ET, LT, MT, PT, RT, UT & VT",
  "CSWIP 3.2.2 – Senior Welding Inspector",
  "BGAS Gr.1 – Senior Painting Inspector",
  "CSWIP Level-1 – Plant Inspector",
] as const;

export const ECT_PERSONNEL_FIXED_ROW: EctPersonnelRow = {
  id: "FIXED-1",
  name: "M.Dharmaraj",
  position: "ASNT NDT-ECT-Level-3",
  qualification: ECT_PERSONNEL_QUALIFICATIONS.join("\n"),
  fixed: true,
};

// ─── Sign-off (cover page, 3 columns — same as VBT) ───
export interface EctSignatory {
  name: string;
  designation: string;
  date: string;
}

// ─── Equipment – Tube – Examination Details (reference page 4) ───
export interface EctEquipmentDetails {
  equipmentTagNo: string;
  equipmentDescription: string;
  tubeMaterial: string;
  tubeOutsideDiameter: string;   // numeric string; unit "mm" is fixed
  tubeWallThickness: string;     // numeric string; unit "mm" is fixed
  tubeLength: string;            // numeric string; unit "mm" is fixed
  totalNoOfTubes: string;        // numeric string
}

// ─── Instrument Used (reference page 4) ───
export interface EctInstrumentDetails {
  instrumentMakeModel: string;
  softwareDetails: string;
  instrumentSlNo: string;
  probeUsed: string;
  probeSlNo: string;
  probeDiameter: string;
  lengthOfProbe: string;
}

// ─── Tube Identification and Numbering Convention (reference page 6) ───
export interface EctTubeIdentification {
  inspectionViewingFace: string; // North | South | East | West
  tubeNumbering: string;         // Left to Right | Right to Left | Top to Bottom | Bottom to Top
  rowNumbering: string;          // Top to Bottom | Bottom to Top
  columnNumbering: string;       // Left to Right | Right to Left
}

// ─── Calibration Standard (reference page 9) ───
export interface EctCalibrationStandard {
  calibrationTubeStandard: string;
  tubeMoc: string;
  tubeOutsideDiameter: string;   // numeric; unit "mm" fixed
  tubeWallThickness: string;     // numeric; unit "mm" fixed
  tubeLength: string;            // numeric; unit "mm" fixed
  artificialReflectors: string;  // one of the two fixed options or Custom
}

// ─── Tube-by-Tube Result Register row (reference page 8) ───
export interface EctRegisterRow {
  id: string;
  rowColumnNo: string;
  tubeNo: string;
  result: string;        // ECT_REGISTER_RESULTS value (row colour follows)
  observation: string;
}

export interface EctFormState {
  // Cover block (VBT-style front page).
  equipmentName: string;   // also feeds the Purpose highlight #1
  equipmentIdNo: string;   // also feeds the Purpose highlight #2
  unit: string;

  signPrepared: EctSignatory;
  signReviewed: EctSignatory;
  signApproved: EctSignatory;

  // 1. Results and Conclusions — four editable report entries.
  scopeCompleted: string;
  findings: string;
  coverageLimitations: string;
  conclusion: string;

  // 2. Observations — fixed nine quantities + optional custom rows.
  observationQuantities: Record<string, string>;   // standard key → numeric string
  observationCustoms: EctObservationCustom[];

  // 4. Equipment – Tube – Examination Details.
  equipment: EctEquipmentDetails;

  // 5. Instrument Used.
  instrument: EctInstrumentDetails;

  // 8. Tube Identification and Numbering Convention.
  tubeIdentification: EctTubeIdentification;

  // 9.2 Tube-by-Tube Result Register.
  registerRows: EctRegisterRow[];

  // 11. Calibration Standard.
  calibration: EctCalibrationStandard;

  // 14. Personnel — first row is the locked fixed row.
  personnel: EctPersonnelRow[];
}

// Row ids are opaque, unique, stable strings (never indices).
let rowSeq = 0;
function newRowId(): string {
  rowSeq += 1;
  return `r${Date.now().toString(36)}${rowSeq.toString(36)}`;
}

export function newEctRowId(): string {
  return newRowId();
}

export function defaultEctFormState(): EctFormState {
  return {
    equipmentName: "",
    equipmentIdNo: "",
    unit: "",
    signPrepared: { name: "", designation: "", date: "" },
    signReviewed: { name: REVIEWED_BY_NAME, designation: REVIEWED_BY_DESIGNATION, date: "" },
    signApproved: { name: "", designation: "", date: "" },
    scopeCompleted: "",
    findings: "",
    coverageLimitations: "",
    conclusion: "",
    observationQuantities: Object.fromEntries(
      ECT_OBSERVATION_STANDARDS.map((s) => [s.key, ""]),
    ),
    observationCustoms: [],
    equipment: {
      equipmentTagNo: "",
      equipmentDescription: "",
      tubeMaterial: "",
      tubeOutsideDiameter: "",
      tubeWallThickness: "",
      tubeLength: "",
      totalNoOfTubes: "",
    },
    instrument: {
      // Reference page-4 fixed values — the default of every new report;
      // each field is a dropdown (single reference option) with a Custom
      // entry, so the fixed value cannot be edited accidentally.
      ...ECT_INSTRUMENT_DEFAULTS,
      lengthOfProbe: "",
    },
    tubeIdentification: {
      inspectionViewingFace: "",
      tubeNumbering: "",
      rowNumbering: "",
      columnNumbering: "",
    },
    registerRows: [],
    calibration: {
      calibrationTubeStandard: "",
      tubeMoc: "",
      tubeOutsideDiameter: "",
      tubeWallThickness: "",
      tubeLength: "",
      artificialReflectors: "",
    },
    personnel: [{ ...ECT_PERSONNEL_FIXED_ROW }],
  };
}

// ─── Normalization ───
// Every stored value becomes a plain trimmed string (or a finite-length list
// of row objects with plain-string fields). Nothing executable, nothing
// oversized: single fields are capped at 4000 chars, rich text at 20000.
// Numeric fields are validated: digits with optional decimals only, negatives
// rejected — an invalid value normalizes to "" (never silently "corrected"
// to a different number).

const MAX_FIELD = 4000;
const MAX_ROWS = 500;

function str(v: unknown, cap = MAX_FIELD): string {
  if (v === null || v === undefined) return "";
  return String(v).slice(0, cap);
}

function numStr(v: unknown, cap = 100): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  return /^\d+(\.\d+)?$/.test(s) && s.length <= cap ? s : "";
}

function nonNegIntStr(v: unknown, cap = 100): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  return /^\d+$/.test(s) && s.length <= cap ? s : "";
}

function signatory(v: unknown): EctSignatory {
  const o = (v ?? {}) as Record<string, unknown>;
  return { name: str(o.name, 200), designation: str(o.designation, 200), date: str(o.date, 100) };
}

/** Reviewed By is company-fixed (see reviewed-by.ts): empty stored values
 *  fall back to the standard reviewer; non-empty historical values pass
 *  through so approved reports keep their record. */
function reviewedSignatory(v: unknown): EctSignatory {
  const s = signatory(v);
  return {
    ...s,
    name: s.name || REVIEWED_BY_NAME,
    designation: s.designation || REVIEWED_BY_DESIGNATION,
  };
}

const VALID_COLOUR_KEYS = new Set(ECT_LEGEND_KEY.map((c) => c.key));

export function normalizeEctFormState(raw: unknown): EctFormState {
  const def = defaultEctFormState();
  const o = (raw ?? {}) as Record<string, unknown>;

  const out: EctFormState = {
    equipmentName: str(o.equipmentName, 300),
    equipmentIdNo: str(o.equipmentIdNo, 200),
    unit: str(o.unit, 200),
    signPrepared: signatory(o.signPrepared),
    signReviewed: reviewedSignatory(o.signReviewed),
    signApproved: signatory(o.signApproved),
    scopeCompleted: str(o.scopeCompleted, MAX_FIELD),
    findings: str(o.findings, MAX_FIELD),
    coverageLimitations: str(o.coverageLimitations, MAX_FIELD),
    conclusion: str(o.conclusion, MAX_FIELD),
    observationQuantities: { ...def.observationQuantities },
    observationCustoms: [],
    equipment: { ...def.equipment },
    instrument: { ...def.instrument },
    tubeIdentification: { ...def.tubeIdentification },
    registerRows: [],
    calibration: { ...def.calibration },
    personnel: [],
  };

  // Observations — only the nine standard keys are accepted; quantities must
  // be non-negative integers. Unknown keys are dropped.
  const q = (o.observationQuantities ?? {}) as Record<string, unknown>;
  for (const s of ECT_OBSERVATION_STANDARDS) {
    out.observationQuantities[s.key] = nonNegIntStr(q[s.key]);
  }

  // Custom observations — append-only list, capped; description required,
  // quantity numeric; colour restricted to legend keys.
  if (Array.isArray(o.observationCustoms)) {
    for (const r of o.observationCustoms.slice(0, 20)) {
      const rr = (r ?? {}) as Record<string, unknown>;
      const description = str(rr.description, 300);
      if (!description.trim()) continue;
      const colourKey = VALID_COLOUR_KEYS.has(String(rr.colourKey))
        ? String(rr.colourKey) : "0-20";
      out.observationCustoms.push({
        id: str(rr.id, 60) || newRowId(),
        description,
        quantity: nonNegIntStr(rr.quantity),
        colourKey,
      });
    }
  }

  // Equipment — measurement fields numeric-only.
  const e = (o.equipment ?? {}) as Record<string, unknown>;
  out.equipment = {
    equipmentTagNo: str(e.equipmentTagNo, 200),
    equipmentDescription: str(e.equipmentDescription, 400),
    tubeMaterial: str(e.tubeMaterial, 200),
    tubeOutsideDiameter: numStr(e.tubeOutsideDiameter),
    tubeWallThickness: numStr(e.tubeWallThickness),
    tubeLength: numStr(e.tubeLength),
    totalNoOfTubes: nonNegIntStr(e.totalNoOfTubes),
  };

  // Instrument. Make & Model and Software Details are FIXED defaults (page
  // 4 of the reference): a stored report that has them empty falls back to
  // the reference values — a Custom value is saved verbatim and always wins.
  const i = (o.instrument ?? {}) as Record<string, unknown>;
  out.instrument = {
    instrumentMakeModel: str(i.instrumentMakeModel, 200) || ECT_INSTRUMENT_DEFAULTS.instrumentMakeModel,
    softwareDetails: str(i.softwareDetails, 200) || ECT_INSTRUMENT_DEFAULTS.softwareDetails,
    instrumentSlNo: str(i.instrumentSlNo, 200),
    probeUsed: str(i.probeUsed, 200),
    probeSlNo: str(i.probeSlNo, 200),
    probeDiameter: str(i.probeDiameter, 200),
    lengthOfProbe: str(i.lengthOfProbe, 200),
  };

  // Tube identification — only whitelisted option values are accepted.
  const ti = (o.tubeIdentification ?? {}) as Record<string, unknown>;
  const pickOption = (fieldKey: string, rawVal: unknown): string => {
    const fld = ectOptionsFor(fieldKey);
    const v = str(rawVal, 300);
    if (!v) return "";
    if (fld.options.length === 0) return v;             // awaiting options: free text
    if (fld.options.includes(v)) return v;              // exact option
    return fld.custom ? v : "";                          // Custom saves typed value
  };
  out.tubeIdentification = {
    inspectionViewingFace: pickOption("inspectionViewingFace", ti.inspectionViewingFace),
    tubeNumbering: pickOption("tubeNumbering", ti.tubeNumbering),
    rowNumbering: pickOption("rowNumbering", ti.rowNumbering),
    columnNumbering: pickOption("columnNumbering", ti.columnNumbering),
  };

  // Register rows — result restricted to the register categories; free-text
  // observation capped. Rows with no content at all are dropped.
  if (Array.isArray(o.registerRows)) {
    for (const r of o.registerRows.slice(0, MAX_ROWS)) {
      const rr = (r ?? {}) as Record<string, unknown>;
      const row: EctRegisterRow = {
        id: str(rr.id, 60) || newRowId(),
        rowColumnNo: str(rr.rowColumnNo, 100),
        tubeNo: str(rr.tubeNo, 100),
        result: ECT_REGISTER_RESULTS.includes(str(rr.result, 60))
          ? str(rr.result, 60) : "",
        observation: str(rr.observation, 500),
      };
      if (row.rowColumnNo.trim() || row.tubeNo.trim() || row.result || row.observation.trim()) {
        out.registerRows.push(row);
      }
    }
  }

  // Calibration — reflectors restricted to the two fixed options + Custom;
  // dimension fields numeric-only.
  const c = (o.calibration ?? {}) as Record<string, unknown>;
  const reflField = ectOptionsFor("artificialReflectors");
  const reflRaw = str(c.artificialReflectors, 600);
  out.calibration = {
    calibrationTubeStandard: pickOption("calibrationTubeStandard", c.calibrationTubeStandard),
    tubeMoc: pickOption("tubeMoc", c.tubeMoc),
    tubeOutsideDiameter: numStr(c.tubeOutsideDiameter),
    tubeWallThickness: numStr(c.tubeWallThickness),
    tubeLength: numStr(c.tubeLength),
    artificialReflectors:
      reflField.options.includes(reflRaw) || (reflField.custom && reflRaw)
        ? reflRaw : "",
  };

  // Personnel — the fixed first row is ALWAYS restored at position 1 and is
  // immune to edits (its name/position/qualification come from the constant
  // only — stored values are ignored so they can never drift); additional
  // rows are plain editable strings.
  out.personnel.push({ ...ECT_PERSONNEL_FIXED_ROW });
  if (Array.isArray(o.personnel)) {
    for (const p of o.personnel.slice(0, 50)) {
      const pp = (p ?? {}) as Record<string, unknown>;
      if (pp.fixed === true) continue; // never duplicate the locked row
      const name = str(pp.name, 200);
      const position = str(pp.position, 200);
      const qualification = str(pp.qualification, 400);
      if (name.trim() || position.trim() || qualification.trim()) {
        out.personnel.push({ id: str(pp.id, 60) || newRowId(), name, position, qualification });
      }
    }
  }

  return out;
}
