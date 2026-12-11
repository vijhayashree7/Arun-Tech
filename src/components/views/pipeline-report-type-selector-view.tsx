"use client";

import { useState } from "react";
import {
  ArrowLeft,
  ClipboardList,
  Gauge,
  Grid2x2,
  Droplet,
  Magnet,
  Zap,
  ChevronRight,
  Workflow,
  Cylinder,
  Database,
  MoveHorizontal,
  MoveVertical,
  Eye,
  AudioWaveform,
  FileCheck2,
  TrainFront,
  Hourglass,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAppStore, type PipelineReportType, type EquipmentType } from "@/lib/store";
import type { MetroReportType } from "@/lib/metro-form";
import { UT_GOV_VESSEL, UT_GOV_PIPING, type UtGovReportType } from "@/lib/ut-gov-form";

// One option card in the selector. Options are deliberately minimal —
// title + short subtitle only, no long explanatory paragraphs.
interface TypeOption {
  type: PipelineReportType;
  title: string;
  subtitle: string;
  icon: React.ElementType;
  accent: string;
  /** When true, the option is shown but not yet implemented. */
  comingSoon?: boolean;
}

// Part 13 — application-wide standardisation: every module selection box
// and report-type selection box uses ONE light ash / light grey accent
// (subtle border, dark text, visible hover). Report tables keep their
// existing light blue styling — this only touches the selection cards.
const ASH_ACCENT = "border-zinc-300 bg-zinc-100 hover:bg-zinc-200";

// Test-type options per equipment type.
const PIPING_OPTIONS: TypeOption[] = [
  {
    type: "PIPELINE_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection with Accept / Reject results",
    icon: Droplet,
    accent: ASH_ACCENT,
  },
  {
    type: "PIPELINE_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection with Accept / Reject results",
    icon: Magnet,
    accent: ASH_ACCENT,
  },
  {
    type: "PIPELINE_WELD_SCAN",
    title: "Weld Scan",
    subtitle: "Weld scan inspection with Accept / Reject results",
    icon: Zap,
    accent: ASH_ACCENT,
  },
  {
    type: "PIPELINE_THICKNESS",
    title: "Thickness Measurement",
    subtitle: "UT thickness measurement at clock positions",
    icon: Gauge,
    accent: ASH_ACCENT,
  },
];

const VESSEL_OPTIONS: TypeOption[] = [
  {
    type: "VESSEL_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection for vessel welds and nozzles",
    icon: Droplet,
    accent: ASH_ACCENT,
  },
  {
    type: "VESSEL_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection for vessel welds and nozzles",
    icon: Magnet,
    accent: ASH_ACCENT,
  },
  {
    type: "VESSEL_WELD_SCAN",
    title: "Weld Scan",
    subtitle: "Weld scan inspection for vessel welds and nozzles",
    icon: Zap,
    accent: ASH_ACCENT,
  },
  {
    type: "VESSEL_UTM",
    title: "UT Thickness Measurement",
    subtitle: "UT thickness measurement for vessel shells, dish ends and nozzles",
    icon: Gauge,
    accent: ASH_ACCENT,
  },
  {
    type: "VESSEL_COMBINED",
    title: "Combined NDT Report",
    subtitle: "UT + Weld Scan + MPT + DPT in one report, in that order",
    icon: ClipboardList,
    accent: ASH_ACCENT,
  },
  {
    type: "VESSEL_VISUAL",
    title: "Visual Inspection",
    subtitle: "Coming soon for vessels",
    icon: Eye,
    accent: "border-zinc-300 bg-zinc-50",
    comingSoon: true,
  },
];

// Tank (Storage Tank) test-type options. Storage tanks are vertical
// cylindrical equipment; the modules mirror the Vessel module layouts
// but store their data in completely separate TANK_* columns.
const TANK_OPTIONS: TypeOption[] = [
  {
    type: "TANK_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection for storage tank shells and welds",
    icon: Droplet,
    accent: ASH_ACCENT,
  },
  {
    type: "TANK_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection for storage tank shells and welds",
    icon: Magnet,
    accent: ASH_ACCENT,
  },
  {
    type: "TANK_WELD_SCAN",
    title: "Weld Scan",
    subtitle: "Weld scan inspection for storage tank shell seams and welds",
    icon: Zap,
    accent: ASH_ACCENT,
  },
  {
    type: "TANK_UTM",
    title: "UT Thickness Measurement",
    subtitle: "UT thickness measurement for tank courses and plates",
    icon: Gauge,
    accent: ASH_ACCENT,
  },
];

