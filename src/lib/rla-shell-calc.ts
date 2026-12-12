// ─── RLA Shell Remanent Life Calculation — shared pure model ───
// Section 4.1 of the RLA report (the pipeline-based RLA module, stored
// type "RLE"). Used by the browser editor, the PDF generator and the Word
// generator so the numbers can never disagree between surfaces — the same
// pattern as the RLA wizard's rla-calculations.ts.
//
// FORMULAS (client specification — ASME VIII Division 1, UG-27(c)(1)):
//   R          = D / 2
//   t_required = (P × R) / (S × E − 0.6 × P)
//   CR(LT)     = (initial thickness − current thickness) / time interval
//   CR(ST)     = (previous thickness − current thickness) / time interval
//   RL         = (actual thickness − required thickness) / CR_selected
//   Half RL    = RL / 2
//   Inspection interval = ½ Remaining Life, capped at 10 years (API 510
//   practice for vessels operating within design limits).
//
// NO SAMPLE VALUES: every field starts empty and every result computes
// only when its required inputs are present and valid. The corrosion
// allowance (CA) stays a separate displayed input — it is NEVER added to
// the retirement thickness used for existing-vessel RLA.
//
// All numeric inputs are kept as raw strings (exactly what the user
// typed); parsing happens only inside computeRlaShell.

export type RlaRateSelection = "" | "LT" | "ST";

export interface RlaShellDesignData {
  /** Shell diameter D (mm) — inside diameter per UG-27(c)(1). */
  shellDiameter: string;
  /** Shell thickness t (mm) — design/measured shell thickness. */
  shellThickness: string;
  /** Design pressure P (MPa). */
  designPressure: string;
  /** Allowable stress S (MPa). */
  allowableStress: string;
  /** Joint efficiency E (—), applicable range 0 < E ≤ 1. */
  jointEfficiency: string;
  /** Corrosion allowance CA (mm) — separate displayed input, NOT added to
      the retirement thickness. */
  corrosionAllowance: string;
}

export interface RlaCorrosionBlock {
  /** Initial (LT) / previous (ST) inspection date — yyyy-mm-dd. */
  referenceDate: string;
  /** Initial (LT) / previous (ST) measured thickness (mm). */
  referenceThickness: string;
  /** Current inspection date — yyyy-mm-dd. */
  currentDate: string;
  /** Current measured thickness (mm). */
  currentThickness: string;
}

export interface RlaShellCalcState {
  design: RlaShellDesignData;
  lt: RlaCorrosionBlock;
  st: RlaCorrosionBlock;
  /** Which corrosion rate the user selected for the RLA calculation.
      "" until the user chooses — the rate is never picked silently. */
  rateSelection: RlaRateSelection;
  /** Current actual thickness (mm) used for the remaining life. */
  actualThickness: string;
  /** Manual override of the next inspection due date (yyyy-mm-dd).
      "" → the date is computed automatically when possible. */
  nextInspectionOverride: string;
}

export const EMPTY_RLA_SHELL_CALC: RlaShellCalcState = {
  design: {
    shellDiameter: "",
    shellThickness: "",
    designPressure: "",
    allowableStress: "",
    jointEfficiency: "",
    corrosionAllowance: "",
  },
  lt: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  st: { referenceDate: "", referenceThickness: "", currentDate: "", currentThickness: "" },
  rateSelection: "",
  actualThickness: "",
  nextInspectionOverride: "",
};

/** Parse a stored JSON blob → state. Missing/malformed → empty state. */
export function normalizeRlaShellCalc(raw: unknown): RlaShellCalcState {
  const str = (v: unknown, cap = 60) => (typeof v === "string" ? v.slice(0, cap) : "");
  try {
    if (typeof raw !== "string" || raw.trim() === "") return EMPTY_RLA_SHELL_CALC;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const blk = (b: unknown): RlaCorrosionBlock => {
      const r = (b ?? {}) as Record<string, unknown>;
      return {
        referenceDate: str(r.referenceDate, 10),
        referenceThickness: str(r.referenceThickness),
        currentDate: str(r.currentDate, 10),
        currentThickness: str(r.currentThickness),
      };
    };
    const d = (o.design ?? {}) as Record<string, unknown>;
    const rate = o.rateSelection === "LT" || o.rateSelection === "ST" ? o.rateSelection : "";
    return {
      design: {
        shellDiameter: str(d.shellDiameter),
        shellThickness: str(d.shellThickness),
        designPressure: str(d.designPressure),
        allowableStress: str(d.allowableStress),
        jointEfficiency: str(d.jointEfficiency),
        corrosionAllowance: str(d.corrosionAllowance),
      },
      lt: blk(o.lt),
      st: blk(o.st),
      rateSelection: rate as RlaRateSelection,
      actualThickness: str(o.actualThickness),
      nextInspectionOverride: str(o.nextInspectionOverride, 10),
    };
  } catch {
    return EMPTY_RLA_SHELL_CALC;
  }
}

// ─── numeric helpers ───
const num = (v: string): number | null => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** A year is 365.25 days (leap-cycle average) for every time interval. */
const YEAR_DAYS = 365.25;

