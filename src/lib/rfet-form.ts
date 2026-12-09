// ─── Remote Field Electromagnetic Testing (RFET) — form-state model ───
//
// Eighth module entry. FRONT PAGE + NAVIGATION ONLY for now: the client has
// explicitly instructed that the RFET technical report (observations,
// instrument fields, standards, calculations, certificates) stays PENDING
// until the RFET reference document and option lists arrive. Nothing from
// the ECT model is copied here and no technical options are invented —
// the form state intentionally holds only the front-page identity fields
// shared by every Arun Tech cover page.

export const RFET_REPORT_TYPE = "RFET" as const;
export type RfetReportType = typeof RFET_REPORT_TYPE;
export const RFET_TYPES: RfetReportType[] = [RFET_REPORT_TYPE];

export const RFET_REPORT_TITLE = "REMOTE FIELD ELECTROMAGNETIC TESTING";
export const RFET_HEADER_REPORT_LABEL = "INSPECTION REPORT";

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";

export interface RfetSignatory {
  name: string;
  designation: string;
  date: string;
}

export interface RfetFormState {
  // Cover block — the only content until the RFET reference arrives.
  equipmentName: string;
  equipmentIdNo: string;
  unit: string;

  signPrepared: RfetSignatory;
  signReviewed: RfetSignatory;
  signApproved: RfetSignatory;

  // Placeholder flag for the UI: when true the form shows the client's
  // "technical sections pending reference document" notice instead of
  // report tables.
  technicalSectionsPending: true;
}

export function defaultRfetFormState(): RfetFormState {
  return {
    equipmentName: "",
    equipmentIdNo: "",
    unit: "",
    signPrepared: { name: "", designation: "", date: "" },
    signReviewed: { name: REVIEWED_BY_NAME, designation: REVIEWED_BY_DESIGNATION, date: "" },
    signApproved: { name: "", designation: "", date: "" },
    technicalSectionsPending: true,
  };
}

// ─── Normalization ─── (same rules as every module: plain capped strings)
const MAX_FIELD = 4000;

function str(v: unknown, cap = MAX_FIELD): string {
  if (v === null || v === undefined) return "";
  return String(v).slice(0, cap);
}

function signatory(v: unknown): RfetSignatory {
  const o = (v ?? {}) as Record<string, unknown>;
  return { name: str(o.name, 200), designation: str(o.designation, 200), date: str(o.date, 100) };
}

/** Reviewed By is company-fixed (see reviewed-by.ts): empty stored values
 *  fall back to the standard reviewer; non-empty historical values pass
 *  through so approved reports keep their record. */
function reviewedSignatory(v: unknown): RfetSignatory {
  const s = signatory(v);
  return {
    ...s,
    name: s.name || REVIEWED_BY_NAME,
    designation: s.designation || REVIEWED_BY_DESIGNATION,
  };
}

export function normalizeRfetFormState(raw: unknown): RfetFormState {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    equipmentName: str(o.equipmentName, 300),
    equipmentIdNo: str(o.equipmentIdNo, 200),
    unit: str(o.unit, 200),
    signPrepared: signatory(o.signPrepared),
    signReviewed: reviewedSignatory(o.signReviewed),
    signApproved: signatory(o.signApproved),
    technicalSectionsPending: true,
  };
}