// Metro test-type options — the fourth main category. The four Metro
// modules are independent official-document reports (their own forms,
// data storage, preview and PDF generation). Order matters per spec:
// MPT, DPT, UT, WPQT.
const METRO_OPTIONS: Array<Omit<TypeOption, "type"> & { type: MetroReportType; comingSoon?: false }> = [
  {
    type: "METRO_MPT",
    title: "Magnetic Particle Testing (MPT)",
    subtitle: "Magnetic particle inspection report for metro structures",
    icon: Magnet,
    accent: ASH_ACCENT,
  },
  {
    type: "METRO_DPT",
    title: "Dye Penetrant Testing (DPT)",
    subtitle: "Dye penetrant inspection report for metro structures",
    icon: Droplet,
    accent: ASH_ACCENT,
  },
  {
    type: "METRO_UT",
    title: "Ultrasonic Testing (UT)",
    subtitle: "Ultrasonic test report for metro welds and members",
    icon: AudioWaveform,
    accent: ASH_ACCENT,
  },
  {
    type: "METRO_WPQT",
    title: "Welding Performance Qualification Test (WPQT)",
    subtitle: "Welder approval test certificate (BS 4871 / BS 4872)",
    icon: FileCheck2,
    accent: ASH_ACCENT,
  },
];

// VBT (sixth main category) — Vacuum Box Testing. One module; opens its
// own independent editor (same pattern as the other independent modules).
const VBT_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "VBT"; comingSoon?: false }> = [
  {
    type: "VBT",
    title: "Vacuum Box Testing (VBT)",
    subtitle: "Tank bottom plate weld inspection — VBT report per the client's reference format",
    icon: Grid2x2,
    accent: ASH_ACCENT,
  },
];

// ECT (seventh main category) — Eddy Current Testing. One module; opens
// its own independent editor (same pattern as the other independent modules).
const ECT_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "ECT"; comingSoon?: false }> = [
  {
    type: "ECT",
    title: "Eddy Current Testing (ECT)",
    subtitle: "Tube inspection — ECT report per the client's reference format",
    icon: AudioWaveform,
    accent: ASH_ACCENT,
  },
];

// RFET (eighth module entry) — Remote Field Electromagnetic Testing.
// Front page + navigation only for now: the technical sections stay
// pending until the client provides the RFET reference document.
const RFET_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "RFET"; comingSoon?: false }> = [
  {
    type: "RFET",
    title: "Remote Field Electromagnetic Testing (RFET)",
    subtitle: "Tube inspection — RFET module (technical sections pending reference)",
    icon: Zap,
    accent: ASH_ACCENT,
  },
];

// Hardness Testing (ninth main category) — added AFTER all existing report
// options per the client instruction. One module; opens its own independent
// editor (same pattern as VBT / ECT). No other module is touched.
const HARDNESS_OPTIONS: Array<Omit<TypeOption, "type"> & { type: "HARDNESS"; comingSoon?: false }> = [
  {
    type: "HARDNESS",
    title: "Hardness Testing",
    subtitle: "Hardness Testing report — Item Description, Instrument, Inspection Summary, Calibration & Certificate",
    icon: Gauge,
    accent: ASH_ACCENT,
  },
];

// UT (GOV) — tenth main category. EXACTLY TWO report options (they never
// merge — separate workflows, separate section sets): Vessel UT and
// Piping UT. Both follow the client's UT (GOV) reference reports with the
// application-standard cover page.
const UT_GOV_OPTIONS: Array<Omit<TypeOption, "type"> & { type: UtGovReportType; comingSoon?: false }> = [
  {
    type: UT_GOV_VESSEL,
    title: "Vessel UT",
    subtitle: "Vessel UT report — Technical Data, Vessel Drawing, UT Thickness Measurement Data, Parameters & Certificates",
    icon: Cylinder,
    accent: ASH_ACCENT,
  },
  {
    type: UT_GOV_PIPING,
    title: "Piping UT",
    subtitle: "Piping UT report — Technical Data, Isometric Drawing, UT Thickness Measurement Data, Parameters & Certificates",
    icon: AudioWaveform,
    accent: ASH_ACCENT,
  },
];