function parseIsoDate(v: string): Date | null {
  const t = String(v ?? "").trim();
  if (!ISO_DATE_RE.test(t)) return null;
  const d = new Date(`${t}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Full-precision interval in years between two ISO dates (> 0 valid). */
export function intervalYears(fromIso: string, toIso: string): number | null {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  if (!a || !b) return null;
  const days = (b.getTime() - a.getTime()) / DAY_MS;
  if (days <= 0) return null;
  return days / YEAR_DAYS;
}

/** Add `years` to an ISO date on the 365.25-day cycle → ISO date. */
export function addYearsIso(fromIso: string, years: number): string | null {
  const a = parseIsoDate(fromIso);
  if (!a) return null;
  const due = new Date(a.getTime() + years * YEAR_DAYS * DAY_MS);
  return due.toISOString().slice(0, 10);
}

// ─── result model ───
export interface RlaCorrosionResult {
  intervalYears: number | null;
  rate: number | null;
  /** Non-null → the block cannot produce a usable rate (missing fields,
      non-positive interval, zero/negative rate …). */
  error: string | null;
  /** Non-null → computed but flagged (zero/negative rate). */
  warning: string | null;
}

export interface RlaShellCalcResult {
  // design data
  D: number | null;
  t: number | null;
  P: number | null;
  S: number | null;
  E: number | null;
  CA: number | null;
  designError: string | null;
  // minimum required thickness
  R: number | null;
  tReq: number | null;
  tReqError: string | null;
  // corrosion rates
  lt: RlaCorrosionResult;
  st: RlaCorrosionResult;
  selectedRate: "LT" | "ST" | null;
  selectedRateValue: number | null;
  selectedRateError: string | null;
  // remaining life
  actual: number | null;
  remainingLife: number | null;
  halfLife: number | null;
  atOrBelowRequired: boolean;
  lifeError: string | null;
  // inspection recommendation
  intervalAppliedYears: number | null;
  nextDue: string | null;
  nextDueSource: "auto" | "manual" | "none";
  nextDueBasis: string | null;
  // everything the UI/PDF should print
  warnings: string[];
}

const BLK: RlaCorrosionResult = { intervalYears: null, rate: null, error: null, warning: null };

function computeBlock(block: RlaCorrosionBlock, label: string): RlaCorrosionResult {
  const out: RlaCorrosionResult = { ...BLK };
  const t0 = num(block.referenceThickness);
  const t1 = num(block.currentThickness);
  const d0 = parseIsoDate(block.referenceDate);
  const d1 = parseIsoDate(block.currentDate);
  if (d0 === null || d1 === null || t0 === null || t1 === null) {
    // Incomplete block: it simply does not produce a rate (no invented data).
    out.error = `${label}: enter both inspection dates and both measured thicknesses.`;
    return out;
  }
  const interval = (d1.getTime() - d0.getTime()) / DAY_MS / YEAR_DAYS;
  if (interval <= 0) {
    out.error = `${label}: the current inspection date must be after the reference date.`;
    return out;
  }
  out.intervalYears = interval;
  if (t0 < 0 || t1 < 0) {
    out.error = `${label}: thickness values cannot be negative.`;
    return out;
  }
  const rate = (t0 - t1) / interval;
  if (rate <= 0) {
    // Computed but unusable — the vessel shows no measurable loss.
    out.warning =
      `${label}: the corrosion rate is zero or negative — no measurable thickness loss. ` +
      `A remaining-life result cannot be produced from this rate.`;
    out.rate = rate;
    return out;
  }
  out.rate = rate;
  return out;
}

const MAX_INSPECTION_INTERVAL_YEARS = 10;

/**
 * Compute the whole 4.1 Shell section. Pure — identical numbers in the
 * editor, the PDF and the Word document.
 */
export function computeRlaShell(state: RlaShellCalcState): RlaShellCalcResult {
  const warnings: string[] = [];
  const d = state.design;

  const D = num(d.shellDiameter);
  const t = num(d.shellThickness);
  const P = num(d.designPressure);
  const S = num(d.allowableStress);
  const E = num(d.jointEfficiency);
  const CA = num(d.corrosionAllowance);

  // ── design data validation (all six inputs; CA optional ≥ 0) ──
  let designError: string | null = null;
  if (D === null || t === null || P === null || S === null || E === null) {
    designError = "Design Data: enter the shell diameter, thickness, design pressure, allowable stress and joint efficiency.";
  } else {
    if (D <= 0) designError = "Design Data: the shell diameter must be greater than zero.";
    else if (t <= 0) designError = "Design Data: the shell thickness must be greater than zero.";
    else if (P < 0) designError = "Design Data: the design pressure cannot be negative.";
    else if (P === 0) designError = "Design Data: the design pressure must be greater than zero.";
    else if (S <= 0) designError = "Design Data: the allowable stress must be greater than zero.";
    else if (E <= 0 || E > 1) designError = "Design Data: the joint efficiency must be within its applicable range (0 < E ≤ 1).";
    if (designError === null && CA !== null && CA < 0) {
      designError = "Design Data: the corrosion allowance cannot be negative.";
    }
  }

  // ── minimum required thickness ──
  let R: number | null = null;
  let tReq: number | null = null;
  let tReqError: string | null = designError;
  if (designError === null && D !== null && P !== null && S !== null && E !== null) {
    R = D / 2;
    const denom = S * E - 0.6 * P;
    if (denom <= 0) {
      tReqError = `S × E − 0.6 × P = ${denom.toFixed(2)} MPa — the formula is not applicable (division by zero or negative). Check the design data.`;
    } else {
      tReq = (P * R) / denom;
    }
  }

  // ── corrosion rates ──
  const lt = computeBlock(state.lt, "Long-Term Corrosion Rate");
  const st = computeBlock(state.st, "Short-Term Corrosion Rate");
  if (lt.warning) warnings.push(lt.warning);
  if (st.warning) warnings.push(st.warning);

  // ── rate selection (explicit — never silent) ──
  const selectedRate = state.rateSelection === "LT" || state.rateSelection === "ST" ? state.rateSelection : null;
  let selectedRateValue: number | null = null;
  let selectedRateError: string | null = null;
  if (selectedRate !== null) {
    const blk = selectedRate === "LT" ? lt : st;
    if (blk.error !== null) {
      selectedRateError = blk.error;
    } else if (blk.rate === null || blk.rate <= 0) {
      selectedRateError =
        `The selected ${selectedRate === "LT" ? "Long-Term" : "Short-Term"} corrosion rate is zero or negative — it cannot be used for the remaining life.`;
    } else {
      selectedRateValue = blk.rate;
    }
  }

  // ── remaining life ──
  const actual = num(state.actualThickness);
  let remainingLife: number | null = null;
  let halfLife: number | null = null;
  let atOrBelowRequired = false;
  let lifeError: string | null = null;
  if (selectedRate === null && (lt.rate !== null || st.rate !== null)) {
    warnings.push("Remaining Life Calculation: select which corrosion rate (Long-Term or Short-Term) the RLA calculation must use.");
  }
  if (actual === null && (tReq !== null || selectedRateValue !== null)) {
    warnings.push("Remaining Life Calculation: enter the current actual shell thickness.");
  }
  if (actual !== null && actual < 0) {
    lifeError = "The actual thickness cannot be negative.";
  } else if (actual !== null && selectedRateValue !== null && tReq !== null) {
    if (actual <= tReq) {
      atOrBelowRequired = true;
      remainingLife = 0;
      halfLife = 0;
      warnings.push(
        "RETIREMENT CONDITION: the actual shell thickness is at or below the minimum required thickness — the remaining life is 0 years. The vessel must not continue in service without a formal fitness-for-service assessment.",
      );
    } else {
      remainingLife = (actual - tReq) / selectedRateValue;
      halfLife = remainingLife / 2;
    }
  } else if (actual !== null && tReq !== null && selectedRateValue === null && selectedRate !== null) {
    lifeError = selectedRateError;
  }

  // ── inspection recommendation ──
  let intervalAppliedYears: number | null = null;
  let nextDue: string | null = null;
  let nextDueSource: "auto" | "manual" | "none" = "none";
  let nextDueBasis: string | null = null;
  const override = parseIsoDate(state.nextInspectionOverride);
  if (override !== null) {
    nextDue = state.nextInspectionOverride.trim();
    nextDueSource = "manual";
    nextDueBasis = "Manually approved date";
  } else if (remainingLife !== null && !atOrBelowRequired && remainingLife > 0) {
    const blk = selectedRate === "LT" ? state.lt : state.st;
    const base = parseIsoDate(blk.currentDate);
    intervalAppliedYears = Math.min(halfLife as number, MAX_INSPECTION_INTERVAL_YEARS);
    nextDueBasis =
      `½ Remaining Life (max ${MAX_INSPECTION_INTERVAL_YEARS} years) from the current inspection date ` +
      `(${selectedRate === "LT" ? "Long-Term" : "Short-Term"} rate)`;
    if (base !== null) {
      nextDue = addYearsIso(blk.currentDate, intervalAppliedYears);
      nextDueSource = nextDue !== null ? "auto" : "none";
    }
  }

  return {
    D, t, P, S, E, CA,
    designError,
    R, tReq, tReqError,
    lt, st,
    selectedRate, selectedRateValue, selectedRateError,
    actual, remainingLife, halfLife, atOrBelowRequired, lifeError,
    intervalAppliedYears, nextDue, nextDueSource, nextDueBasis,
    warnings,
  };
}

// ─── display formatting (consistent on every surface) ───
export const fmtRla = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(dp);
export const fmtRlaMm = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)} mm`;
export const fmtRlaMpa = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)} MPa`;
export const fmtRlaYears = (v: number | null | undefined, dp = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(dp)} years`;
export const fmtRlaRate = (v: number | null | undefined): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(4)} mm/year`;
export const fmtRlaEff = (v: number | null | undefined): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(2);