// Modules that require a vessel orientation (Horizontal / Vertical)
// before the form opens: Vessel UT Thickness Measurement (the original)
// and the Combined NDT report (it includes the UT section, which reads
// the orientation). Horizontal vessels measure at the 12 / 3 / 6 / 9
// o'clock positions, vertical vessels in the East / West / North / South
// directions. DPT, MPT, Weld Scan, Visual Inspection and every Piping
// module deliberately do NOT ask for an orientation.
const ORIENTATION_REQUIRED_TYPES: ReadonlySet<PipelineReportType> = new Set([
  "VESSEL_UTM",
  "VESSEL_COMBINED",
]);

// Label used by the Step-3 breadcrumb for the orientation stage.
const ORIENTATION_STAGE_TEST_LABELS: Partial<Record<PipelineReportType, string>> = {
  VESSEL_UTM: "UT Thickness Measurement",
  VESSEL_COMBINED: "Combined NDT Report",
};

type Stage = "equipment" | "test" | "orientation";

// Every selectable Stage-2 card across the categories: standard
// pipeline-family options, the Metro official-document modules, the
// independent modules (VBT / ECT / RFET / Hardness Testing) and the
// UT (GOV) variants (Vessel UT / Piping UT).
type SelectorOption =
  | TypeOption
  | (typeof METRO_OPTIONS)[number]
  | (typeof VBT_OPTIONS)[number]
  | (typeof ECT_OPTIONS)[number]
  | (typeof RFET_OPTIONS)[number]
  | (typeof HARDNESS_OPTIONS)[number]
  | (typeof UT_GOV_OPTIONS)[number];

export function PipelineReportTypeSelectorView() {
  const { setView, openNewPipelineReportWithSelection, openNewMetroReport, openNewVbtReport, openNewEctReport, openNewRfetReport, openNewHardnessReport, openNewUtGovReport } = useAppStore();
  // Stage 1: Equipment Type → Stage 2: Test Type → (VESSEL_UTM only)
  // Stage 3: Vessel Orientation → form. Every other test type opens its
  // form directly after Stage 2.
  const [stage, setStage] = useState<Stage>("equipment");
  const [equipmentType, setEquipmentType] = useState<"PIPING" | "VESSEL" | "TANK" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV" | null>(null);
  // Test type picked in Stage 2. Kept so the orientation stage knows
  // which test the orientation is being selected for.
  const [selectedTestType, setSelectedTestType] = useState<PipelineReportType | null>(null);

  // Metro uses a dedicated option list of MetroReportType entries (the
  // four official-document modules) — rendered by the same Stage-2 grid.
  const isMetroStage = equipmentType === "METRO";
  const isVbtStage = equipmentType === "VBT";
  const isEctStage = equipmentType === "ECT";
  const isRfetStage = equipmentType === "RFET";
  const isHardnessStage = equipmentType === "HARDNESS";
  const isUtGovStage = equipmentType === "UTGOV";
  const options: Array<SelectorOption> = isMetroStage
    ? METRO_OPTIONS
    : isVbtStage
      ? VBT_OPTIONS
      : isEctStage
        ? ECT_OPTIONS
        : isRfetStage
          ? RFET_OPTIONS
          : isHardnessStage
              ? HARDNESS_OPTIONS
              : isUtGovStage
                  ? UT_GOV_OPTIONS
      : equipmentType === "VESSEL"
        ? VESSEL_OPTIONS
        : equipmentType === "TANK"
          ? TANK_OPTIONS
          : PIPING_OPTIONS;
  const stepNumber = stage === "equipment" ? 1 : stage === "test" ? 2 : 3;

  function pickEquipment(t: "PIPING" | "VESSEL" | "TANK" | "METRO" | "VBT" | "ECT" | "RFET" | "HARDNESS" | "UTGOV") {
    setEquipmentType(t);
    setStage("test");
  }

  function pickTest(opt: SelectorOption) {
    if (opt.comingSoon) return;
    // Metro report types open the independent Metro report form.
    if (
      opt.type === "METRO_MPT" ||
      opt.type === "METRO_DPT" ||
      opt.type === "METRO_UT" ||
      opt.type === "METRO_WPQT"
    ) {
      openNewMetroReport(opt.type);
      return;
    }
    // VBT opens its own independent editor (sixth main category).
    if (opt.type === "VBT") {
      openNewVbtReport();
      return;
    }
    // ECT opens its own independent editor (seventh main category).
    if (opt.type === "ECT") {
      openNewEctReport();
      return;
    }
    // RFET opens its own independent editor (eighth module entry —
    // front page only; technical sections pending the RFET reference).
    if (opt.type === "RFET") {
      openNewRfetReport();
      return;
    }
    // Hardness Testing opens its own independent editor (ninth main
    // category, added after all existing report options).
    if (opt.type === "HARDNESS") {
      openNewHardnessReport();
      return;
    }
    // UT (GOV) opens its own independent editor with the picked variant
    // (tenth main category — Vessel UT / Piping UT, never merged).
    if (opt.type === UT_GOV_VESSEL || opt.type === UT_GOV_PIPING) {
      openNewUtGovReport(opt.type);
      return;
    }
    // Vessel UT Thickness Measurement and the Combined NDT report
    // require the orientation step before the form opens — it cannot
    // be skipped. Every other test type opens its form directly.
    if (ORIENTATION_REQUIRED_TYPES.has(opt.type)) {
      setSelectedTestType(opt.type);
      setStage("orientation");
      return;
    }
    openNewPipelineReportWithSelection(opt.type, equipmentType as EquipmentType);
  }

  function pickOrientation(orientation: "HORIZONTAL" | "VERTICAL") {
    if (!selectedTestType) return;
    openNewPipelineReportWithSelection(selectedTestType, equipmentType as EquipmentType, orientation);
  }

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => setView("pipeline-reports")}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">New Inspection Report</h1>
        <p className="text-sm text-muted-foreground">
          The report type cannot be changed after the report is created.
        </p>
      </div>

      {/* Step indicator — mirrors the selected flow */}
      <div className="rounded-md border bg-muted/30 p-4">
        <div className="flex items-center gap-3 text-sm flex-wrap">
          <Badge
            variant="outline"
            className={
              stepNumber === 1
                ? "border-amber-500 text-amber-700"
                : "border-emerald-500 text-emerald-700"
            }
          >
            Step {stepNumber}
          </Badge>
          <span className="font-medium">
            {stage === "equipment"
              ? "Select Equipment Type"
              : stage === "test"
                ? "Select Test Type"
                : "Select Vessel Orientation"}
          </span>
          <span className="text-muted-foreground ml-auto">Choose one →</span>
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
          <span className={equipmentType ? "font-medium text-emerald-700" : ""}>
            {stage === "equipment"
              ? "Equipment / Component Type"
              : equipmentType === "VESSEL"
                ? "Vessel"
                : equipmentType === "TANK"
                  ? "Tank"
                  : equipmentType === "METRO"
                    ? "Metro"
                    : equipmentType === "VBT"
                      ? "VBT"
                      : equipmentType === "ECT"
                        ? "ECT"
                        : equipmentType === "RFET"
                          ? "RFET"
                  : equipmentType === "HARDNESS"
                    ? "Hardness Testing"
                    : equipmentType === "UTGOV"
                      ? "UT (GOV)"
                      : "Piping"}
          </span>
          {stage === "orientation" && selectedTestType && (
            <>
              <span>→</span>
              <span className="font-medium text-emerald-700">
                {ORIENTATION_STAGE_TEST_LABELS[selectedTestType] ?? selectedTestType}
              </span>
            </>
          )}
        </div>
      </div>

      {/* ─── STAGE 1: EQUIPMENT TYPE ─── */}
      {stage === "equipment" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {([
            {
              key: "PIPING",
              title: "Piping",
              icon: Workflow,
              accent: ASH_ACCENT,
            },
            {
              key: "VESSEL",
              title: "Vessel",
              icon: Cylinder,
              accent: ASH_ACCENT,
            },
            {
              key: "TANK",
              title: "Tank",
              icon: Database,
              accent: ASH_ACCENT,
            },
            {
              key: "METRO",
              title: "Metro",
              icon: TrainFront,
              accent: ASH_ACCENT,
            },
            {
              key: "VBT",
              title: "VBT",
              icon: Grid2x2,
              accent: ASH_ACCENT,
            },
            {
              key: "ECT",
              title: "ECT",
              icon: AudioWaveform,
              accent: ASH_ACCENT,
            },
            {
              key: "RFET",
              title: "RFET",
              icon: Zap,
              accent: ASH_ACCENT,
            },
            {
              key: "HARDNESS",
              title: "Hardness Testing",
              icon: Gauge,
              accent: ASH_ACCENT,
            },
            {
              key: "UTGOV",
              title: "UT (GOV)",
              icon: Gauge,
              accent: ASH_ACCENT,
            },
          ] as const).map((opt) => {
            const Icon = opt.icon;
            return (
              <Card
                key={opt.key}
                className={`cursor-pointer border-2 transition-all hover:shadow-md ${opt.accent}`}
                onClick={() => pickEquipment(opt.key)}
              >
                <CardContent className="flex h-full flex-col p-6">
                  <div className="flex items-center gap-4">
                    <div className="flex h-14 w-14 items-center justify-center rounded-md bg-white shrink-0">
                      <Icon className="h-8 w-8" />
                    </div>
                    <div className="font-semibold text-lg">{opt.title}</div>
                  </div>
                  <div className="mt-4 flex items-center justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        pickEquipment(opt.key);
                      }}
                    >
                      Select <ChevronRight className="ml-1 h-3 w-3" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* ─── STAGE 2: TEST TYPE ─── */}
      {stage === "test" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {options.map((opt) => {
            const Icon = opt.icon;
            return (
              <Card
                key={opt.type}
                className={`border-2 transition-all ${
                  opt.comingSoon
                    ? "opacity-60 cursor-not-allowed"
                    : "cursor-pointer hover:shadow-md"
                } ${opt.accent}`}
                onClick={() => pickTest(opt)}
              >
                <CardContent className="flex h-full flex-col p-5">
                  <div className="mb-3 flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-white shrink-0">
                      <Icon className="h-6 w-6" />
                    </div>
                    <div className="font-semibold leading-tight">{opt.title}</div>
                  </div>
                  <div className="text-xs text-muted-foreground leading-tight flex-1">
                    {opt.subtitle}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    {opt.comingSoon ? (
                      <Badge variant="outline" className="border-amber-400 text-amber-700 text-[10px]">
                        Coming soon
                      </Badge>
                    ) : (
                      <span />
                    )}
                    {!opt.comingSoon && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          pickTest(opt);
                        }}
                      >
                        Select <ChevronRight className="ml-1 h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* ─── STAGE 3: VESSEL ORIENTATION (Vessel UT Thickness Measurement ONLY) ─── */}
      {stage === "orientation" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {([
            {
              key: "HORIZONTAL",
              title: "Horizontal",
              description: "Measurements at the 12 / 3 / 6 / 9 o'clock positions",
              icon: MoveHorizontal,
              accent: ASH_ACCENT,
            },
            {
              key: "VERTICAL",
              title: "Vertical",
              description: "Measurements in the East / West / North / South directions",
              icon: MoveVertical,
              accent: ASH_ACCENT,
            },
          ] as const).map((opt) => {
            const Icon = opt.icon;
            return (
              <Card
                key={opt.key}
                className={`cursor-pointer border-2 transition-all hover:shadow-md ${opt.accent}`}
                onClick={() => pickOrientation(opt.key)}
              >
                <CardContent className="flex h-full flex-col p-6">
                  <div className="flex items-center gap-4">
                    <div className="flex h-14 w-14 items-center justify-center rounded-md bg-white shrink-0">
                      <Icon className="h-8 w-8" />
                    </div>
                    <div>
                      <div className="font-semibold text-lg">{opt.title}</div>
                      <div className="text-xs text-muted-foreground">{opt.description}</div>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        pickOrientation(opt.key);
                      }}
                    >
                      Select <ChevronRight className="ml-1 h-3 w-3" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Back navigation between stages */}
      <div>
        {stage === "test" && (
          <Button variant="ghost" size="sm" onClick={() => setStage("equipment")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Equipment Type
          </Button>
        )}
        {stage === "orientation" && (
          <Button variant="ghost" size="sm" onClick={() => setStage("test")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Test Type
          </Button>
        )}
      </div>

      <Card className="border-zinc-200 bg-zinc-50">
        <CardContent className="p-4 text-xs text-muted-foreground">
          <strong>Common features for all report types:</strong> client / plant identification
          header, inspection photo gallery with captions, and the existing approval workflow
          (Draft → Submitted for Review → Approved / Returned for Revision → Changes Pending
          Review). The selected equipment type and test type are shown in the report list,
          detail view, generated PDF, and revision history.
        </CardContent>
      </Card>
    </div>
  );
}
