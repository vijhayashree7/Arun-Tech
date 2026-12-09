"use client";

// ─── RLA report form view ───
// Fifth main category (Remaining Life Assessment). Independent editor for
// the RLA FIRST PAGE: Step-1 creation (client / report number / location)
// and then the first-page editor — main image manager, three-column
// sign-off, save, and PDF export. The report information table is
// deliberately NOT part of the RLA first page.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  ImagePlus,
  Loader2,
  Minus,
  PenTool,
  Plus,
  RefreshCcw,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { toast } from "sonner";
import { RichTextArea, RichTextDisplay, parseRich, richPlainOf } from "@/components/rich-text";
import {
  defaultDrawing,
  defaultRlaFormState,
  defaultRlaCalcInput,
  normalizeRlaCalcInput,
  RLA_CALC_KEYS,
  RLA_CALC_LABELS,
  RLA_SECTION_TITLES,
  RLA_WIZARD_FIXED_PAGES,
  renumberRlaDrawings,
  type RlaCalcKey,
  type RlaDrawing,
  type RlaFormState,
  type RlaPhoto,
  type RlaSignatory,
  type RlaUploadKind,
} from "@/lib/rla-form";
import {
  computeRla,
  fmt,
  RLA_HEAD_LABEL,
  RLA_HEAD_TYPES,
  RLA_PRESSURE_UNITS,
  type RlaCalcInput,
  type RlaNozzleInput,
} from "@/lib/rla-calculations";

interface RlaReportRecord {
  id: string;
  reportNumber: string;
  reportType: string;
  clientId: string;
  location?: string | null;
  status: string;
  revisionNumber: number;
  inspectionDate: string;
  inspectorName: string;
  formState: string | null;
  reviewComments?: string | null;
  client?: { id: string; name: string };
}

interface ClientItem { id: string; name: string }

const SIGNATORY_KEYS = ["inspectedBy", "reviewedBy", "approvedBy"] as const;
const SIGNATORY_LABELS: Record<(typeof SIGNATORY_KEYS)[number], string> = {
  inspectedBy: "Inspected By",
  reviewedBy: "Reviewed By",
  approvedBy: "Approved By",
};
const SIGNATORY_KINDS: Record<(typeof SIGNATORY_KEYS)[number], RlaUploadKind> = {
  inspectedBy: "sig-inspected",
  reviewedBy: "sig-reviewed",
  approvedBy: "sig-approved",
};

function parseFormState(raw: string | null): RlaFormState {
  if (!raw) return defaultRlaFormState();
  try {
    const parsed = JSON.parse(raw) as Partial<RlaFormState>;
    const base = defaultRlaFormState();
    // Sections merge with the defaults so older reports (saved before the
    // page sections existed) load with every section enabled and empty.
    const calcParsed = parsed.remanentLifeCalculation;
    const drawings: RlaDrawing[] = Array.isArray(parsed.drawings)
      ? parsed.drawings.slice(0, 50).map((d, i) => {
          const raw = (d ?? {}) as Partial<RlaDrawing>;
          return {
            id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 64) : `d${i}`,
            heading: typeof raw.heading === "string" ? raw.heading.slice(0, 200) : "",
            caption: typeof raw.caption === "string" ? raw.caption.slice(0, 1000) : "",
            imagePath: typeof raw.imagePath === "string" && raw.imagePath.includes("/") ? raw.imagePath : null,
            enabled: raw.enabled !== false,
          };
        })
      : [defaultDrawing("d1")];
    return {
      equipmentName:
        typeof parsed.equipmentName === "string" ? parsed.equipmentName.slice(0, 200) : "",
      calc: normalizeRlaCalcInput(parsed.calc),
      photos: Array.isArray(parsed.photos)
        ? (parsed.photos as RlaPhoto[])
            .slice(0, 30)
            .map((ph, i) => {
              const raw = (ph ?? {}) as Partial<RlaPhoto>;
              const path = typeof raw.path === "string" && raw.path.includes("/") ? raw.path : "";
              return {
                id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 64) : `p${i}`,
                path,
                caption: typeof raw.caption === "string" ? raw.caption.slice(0, 1000) : "",
                enabled: raw.enabled !== false,
              };
            })
            .filter((ph) => ph.path)
        : [],
      mainImagePath: parsed.mainImagePath ?? base.mainImagePath,
      inspectedBy: { ...base.inspectedBy, ...(parsed.inspectedBy ?? {}) },
      reviewedBy: { ...base.reviewedBy, ...(parsed.reviewedBy ?? {}) },
      approvedBy: { ...base.approvedBy, ...(parsed.approvedBy ?? {}) },
      result: {
        enabled: parsed.result?.enabled !== false,
        value: typeof parsed.result?.value === "string" ? parsed.result.value : "",
      },
      observationSummary: {
        enabled: parsed.observationSummary?.enabled !== false,
        value: typeof parsed.observationSummary?.value === "string" ? parsed.observationSummary.value : "",
      },
      remanentLifeSummary: {
        enabled: parsed.remanentLifeSummary?.enabled !== false,
      },
      remanentLifeCalculation: {
        enabled: calcParsed?.enabled !== false,
        subs: Object.fromEntries(
          RLA_CALC_KEYS.map((k) => [k, { enabled: calcParsed?.subs?.[k]?.enabled !== false }]),
        ) as Record<RlaCalcKey, { enabled: boolean }>,
      },
      drawings: renumberRlaDrawings(drawings),
    };
  } catch {
    return defaultRlaFormState();
  }
}

/** Small − control beside every optional RLA section heading. Removing a
    section only clears its `enabled` flag — entered data is preserved and
    the section can be restored from the "Removed sections" panel. Excluded
    sections never appear in the exported PDF. */
function RemoveSectionButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 w-7 shrink-0 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
      title={`Remove "${label}" from the report — its content is kept and can be restored`}
      aria-label={`Remove section ${label}`}
      onClick={onClick}
    >
      <Minus className="h-4 w-4" />
    </Button>
  );
}

// ─── Calculation display helpers (page 4) ──────────────────────────────
// The breakdown table prints the symbolic formula, the substitution with the
// real inputs and the result for every step, so an inspector can verify each
// number — the same table the PDF renders from the same engine output.

function CalcStepsTable({
  steps,
}: {
  steps: Array<{ label: string; formula: string; substitution: string; value: number | null; unit: string; reference: string }>;
}) {
  if (!steps.length) return null;
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[640px] border-collapse text-xs">
        <thead>
          <tr className="bg-zinc-100 text-left">
            <th className="border border-zinc-300 px-2 py-1.5">Step</th>
            <th className="border border-zinc-300 px-2 py-1.5">Formula</th>
            <th className="border border-zinc-300 px-2 py-1.5">Substitution</th>
            <th className="border border-zinc-300 px-2 py-1.5 text-right">Value</th>
            <th className="border border-zinc-300 px-2 py-1.5">Reference</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((st, i) => (
            <tr key={i} className={st.value !== null && st.value !== undefined ? "" : "text-zinc-500"}>
              <td className="border border-zinc-300 px-2 py-1.5 font-medium">{st.label}</td>
              <td className="border border-zinc-300 px-2 py-1.5 font-mono text-[11px]">{st.formula}</td>
              <td className="border border-zinc-300 px-2 py-1.5 font-mono text-[11px]">{st.substitution}</td>
              <td className="border border-zinc-300 px-2 py-1.5 text-right font-semibold tabular-nums whitespace-nowrap">
                {fmt(st.value)} <span className="font-normal text-zinc-500">{st.unit}</span>
              </td>
              <td className="border border-zinc-300 px-2 py-1.5 text-zinc-600">{st.reference}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NumField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs">{label}</Label>
      <Input
        inputMode="decimal"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const READING_FIELDS: Array<{ key: "tInitial" | "tPrevious" | "tActual" | "intervalLt" | "intervalSt"; label: string }> = [
  { key: "tInitial", label: "t initial (mm)" },
  { key: "tPrevious", label: "t previous (mm)" },
  { key: "tActual", label: "t actual (mm)" },
  { key: "intervalLt", label: "Interval LT (yr)" },
  { key: "intervalSt", label: "Interval ST (yr)" },
];

function ReadingsGrid({
  readings,
  onChange,
  disabled,
}: {
  readings: { tInitial: string; tPrevious: string; tActual: string; intervalLt: string; intervalSt: string };
  onChange: (patch: Partial<typeof readings>) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
      {READING_FIELDS.map((f) => (
        <NumField
          key={f.key}
          label={f.label}
          value={readings[f.key]}
          disabled={disabled}
          onChange={(v) => onChange({ [f.key]: v })}
        />
      ))}
    </div>
  );
}

function RatesSummary({
  result,
}: {
  result: { rateLt: number | null; rateSt: number | null; rate: number | null; remainingLife: number | null; halfLife: number | null };
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {[
        { l: "CR long-term", v: result.rateLt, u: "mm/yr" },
        { l: "CR short-term", v: result.rateSt, u: "mm/yr" },
        { l: "CR governing", v: result.rate, u: "mm/yr" },
        { l: "Full remaining life", v: result.remainingLife, u: "yr" },
        { l: "½ remaining life", v: result.halfLife, u: "yr" },
      ].map((it) => (
        <div key={it.l} className="rounded-md border bg-zinc-50 px-2.5 py-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{it.l}</p>
          <p className="text-sm font-bold tabular-nums">{fmt(it.v, 4)} <span className="text-[10px] font-normal text-zinc-500">{it.u}</span></p>
        </div>
      ))}
    </div>
  );
}

export function RlaReportFormView() {
  const { selectedRlaReportId, openRlaReport, setView, goToMyDashboard, refresh } = useAppStore();
  const [report, setReport] = useState<RlaReportRecord | null>(null);
  const [state, setState] = useState<RlaFormState>(defaultRlaFormState());
  const [clients, setClients] = useState<ClientItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [imgBust, setImgBust] = useState(0);
  // ── Wizard navigation — page-by-page editing, the same workflow as the
  // Piping / Vessel / Tank forms: one page visible at a time, circular
  // progress indicator on top, Previous / Save & Next at the bottom. Pages
  // 1-4 are fixed; page 5 onwards is one page per drawing.
  const [step, setStep] = useState(1);
  const [drawingBusy, setDrawingBusy] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);

  // Step-1 (new report) fields
  const [newClientId, setNewClientId] = useState("");
  const [newReportNumber, setNewReportNumber] = useState("");
  const [newLocation, setNewLocation] = useState("");
  const [newInspectorName, setNewInspectorName] = useState("");
  const [creating, setCreating] = useState(false);

  const mainFileRef = useRef<HTMLInputElement | null>(null);
  const sigFileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const loadReport = useCallback(async (id: string) => {
    setLoading(true);
    setError("");
    try {
      const rec = await apiFetch<RlaReportRecord>(`/api/rla/${id}`);
      setReport(rec);
      setState(parseFormState(rec.formState));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the RLA report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void apiFetch<{ items: ClientItem[] }>("/api/clients")
      .then((r) => setClients(r.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (selectedRlaReportId) void loadReport(selectedRlaReportId);
  }, [selectedRlaReportId, loadReport]);

  async function createReport() {
    setError("");
    if (!newClientId || !newReportNumber.trim() || !newLocation.trim()) {
      setError("Client, report number and location are required.");
      return;
    }
    setCreating(true);
    try {
      const created = await apiFetch<RlaReportRecord>("/api/rla", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportType: "RLA_FIRST_PAGE",
          clientId: newClientId,
          reportNumber: newReportNumber.trim(),
          location: newLocation.trim(),
          inspectorName: newInspectorName.trim(),
        }),
      });
      toast.success(`RLA report ${created.reportNumber} created`);
      setNewClientId(""); setNewReportNumber(""); setNewLocation("");
      refresh();
      await loadReport(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the RLA report.");
    } finally {
      setCreating(false);
    }
  }

  function patchSignatory(key: (typeof SIGNATORY_KEYS)[number], patch: Partial<RlaSignatory>) {
    setState((s) => ({ ...s, [key]: { ...s[key], ...patch } }));
  }

  async function uploadImage(kind: RlaUploadKind, file: File) {
    if (!report) return;
    setUploading(kind);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      const res = await apiFetch<{ ok: boolean; formState: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      setState(parseFormState(res.formState));
      setImgBust((b) => b + 1);
      toast.success(kind === "main" ? "Main image uploaded" : "Signature uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(null);
    }
  }

  async function removeImage(kind: RlaUploadKind) {
    if (!report) return;
    setUploading(kind);
    setError("");
    try {
      const res = await apiFetch<{ ok: boolean; formState: string }>(
        `/api/rla/${report.id}/upload?kind=${kind}`,
        { method: "DELETE" },
      );
      setState(parseFormState(res.formState));
      setImgBust((b) => b + 1);
      toast.success("Image removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the image.");
    } finally {
      setUploading(null);
    }
  }

  async function saveAll(thenPreview = false, override?: RlaFormState): Promise<boolean> {
    if (!report) return false;
    setSaving(true);
    setError("");
    try {
      const updated = await apiFetch<RlaReportRecord>(`/api/rla/${report.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inspectorName: report.inspectorName,
          location: report.location ?? "",
          // override lets same-tick state changes (e.g. addDrawing) persist
          // the NEW array instead of the render-time closure snapshot.
          formState: override ?? state,
        }),
      });
      // The PUT response does not include the client relation — keep the
      // loaded one so the header keeps showing the client name after a save.
      setReport({ ...updated, client: report.client ?? updated.client });
      setState(parseFormState(updated.formState));
      refresh();
      toast.success("RLA report saved");
      if (thenPreview) openRlaReport(report.id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the RLA report.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  // ── Wizard navigation — Save & Next persists the CURRENT page's data
  // before moving forward; Previous saves before going back. Nothing is
  // lost when navigating, refreshing or reopening the draft because every
  // move round-trips through the server.
  async function proceedToNext() {
    if (step >= lastStep) return;
    const ok = await saveAll();
    if (!ok) return; // stay on the page when the save failed
    setStep(step + 1);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function goPrevious() {
    if (step <= 1) return;
    void saveAll(); // persist before navigating back
    setStep(step - 1);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ── Drawing pages (5 onwards) — handlers are keyed by the drawing's
  // stable id, so removing/renumbering never re-points an edit at the
  // wrong entry. ──
  function updateDrawing(id: string, patch: Partial<RlaDrawing>) {
    setState((s) => ({
      ...s,
      drawings: s.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    }));
  }

  async function addDrawing() {
    if (!report || !editable) return;
    const seq = state.drawings.length + 1;
    // (wizard page numbering: 5 fixed pages + one per drawing)
    const entry: RlaDrawing = {
      id: `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
      heading: `Drawing ${seq}`,
      caption: "",
      imagePath: null,
      enabled: true,
    };
    const nextDrawings = [...state.drawings, entry];
    setState((s) => ({ ...s, drawings: nextDrawings }));
    setStep(5 + seq); // the new page becomes the wizard's last step
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
    // Persist the NEW array explicitly — the plain saveAll would send the
    // render-time closure snapshot without the appended drawing.
    await saveAll(false, { ...state, drawings: nextDrawings });
    toast.success(`Drawing ${seq} page added`);
  }

  /** Excluding a drawing keeps its data and file; the drawing's wizard page
      disappears and auto-named headings that follow are renumbered (custom
      headings are never touched). */
  function removeDrawing(id: string) {
    setState((s) => ({
      ...s,
      drawings: renumberRlaDrawings(
        s.drawings.map((d) => (d.id === id ? { ...d, enabled: false } : d)),
      ),
    }));
  }

  function restoreDrawing(id: string) {
    setState((s) => ({
      ...s,
      drawings: renumberRlaDrawings(
        s.drawings.map((d) => (d.id === id ? { ...d, enabled: true } : d)),
      ),
    }));
  }

  async function uploadDrawingImage(id: string, file: File) {
    if (!report) return;
    const drawing = state.drawings.find((d) => d.id === id);
    if (!drawing) return;
    setDrawingBusy(id);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "drawing");
      // Replace semantics: the previous stored file is deleted server-side.
      if (drawing.imagePath) form.append("replacePath", drawing.imagePath);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      updateDrawing(id, { imagePath: res.path });
      setImgBust((b) => b + 1);
      toast.success("Drawing uploaded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drawing upload failed.");
    } finally {
      setDrawingBusy(null);
    }
  }

  async function clearDrawingImage(id: string) {
    if (!report) return;
    const drawing = state.drawings.find((d) => d.id === id);
    if (!drawing) return;
    setDrawingBusy(id);
    try {
      if (drawing.imagePath) {
        await apiFetch(
          `/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}`,
          { method: "DELETE" },
        );
      }
      updateDrawing(id, { imagePath: null });
      toast.success("Drawing removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the drawing.");
    } finally {
      setDrawingBusy(null);
    }
  }

  // ── RLA calculation wiring ──
  // The engine is pure and runs live on every keystroke (client + PDF share
  // the exact same code path — the report can never disagree with the
  // editor). Incomplete inputs surface as validation messages, never as
  // assumed numbers.
  const calcResult = useMemo(
    () => computeRla(state.calc, report?.inspectionDate ?? ""),
    [state.calc, report?.inspectionDate],
  );

  function patchCalc(patch: Partial<RlaCalcInput>) {
    setState((s0) => ({ ...s0, calc: { ...s0.calc, ...patch } }));
  }

  function patchCalcReadings(key: "readingsShell" | "readingsDish", patch: Partial<RlaCalcInput["readingsShell"]>) {
    setState((s0) => ({ ...s0, calc: { ...s0.calc, [key]: { ...s0.calc[key], ...patch } } }));
  }

  function patchNozzle(id: string, patch: Partial<RlaNozzleInput>) {
    setState((s0) => ({
      ...s0,
      calc: { ...s0.calc, nozzles: s0.calc.nozzles.map((n) => (n.id === id ? { ...n, ...patch } : n)) },
    }));
  }

  function patchNozzleReadings(id: string, patch: Partial<RlaNozzleInput["readings"]>) {
    setState((s0) => ({
      ...s0,
      calc: {
        ...s0.calc,
        nozzles: s0.calc.nozzles.map((n) =>
          n.id === id ? { ...n, readings: { ...n.readings, ...patch } } : n,
        ),
      },
    }));
  }

  async function addNozzle() {
    if (!report || !editable) return;
    const entry: RlaNozzleInput = {
      id: `n${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
      label: `N${state.calc.nozzles.length + 1}`,
      odMm: "",
      designThickness: "",
      tb3: "",
      tb2: "0",
      readings: { tInitial: "", tPrevious: "", tActual: "", intervalLt: "", intervalSt: "" },
    };
    const next = [...state.calc.nozzles, entry];
    setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
    await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
  }

  async function removeNozzle(id: string) {
    const next = state.calc.nozzles.filter((n) => n.id !== id);
    setState((s0) => ({ ...s0, calc: { ...s0.calc, nozzles: next } }));
    await saveAll(false, { ...state, calc: { ...state.calc, nozzles: next } });
  }

  // ── Inspection photographs (page 5) — add / replace / remove / caption /
  // reorder. Files upload through the photo kind (pass-through store); the
  // entry metadata persists with formState like the drawings. ──
  async function uploadPhoto(photo: RlaPhoto | null, file: File) {
    if (!report) return;
    const busyKey = photo?.id ?? "new";
    setPhotoBusy(busyKey);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "photo");
      if (photo?.path) form.append("replacePath", photo.path);
      const res = await apiFetch<{ ok: boolean; path: string }>(
        `/api/rla/${report.id}/upload`,
        { method: "POST", body: form },
      );
      if (photo) {
        const next = state.photos.map((ph) => (ph.id === photo.id ? { ...ph, path: res.path } : ph));
        setState((s0) => ({ ...s0, photos: next }));
        await saveAll(false, { ...state, photos: next });
      } else {
        const entry: RlaPhoto = {
          id: `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
          path: res.path,
          caption: "",
          enabled: true,
        };
        const next = [...state.photos, entry];
        setState((s0) => ({ ...s0, photos: next }));
        await saveAll(false, { ...state, photos: next });
      }
      setImgBust((b) => b + 1);
      toast.success(photo ? "Photograph replaced" : "Photograph added");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photograph upload failed.");
    } finally {
      setPhotoBusy(null);
    }
  }

  async function removePhoto(photo: RlaPhoto) {
    if (!report) return;
    setPhotoBusy(photo.id);
    try {
      await apiFetch(
        `/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(photo.path)}`,
        { method: "DELETE" },
      );
      const next = state.photos.filter((ph) => ph.id !== photo.id);
      setState((s0) => ({ ...s0, photos: next }));
      await saveAll(false, { ...state, photos: next });
      toast.success("Photograph removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the photograph.");
    } finally {
      setPhotoBusy(null);
    }
  }

  function movePhoto(id: string, dir: -1 | 1) {
    const idx = state.photos.findIndex((ph) => ph.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= state.photos.length) return;
    const next = [...state.photos];
    [next[idx], next[target]] = [next[target], next[idx]];
    setState((s0) => ({ ...s0, photos: next }));
    void saveAll(false, { ...state, photos: next });
  }

  // ── Table of Contents estimate (editor preview of PDF page 2) ──
  // The exported PDF computes EXACT page numbers with a two-pass layout;
  // this client-side estimate mirrors the same rules (fresh page for the
  // calculation section, one page per drawing) so the editor preview stays
  // in sync for realistic content. Sections without content stay hidden,
  // exactly like the PDF.
  function estimateToc(): Array<{ title: string; page: number }> {
    const LINES_PER_PAGE = 44; // ≈ printable height / (12pt × 1.28)
    const charsPerLine = 90;
    const estLines = (value: string): number => {
      const segs = parseRich(value);
      const text = segs ? segs.map((s) => s.t).join("") : value;
      if (!text.trim()) return 0;
      return text.split("\n").reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
    };
    const entries: Array<{ title: string; page: number }> = [];
    let pageNo = 2; // last reserved page (Table of Contents)
    let used = Number.POSITIVE_INFINITY; // forces the first section onto page 3
    const place = (lines: number): number => {
      if (used + lines > LINES_PER_PAGE) {
        pageNo += 1;
        used = 0;
      }
      used += lines;
      return pageNo;
    };
    const hasText = (v: string) => richPlainOf(v).trim() !== "";
    if (state.result.enabled && hasText(state.result.value)) {
      entries.push({ title: RLA_SECTION_TITLES.result, page: place(estLines(state.result.value) + 2) });
    }
    if (state.observationSummary.enabled && hasText(state.observationSummary.value)) {
      entries.push({ title: RLA_SECTION_TITLES.observationSummary, page: place(estLines(state.observationSummary.value) + 2) });
    }
    if (state.remanentLifeSummary.enabled) {
      entries.push({ title: RLA_SECTION_TITLES.remanentLifeSummary, page: place(3) });
    }
    const calcAny =
      state.remanentLifeCalculation.enabled ||
      RLA_CALC_KEYS.some((k) => state.remanentLifeCalculation.subs[k].enabled);
    if (calcAny) {
      // Always its own fresh page (page 4), same rule as the PDF.
      pageNo += 1;
      used = 20;
      entries.push({ title: RLA_SECTION_TITLES.remanentLifeCalculation, page: pageNo });
      // The printed calculation section occupies at least one more page of
      // tables when any component computed; drawings start after it.
      if (calcResult.shell || calcResult.dish || calcResult.nozzles.some((n) => n.tRequired !== null)) {
        pageNo += 1;
        used = 0;
      }
    }
    state.photos
      .filter((ph) => ph.enabled)
      .forEach((ph, i) => {
        pageNo += 1; // one page per photograph — mandatory
        entries.push({ title: ph.caption.trim() || `Photograph ${i + 1}`, page: pageNo });
      });
    for (const d of state.drawings) {
      if (d.enabled && d.imagePath) {
        pageNo += 1; // one page per drawing — mandatory
        entries.push({ title: d.heading.trim() || "Drawing", page: pageNo });
      }
    }
    return entries;
  }

  async function exportPdf() {
    if (!report) return;
    try {
      const res = await apiFetch<Blob>(`/api/rla/${report.id}/pdf`);
      const url = URL.createObjectURL(res);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${report.reportNumber.replace(/[^a-zA-Z0-9._-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "PDF export failed.");
    }
  }

  // ── STEP 1: create ──
  if (!report) {
    return (
      <div className="space-y-6">
        <div>
          <Button variant="ghost" size="sm" onClick={() => { setView(selectedRlaReportId ? "rla-report-detail" : "pipeline-reports"); }}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back
          </Button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">New RLA Report — First Page</h1>
          <p className="text-sm text-muted-foreground">
            Remaining Life Assessment (fifth module). The report number cannot be changed later
            without editing the report.
          </p>
        </div>
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        <Card>
          <CardHeader><CardTitle>Report identification</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Client *</Label>
              <Select value={newClientId} onValueChange={setNewClientId}>
                <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Report Number *</Label>
              <Input value={newReportNumber} onChange={(e) => setNewReportNumber(e.target.value)}
                placeholder="e.g. ATL/RLA/2026/001" />
            </div>
            <div className="space-y-1.5">
              <Label>Location / Plant / Unit *</Label>
              <Input value={newLocation} onChange={(e) => setNewLocation(e.target.value)}
                placeholder="e.g. Chennai Plant — Unit 2" />
            </div>
            <div className="space-y-1.5">
              <Label>Inspector Name</Label>
              <Input value={newInspectorName} onChange={(e) => setNewInspectorName(e.target.value)}
                placeholder="Defaults to your account name" />
            </div>
            <div className="md:col-span-2 flex justify-end">
              <Button onClick={createReport} disabled={creating}>
                {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Create &amp; Open Editor
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const editable = ["Draft", "Returned for Revision", "Changes Pending Review"].includes(report.status) || false;

  // ── Wizard pages — the PDF follows this exact structure ──
  // 1 Cover · 2 Table of Contents · 3 Result & Summary · 4 Remanent Life
  // Calculation · 5+ one page per drawing (one drawing per page). Excluded
  // drawings do not occupy a wizard page (their data stays restorable) —
  // the same way they never reach the PDF or the TOC.
  const enabledDrawings = state.drawings.filter((d) => d.enabled);
  const wizardPages = [
    ...RLA_WIZARD_FIXED_PAGES,
    ...enabledDrawings.map((d, i) => ({ num: 6 + i, label: d.heading.trim() || `Drawing ${i + 1}` })),
  ];
  // Component rows for the Remanent Life Summary (page 3 + PDF): only
  // components whose required thickness actually computed are listed.
  const summaryRows: Array<{ name: string; nominal: string; actual: string; required: string; rate: string; life: string; half: string }> = [];
  for (const c of [calcResult.shell, calcResult.dish, ...calcResult.nozzles]) {
    if (!c || c.tRequired === null) continue;
    summaryRows.push({
      name: c.name,
      nominal: c.tInitial !== null ? fmt(c.tInitial) : "—",
      actual: fmt(c.tActual),
      required: fmt(c.tRequired),
      rate: fmt(c.rate, 4),
      life: c.remainingLife !== null ? fmt(c.remainingLife, 1) : "—",
      half: c.halfLife !== null ? fmt(c.halfLife, 1) : "—",
    });
  }
  const lastStep = wizardPages.length;
  // A removed drawing shrinks the page list — clamp the visible step so the
  // wizard never shows an empty page (step state itself is kept, so
  // restoring the drawing brings the user right back to it).
  const currentStep = Math.min(step, lastStep);

  // Sections currently excluded (enabled=false) — shown in the restore
  // panel. Removing a section never touches its saved data, so restoring
  // brings back exactly what was typed.
  const removedSections: Array<{ key: string; label: string; restore: () => void }> = [];
  if (!state.result.enabled) {
    removedSections.push({
      key: "result",
      label: RLA_SECTION_TITLES.result,
      restore: () => setState((s) => ({ ...s, result: { ...s.result, enabled: true } })),
    });
  }
  if (!state.observationSummary.enabled) {
    removedSections.push({
      key: "observationSummary",
      label: RLA_SECTION_TITLES.observationSummary,
      restore: () => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, enabled: true } })),
    });
  }
  if (!state.remanentLifeSummary.enabled) {
    removedSections.push({
      key: "remanentLifeSummary",
      label: RLA_SECTION_TITLES.remanentLifeSummary,
      restore: () => setState((s) => ({ ...s, remanentLifeSummary: { enabled: true } })),
    });
  }
  if (!state.remanentLifeCalculation.enabled) {
    removedSections.push({
      key: "remanentLifeCalculation",
      label: RLA_SECTION_TITLES.remanentLifeCalculation,
      restore: () => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, enabled: true } })),
    });
  }
  for (const key of RLA_CALC_KEYS) {
    if (!state.remanentLifeCalculation.subs[key].enabled) {
      removedSections.push({
        key,
        label: RLA_CALC_LABELS[key],
        restore: () =>
          setState((s) => ({
            ...s,
            remanentLifeCalculation: {
              ...s.remanentLifeCalculation,
              subs: { ...s.remanentLifeCalculation.subs, [key]: { enabled: true } },
            },
          })),
      });
    }
  }
  for (const d of state.drawings) {
    if (!d.enabled) {
      removedSections.push({
        key: d.id,
        label: d.heading.trim() || "Drawing",
        restore: () => restoreDrawing(d.id),
      });
    }
  }

  // ── EDITOR ──
  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => openRlaReport(report.id)}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to preview
        </Button>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">RLA First Page — {report.reportNumber}</h1>
          <Badge variant="outline" className="border-rose-400 text-rose-700 text-[10px]">RLA</Badge>
          <Badge variant="outline" className="text-[10px]">{report.status}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Client: <span className="font-medium text-foreground">{report.client?.name ?? "—"}</span>
          {" · "}Location: <span className="font-medium text-foreground">{report.location || "—"}</span>
        </p>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {/* ─── Page indicator — circular numbered steps, same visual style and
          interaction as the Piping / Vessel / Tank report workflows:
          amber = current page, emerald ✓ = completed, grey = upcoming. ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {wizardPages.map((s) => {
          const isActive = currentStep === s.num;
          const isDone = currentStep > s.num;
          return (
            <div key={s.num} className="flex items-center gap-2">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ${
                  isActive ? "bg-amber-600 text-white" : isDone ? "bg-emerald-600 text-white" : "bg-zinc-200 text-zinc-500"
                }`}
              >
                {isDone ? "✓" : s.num}
              </div>
              <span className={`text-sm font-medium ${isActive ? "text-amber-700" : "text-muted-foreground"}`}>
                {s.label}
              </span>
              {s.num < lastStep && <span className="text-zinc-300">→</span>}
            </div>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground">
          Page {currentStep} of {lastStep} — {wizardPages[currentStep - 1]?.label ?? ""}
        </span>
      </div>

      {/* ═══ PAGE 1 — COVER ═══ */}
      {currentStep === 1 && (
      <>
      {/* ── Main image ── */}
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>Main Image (first page)</CardTitle>
          <div className="flex items-center gap-2">
            <input ref={mainFileRef} type="file" accept="image/*" className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadImage("main", f);
                e.target.value = "";
              }} />
            <Button size="sm" variant="outline" disabled={!editable || uploading === "main"}
              onClick={() => mainFileRef.current?.click()}>
              {uploading === "main" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                : state.mainImagePath ? <RefreshCcw className="mr-2 h-4 w-4" /> : <ImagePlus className="mr-2 h-4 w-4" />}
              {state.mainImagePath ? "Replace Image" : "Upload Image"}
            </Button>
            {state.mainImagePath && (
              <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                disabled={!editable || uploading === "main"} onClick={() => void removeImage("main")}>
                <Trash2 className="mr-2 h-4 w-4" /> Remove
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3"
            style={{ minHeight: 300 }}>
            {state.mainImagePath ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/rla/${report.id}/upload?kind=main&v=${imgBust}`}
                alt="RLA main image preview"
                className="max-h-[520px] max-w-full object-contain"
              />
            ) : (
              <div className="py-16 text-center text-sm text-muted-foreground">
                No image uploaded yet. Click <strong>Upload Image</strong> to choose one from your
                desktop — it is shown here immediately and placed on the first page of the PDF.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Sign-off ── */}
      <Card>
        <CardHeader><CardTitle>Sign-Off</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {SIGNATORY_KEYS.map((key) => {
            const sign = state[key];
            const kind = SIGNATORY_KINDS[key];
            return (
              <div key={key} className="rounded-md border p-3">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold">{SIGNATORY_LABELS[key]}</span>
                  {sign.signaturePath && (
                    <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px] text-red-600 hover:text-red-700"
                      disabled={!editable || uploading === kind} onClick={() => void removeImage(kind)}>
                      <X className="mr-1 h-3 w-3" /> Clear signature
                    </Button>
                  )}
                </div>
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Name</Label>
                    <Input value={sign.name} disabled={!editable || key === "reviewedBy"}
                      onChange={(e) => patchSignatory(key, { name: e.target.value })}
                      title={key === "reviewedBy" ? "Reviewed By is fixed for all Arun Tech reports" : undefined} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Designation</Label>
                    <Input value={sign.designation} disabled={!editable || key === "reviewedBy"}
                      onChange={(e) => patchSignatory(key, { designation: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Date</Label>
                    <Input type="date" value={sign.date} disabled={!editable}
                      onChange={(e) => patchSignatory(key, { date: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Signature (upload)</Label>
                    <div className="flex items-center gap-2">
                      <input ref={(el) => { sigFileRefs.current[key] = el; }} type="file" accept="image/*"
                        className="hidden" onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadImage(kind, f);
                          e.target.value = "";
                        }} />
                      <Button size="sm" variant="outline" className="h-8 text-xs"
                        disabled={!editable || uploading === kind}
                        onClick={() => sigFileRefs.current[key]?.click()}>
                        {uploading === kind ? <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          : <Upload className="mr-1 h-3 w-3" />}
                        {sign.signaturePath ? "Replace" : "Upload"}
                      </Button>
                      {sign.signaturePath && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/api/rla/${report.id}/upload?kind=${kind}&v=${imgBust}`}
                          alt="signature preview" className="h-8 max-w-[120px] object-contain" />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
      </>
      )}

      {/* ═══ PAGE 2 — TABLE OF CONTENTS (generated automatically) ═══ */}
      {currentStep === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Table of Contents</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-md border bg-white px-6 py-5">
              <p className="text-center text-base font-bold tracking-wide">TABLE OF CONTENTS</p>
              <div className="mb-3 mt-2 border-t border-zinc-400" />
              {estimateToc().length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  No sections are included in the report yet — the list builds automatically from
                  the pages you fill in.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {estimateToc().map((e, i) => (
                    <div key={`${e.title}-${i}`} className="flex items-baseline gap-2 text-sm">
                      <span className="font-semibold">{i + 1}. {e.title}</span>
                      <span className="flex-1 border-b border-dotted border-zinc-300" aria-hidden />
                      <span className="tabular-nums text-zinc-700">{e.page}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Generated automatically from the sections currently included in the report — removed
              sections and drawings disappear from this list and renumbering updates instantly.
              Page numbers are finalized exactly in the exported PDF (section names on the left,
              page numbers on the right). This page is not manually typed.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ═══ PAGE 3 — RESULT / OBSERVATION AND SUMMARY / REMANENT LIFE SUMMARY ═══ */}
      {currentStep === 3 && (
      <>
      {/* Result — large rich-text area with the shared formatting toolbar */}
      {state.result.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{RLA_SECTION_TITLES.result}</CardTitle>
            <RemoveSectionButton
              label={RLA_SECTION_TITLES.result}
              onClick={() => setState((s) => ({ ...s, result: { ...s.result, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            {editable ? (
              <RichTextArea
                value={state.result.value}
                onChange={(v) => setState((s) => ({ ...s, result: { ...s.result, value: v } }))}
                rows={10}
                defaultJustify
                placeholder="Type the result here — select text to open the formatting toolbar (bold, italic, underline, text colour, highlight, justify, undo/redo)"
              />
            ) : (
              <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.result.value} defaultJustify />
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Observation and Summary — same rich-text behaviour as Result */}
      {state.observationSummary.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{RLA_SECTION_TITLES.observationSummary}</CardTitle>
            <RemoveSectionButton
              label={RLA_SECTION_TITLES.observationSummary}
              onClick={() => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, enabled: false } }))}
            />
          </CardHeader>
          <CardContent>
            {editable ? (
              <RichTextArea
                value={state.observationSummary.value}
                onChange={(v) => setState((s) => ({ ...s, observationSummary: { ...s.observationSummary, value: v } }))}
                rows={10}
                defaultJustify
                placeholder="Type the observations and summary here — same formatting toolbar as the other reports"
              />
            ) : (
              <div className="min-h-[120px] whitespace-pre-wrap rounded-md border bg-zinc-50 px-3 py-2 text-sm">
                <RichTextDisplay value={state.observationSummary.value} defaultJustify />
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Remanent Life Summary — the component-wise summary table computed
          live from the page-4 inputs (identical engine output to the PDF);
          removable like every other RLA section */}
      {state.remanentLifeSummary.enabled ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle>{RLA_SECTION_TITLES.remanentLifeSummary}</CardTitle>
            <RemoveSectionButton
              label={RLA_SECTION_TITLES.remanentLifeSummary}
              onClick={() => setState((s) => ({ ...s, remanentLifeSummary: { enabled: false } }))}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            {summaryRows.length > 0 ? (
              <>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full min-w-[680px] border-collapse text-xs">
                    <thead>
                      <tr className="bg-zinc-100 text-left">
                        <th className="border border-zinc-300 px-2 py-1.5">Component</th>
                        <th className="border border-zinc-300 px-2 py-1.5 text-right">Nominal t (mm)</th>
                        <th className="border border-zinc-300 px-2 py-1.5 text-right">Actual t (mm)</th>
                        <th className="border border-zinc-300 px-2 py-1.5 text-right">Required t (mm)</th>
                        <th className="border border-zinc-300 px-2 py-1.5 text-right">Corrosion rate (mm/yr)</th>
                        <th className="border border-zinc-300 px-2 py-1.5 text-right">Remaining life (yr)</th>
                        <th className="border border-zinc-300 px-2 py-1.5 text-right">½ remaining life (yr)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summaryRows.map((r) => (
                        <tr key={r.name}>
                          <td className="border border-zinc-300 px-2 py-1.5 font-medium">{r.name}</td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-right tabular-nums">{r.nominal}</td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-right tabular-nums">{r.actual}</td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-right tabular-nums">{r.required}</td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-right tabular-nums">{r.rate}</td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-right tabular-nums">{r.life}</td>
                          <td className="border border-zinc-300 px-2 py-1.5 text-right tabular-nums">{r.half}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {calcResult.summary && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="rounded-md border bg-amber-50 px-3 py-2 text-xs">
                      <p className="font-semibold">Next internal / on-stream inspection (API 510, 6.5.1 — lesser of ½ RL or 10 years)</p>
                      <p className="text-sm font-bold">{calcResult.summaryExtra?.nextInternalDue ?? "—"} ({calcResult.summary.internalIntervalYears?.toFixed(1)} yr, governed by {calcResult.summary.governing})</p>
                    </div>
                    <div className="rounded-md border bg-zinc-50 px-3 py-2 text-xs">
                      <p className="font-semibold">Next external visual inspection (API 510, 6.4.1 — lesser of 5 years and the internal interval)</p>
                      <p className="text-sm font-bold">{calcResult.summaryExtra?.nextExternalDue ?? "—"} ({calcResult.summary.externalIntervalYears?.toFixed(1)} yr)</p>
                    </div>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  Required thickness excludes the corrosion allowance for the RLA (API 510 remaining-life
                  basis). The period between internal / on-stream inspections and thickness measurements
                  shall not exceed one-half the remaining life or 10 years, whichever is less (API 510,
                  11th edition, 6.5.1.1 and 6.5.1.2).
                </p>
              </>
            ) : (
              <div className="flex min-h-[120px] items-center justify-center rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 px-4 py-6 text-center">
                <p className="text-xs text-muted-foreground">
                  The summary builds automatically from the Remanent Life Calculation page (design data,
                  thickness readings and corrosion rates). Enter the calculation inputs on page 4 — no
                  placeholder data is shown.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
      </>
      )}

      {/* ═══ PAGE 4 — REMANENT LIFE CALCULATION ═══ */}
      {currentStep === 4 && (state.remanentLifeCalculation.enabled || RLA_CALC_KEYS.some((k) => state.remanentLifeCalculation.subs[k].enabled)) ? (
      <>
      {calcResult.errors.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p className="mb-1 font-semibold">The calculation is incomplete — enter the missing data (nothing is assumed):</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {calcResult.errors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        </div>
      )}
      {calcResult.warnings.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="mb-1 font-semibold">Code-limit warnings:</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {calcResult.warnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      )}

      {/* ── Design Data — equipment, vessel orientation, head geometry ── */}
      {state.remanentLifeCalculation.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle>Design Data</CardTitle>
          <RemoveSectionButton
            label={RLA_SECTION_TITLES.remanentLifeCalculation}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, enabled: false } }))}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs">Equipment name (cover page)</Label>
              <Input value={state.equipmentName} disabled={!editable}
                placeholder="e.g. CSA Horizontal Storage Tank"
                onChange={(e) => setState((s) => ({ ...s, equipmentName: e.target.value.slice(0, 200) }))} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Vessel orientation</Label>
              <Select value={state.calc.vesselOrientation} onValueChange={(v) => patchCalc({ vesselOrientation: v as RlaCalcInput["vesselOrientation"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="HORIZONTAL">Horizontal pressure vessel</SelectItem>
                  <SelectItem value="VERTICAL">Vertical pressure vessel</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Head type (dish end geometry)</Label>
              <Select value={state.calc.headType} onValueChange={(v) => patchCalc({ headType: v as RlaCalcInput["headType"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RLA_HEAD_TYPES.map((h) => (
                    <SelectItem key={h.value} value={h.value}>{h.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-zinc-500">Formulas per {calcResult.headClause} — never interchanged between geometries.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Design pressure P</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" value={state.calc.designPressure} disabled={!editable}
                  placeholder="e.g. 2" className="w-full"
                  onChange={(e) => patchCalc({ designPressure: e.target.value })} />
                <Select value={state.calc.pressureUnit} onValueChange={(v) => patchCalc({ pressureUnit: v as RlaCalcInput["pressureUnit"] })}>
                  <SelectTrigger className="w-[7.5rem] shrink-0"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <NumField label="Corrosion allowance CA (mm)" value={state.calc.corrosionAllowance} disabled={!editable}
              placeholder="e.g. 1.5" onChange={(v) => patchCalc({ corrosionAllowance: v })} />
            <NumField label="Shell inside diameter D (mm)" value={state.calc.shellDiameterMm} disabled={!editable}
              placeholder="e.g. 2500" onChange={(v) => patchCalc({ shellDiameterMm: v })} />
            <NumField label="Shell design thickness (mm)" value={state.calc.shellDesignThicknessMm} disabled={!editable}
              placeholder="e.g. 6" onChange={(v) => patchCalc({ shellDesignThicknessMm: v })} />
          </div>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 1. Allowable Stress Values ── */}
      {state.remanentLifeCalculation.subs.allowableStress.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{RLA_CALC_LABELS.allowableStress}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.allowableStress}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, allowableStress: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">Allowable stress S</Label>
              <div className="flex gap-1.5">
                <Input inputMode="decimal" value={state.calc.allowableStress} disabled={!editable}
                  placeholder="e.g. 115" onChange={(e) => patchCalc({ allowableStress: e.target.value })} />
                <Select value={state.calc.stressUnit} onValueChange={(v) => patchCalc({ stressUnit: v as RlaCalcInput["stressUnit"] })}>
                  <SelectTrigger className="w-[7.5rem] shrink-0"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {RLA_PRESSURE_UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <NumField label="Joint efficiency E (UW-12)" value={state.calc.jointEfficiency} disabled={!editable}
              placeholder="e.g. 1" onChange={(v) => patchCalc({ jointEfficiency: v })} />
            <NumField label="Shell MOC" value={state.calc.shellMoc} disabled={!editable}
              placeholder="e.g. SA 240, SS316L" onChange={(v) => patchCalc({ shellMoc: v })} />
            <NumField label="Head MOC" value={state.calc.headMoc} disabled={!editable}
              placeholder="e.g. SA 240, SS316L" onChange={(v) => patchCalc({ headMoc: v })} />
            <NumField label="Nozzle MOC" value={state.calc.nozzleMoc} disabled={!editable}
              placeholder="e.g. SA 312, TP316L" onChange={(v) => patchCalc({ nozzleMoc: v })} />
          </div>
          <p className="text-xs text-muted-foreground">
            Maximum allowable stress at design temperature per ASME Section II, Part D; joint efficiency per ASME VIII-1, UW-12.
          </p>
        </CardContent>
      </Card>
      ) : null}

      {/* ── 2. Shell Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.shellMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{RLA_CALC_LABELS.shellMinThickness}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.shellMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, shellMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          {calcResult.shell ? <CalcStepsTable steps={calcResult.shell.steps} /> : (
            <p className="text-xs text-muted-foreground">Enter the design data above to compute the shell required thickness (t = P·R / (S·E − 0.6·P), ASME VIII-1 UG-27(c)(1)).</p>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 3. Dish End Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.dishEndMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{RLA_CALC_LABELS.dishEndMinThickness}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.dishEndMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, dishEndMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <NumField label="Dish end inside diameter D (mm)" value={state.calc.dishDiameterMm} disabled={!editable}
              placeholder="e.g. 2500" onChange={(v) => patchCalc({ dishDiameterMm: v })} />
            <NumField label="Dish end design thickness (mm)" value={state.calc.dishDesignThicknessMm} disabled={!editable}
              placeholder="e.g. 6" onChange={(v) => patchCalc({ dishDesignThicknessMm: v })} />
            {(state.calc.headType === "TORI_GENERAL") && (
              <>
                <NumField label="Inside crown radius L (mm)" value={state.calc.dishCrownRadiusMm} disabled={!editable}
                  placeholder="e.g. 2500" onChange={(v) => patchCalc({ dishCrownRadiusMm: v })} />
                <NumField label="Inside knuckle radius r (mm)" value={state.calc.dishKnuckleRadiusMm} disabled={!editable}
                  placeholder="e.g. 250" onChange={(v) => patchCalc({ dishKnuckleRadiusMm: v })} />
              </>
            )}
            {(state.calc.headType === "TORI_STANDARD") && (
              <NumField label="Inside knuckle radius r (mm, ≥ 6 % L)" value={state.calc.dishKnuckleRadiusMm} disabled={!editable}
                placeholder="optional geometry check" onChange={(v) => patchCalc({ dishKnuckleRadiusMm: v })} />
            )}
            {(state.calc.headType === "ELL_GENERAL") && (
              <NumField label="Shape factor K (UG-32(d), Table 1-4.1)" value={state.calc.dishEllipsoidK} disabled={!editable}
                placeholder="e.g. 1.54 — from D / 2h" onChange={(v) => patchCalc({ dishEllipsoidK: v })} />
            )}
            {(state.calc.headType === "FLAT") && (
              <NumField label="Flat-head factor C (UG-34)" value={state.calc.dishFlatC} disabled={!editable}
                placeholder="per attachment style" onChange={(v) => patchCalc({ dishFlatC: v })} />
            )}
            {(state.calc.headType === "CONICAL") && (
              <NumField label="Half apex angle α (degrees)" value={state.calc.dishApexAngleDeg} disabled={!editable}
                placeholder="e.g. 30" onChange={(v) => patchCalc({ dishApexAngleDeg: v })} />
            )}
          </div>
          {calcResult.dish ? <CalcStepsTable steps={calcResult.dish.steps} /> : (
            <p className="text-xs text-muted-foreground">
              Enter the design data above — the formula is selected by the head type ({RLA_HEAD_LABEL[state.calc.headType]}) and never interchanged.
            </p>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 4. Nozzle Minimum Required Thickness ── */}
      {state.remanentLifeCalculation.subs.nozzleMinThickness.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{RLA_CALC_LABELS.nozzleMinThickness}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.nozzleMinThickness}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, nozzleMinThickness: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-4">
          {state.calc.nozzles.length === 0 ? (
            <p className="text-xs text-muted-foreground">No nozzles added yet — add the nozzles to assess (workbook flow: one entry per nozzle).</p>
          ) : null}
          {state.calc.nozzles.map((n, idx) => {
            const res = calcResult.nozzles.find((x) => x.id === n.id);
            return (
              <div key={n.id} className="space-y-3 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{n.label.trim() || `Nozzle ${idx + 1}`}</p>
                  {editable && (
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600 hover:text-red-700"
                      onClick={() => void removeNozzle(n.id)}>
                      <Minus className="mr-1 h-3.5 w-3.5" /> Remove
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <NumField label="Label" value={n.label} disabled={!editable} placeholder="N1 (Inlet)"
                    onChange={(v) => patchNozzle(n.id, { label: v })} />
                  <NumField label="Pipe OD (mm)" value={n.odMm} disabled={!editable} placeholder="e.g. 48.3"
                    onChange={(v) => patchNozzle(n.id, { odMm: v })} />
                  <NumField label="Design thickness (mm)" value={n.designThickness} disabled={!editable} placeholder="e.g. 3.68"
                    onChange={(v) => patchNozzle(n.id, { designThickness: v })} />
                  <NumField label="Table UG-45 t + CA — tb3 (mm)" value={n.tb3} disabled={!editable} placeholder="e.g. 3.22"
                    onChange={(v) => patchNozzle(n.id, { tb3: v })} />
                  <NumField label="External-pressure t — tb2 (mm)" value={n.tb2} disabled={!editable} placeholder="0 when not established"
                    onChange={(v) => patchNozzle(n.id, { tb2: v })} />
                </div>
                {res && <CalcStepsTable steps={res.steps} />}
              </div>
            );
          })}
          {editable && (
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => void addNozzle()}>
                <Plus className="mr-1.5 h-4 w-4" /> Add Nozzle
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 5. Shell Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.shellLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{RLA_CALC_LABELS.shellLife}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.shellLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, shellLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <ReadingsGrid readings={state.calc.readingsShell} disabled={!editable}
            onChange={(patch) => patchCalcReadings("readingsShell", patch)} />
          {calcResult.shell ? <RatesSummary result={calcResult.shell} /> : null}
          {calcResult.shell ? <CalcStepsTable steps={calcResult.shell.steps.filter((st) => st.label.includes("corrosion rate") || st.label.includes("remaining life") || st.label.includes("Remaining life") || st.label.includes("Half remaining"))} /> : null}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 6. Dish End Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.dishEndLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{RLA_CALC_LABELS.dishEndLife}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.dishEndLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, dishEndLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-3">
          <ReadingsGrid readings={state.calc.readingsDish} disabled={!editable}
            onChange={(patch) => patchCalcReadings("readingsDish", patch)} />
          {calcResult.dish ? <RatesSummary result={calcResult.dish} /> : null}
          {calcResult.dish ? <CalcStepsTable steps={calcResult.dish.steps.filter((st) => st.label.includes("corrosion rate") || st.label.includes("remaining life") || st.label.includes("Remaining life") || st.label.includes("Half remaining"))} /> : null}
        </CardContent>
      </Card>
      ) : null}

      {/* ── 7. Nozzle Remanent Life Calculation ── */}
      {state.remanentLifeCalculation.subs.nozzleLife.enabled ? (
      <Card>
        <CardHeader className="!flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{RLA_CALC_LABELS.nozzleLife}</CardTitle>
          <RemoveSectionButton label={RLA_CALC_LABELS.nozzleLife}
            onClick={() => setState((s) => ({ ...s, remanentLifeCalculation: { ...s.remanentLifeCalculation, subs: { ...s.remanentLifeCalculation.subs, nozzleLife: { enabled: false } } } }))} />
        </CardHeader>
        <CardContent className="space-y-4">
          {state.calc.nozzles.length === 0 ? (
            <p className="text-xs text-muted-foreground">No nozzles added yet — add them under the Nozzle Minimum Required Thickness Calculation section above.</p>
          ) : null}
          {state.calc.nozzles.map((n, idx) => {
            const res = calcResult.nozzles.find((x) => x.id === n.id);
            return (
              <div key={n.id} className="space-y-3 rounded-md border p-3">
                <p className="text-sm font-semibold">{n.label.trim() || `Nozzle ${idx + 1}`}</p>
                <ReadingsGrid readings={n.readings} disabled={!editable}
                  onChange={(patch) => patchNozzleReadings(n.id, patch)} />
                {res ? <RatesSummary result={res} /> : null}
              </div>
            );
          })}
        </CardContent>
      </Card>
      ) : null}
      </>
      ) : null}

      {/* ═══ PAGE 5 — INSPECTION PHOTOGRAPHS ═══ */}
      {currentStep === 5 ? (
        <Card>
          <CardHeader>
            <CardTitle>Inspection Photographs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Upload the inspection photographs with captions — every photograph prints on its own
              page at its original aspect ratio, in the order shown here. Use the arrows to arrange
              the pages; replace or remove any photograph without touching the others.
            </p>
            {state.photos.length === 0 ? (
              <div className="rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 p-8 text-center">
                <ImagePlus className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">No photographs added yet.</p>
              </div>
            ) : null}
            {state.photos.map((ph, idx) => (
              <div key={ph.id} className="space-y-3 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">Photograph {idx + 1}</p>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" className="h-7 px-2"
                      title="Move earlier in the report"
                      disabled={idx === 0 || !editable || photoBusy !== null}
                      onClick={() => movePhoto(ph.id, -1)}>↑</Button>
                    <Button size="sm" variant="outline" className="h-7 px-2"
                      title="Move later in the report"
                      disabled={idx === state.photos.length - 1 || !editable || photoBusy !== null}
                      onClick={() => movePhoto(ph.id, 1)}>↓</Button>
                  </div>
                </div>
                <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 220 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/rla/${report.id}/upload?kind=photo&path=${encodeURIComponent(ph.path)}&v=${imgBust}`}
                    alt={ph.caption || `Photograph ${idx + 1}`}
                    className="max-h-[420px] max-w-full object-contain"
                  />
                </div>
                {photoBusy === ph.id && (
                  <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working…
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label className="text-xs">Caption (printed directly below the photograph)</Label>
                  <Input value={ph.caption} disabled={!editable}
                    placeholder="e.g. General view of the shell external surface"
                    onChange={(e) =>
                      setState((s0) => ({
                        ...s0,
                        photos: s0.photos.map((p2) => (p2.id === ph.id ? { ...p2, caption: e.target.value.slice(0, 1000) } : p2)),
                      }))
                    } />
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <label className="cursor-pointer">
                    <input type="file" accept="image/*" className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void uploadPhoto(ph, f);
                        e.target.value = "";
                      }} />
                    <Button size="sm" variant="outline" disabled={!editable || photoBusy !== null} asChild>
                      <span><RefreshCcw className="mr-2 h-4 w-4" /> Replace</span>
                    </Button>
                  </label>
                  <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                    disabled={!editable || photoBusy !== null}
                    onClick={() => void removePhoto(ph)}>
                    <Trash2 className="mr-2 h-4 w-4" /> Remove
                  </Button>
                </div>
              </div>
            ))}
            {editable ? (
              <div className="flex justify-end">
                <label className="cursor-pointer">
                  <input type="file" accept="image/*" className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadPhoto(null, f);
                      e.target.value = "";
                    }} />
                  <Button size="sm" variant="outline" disabled={photoBusy === "new"} asChild>
                    <span>
                      {photoBusy === "new" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                      Add Photograph
                    </span>
                  </Button>
                </label>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* ═══ PAGES 6+ — DRAWING ATTACHMENTS (one drawing per page) ═══ */}
      {currentStep >= 6 && (() => {
        const idx = currentStep - 6;
        const drawing = enabledDrawings[idx];
        if (!drawing) return null;
        return (
          <Card>
            <CardHeader className="!flex flex-row items-center justify-between gap-2">
              <CardTitle>Page {step} — {drawing.heading.trim() || `Drawing ${idx + 1}`}</CardTitle>
              <RemoveSectionButton
                label={drawing.heading.trim() || `Drawing ${idx + 1}`}
                onClick={() => removeDrawing(drawing.id)}
              />
            </CardHeader>
            <CardContent className="space-y-4">
              {drawing.enabled === false ? (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  This drawing is excluded from the report — it will not appear in the PDF or the
                  Table of Contents. Restore it from the Removed sections panel below.
                </p>
              ) : null}
              <div className="space-y-1.5">
                <Label className="text-xs">Drawing heading (shown above the drawing)</Label>
                <Input
                  value={drawing.heading}
                  disabled={!editable}
                  placeholder="Drawing 1 — auto-numbered, editable"
                  onChange={(e) => updateDrawing(drawing.id, { heading: e.target.value })}
                />
              </div>
              {drawing.imagePath ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-center rounded-md border border-zinc-300 bg-zinc-50 p-3" style={{ minHeight: 260 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/rla/${report.id}/upload?kind=drawing&path=${encodeURIComponent(drawing.imagePath)}&v=${imgBust}`}
                      alt={drawing.heading}
                      className="max-h-[480px] max-w-full object-contain"
                    />
                  </div>
                  {drawingBusy === drawing.id && (
                    <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading…
                    </p>
                  )}
                  <div className="flex justify-center gap-2">
                    <label className="cursor-pointer">
                      <input type="file" accept="image/*" className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadDrawingImage(drawing.id, f);
                          e.target.value = "";
                        }} />
                      <Button size="sm" variant="outline" disabled={!editable || drawingBusy === drawing.id} asChild>
                        <span>
                          <RefreshCcw className="mr-2 h-4 w-4" /> Replace Drawing
                        </span>
                      </Button>
                    </label>
                    <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                      disabled={!editable || drawingBusy === drawing.id}
                      onClick={() => void clearDrawingImage(drawing.id)}>
                      <Trash2 className="mr-2 h-4 w-4" /> Remove Drawing
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  className="border-2 border-dashed border-zinc-300 rounded-md p-8 text-center cursor-pointer hover:border-amber-400 transition-colors"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0];
                    if (f && editable) void uploadDrawingImage(drawing.id, f);
                  }}
                  onClick={() => {
                    if (!editable) return;
                    const input = document.createElement("input");
                    input.type = "file";
                    input.accept = "image/*";
                    input.onchange = (e) => {
                      const t = e.target as HTMLInputElement;
                      const f = t.files?.[0];
                      if (f) void uploadDrawingImage(drawing.id, f);
                    };
                    input.click();
                  }}
                >
                  <PenTool className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Drag and drop the drawing here, or click to select it from your desktop
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    One drawing per page · original aspect ratio preserved · up to 20 MB
                  </p>
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Caption (shown directly below the drawing)</Label>
                <Input
                  value={drawing.caption}
                  disabled={!editable}
                  placeholder="e.g. Shell course arrangement with marked CML locations"
                  onChange={(e) => updateDrawing(drawing.id, { caption: e.target.value })}
                />
              </div>
              {editable && (
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={() => void addDrawing()}>
                    <Plus className="mr-1.5 h-4 w-4" /> Add Drawing
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })()}

      {/* ── Removed sections (restore) ── */}
      {removedSections.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Removed sections</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {removedSections.map((r) => (
              <Button key={r.key} variant="outline" size="sm" className="h-8 text-xs" onClick={r.restore}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Restore &ldquo;{r.label}&rdquo;
              </Button>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* ── Wizard navigation — Previous / Save & Next on every page ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        {step > 1 ? (
          <Button variant="ghost" onClick={goPrevious} disabled={saving}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" onClick={exportPdf}>
            <Download className="mr-2 h-4 w-4" /> Export PDF
          </Button>
          <Button variant="outline" onClick={() => openRlaReport(report.id)}>
            Open Preview
          </Button>
          <Button onClick={() => void saveAll(false)} disabled={saving || !editable}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving || !editable || step >= lastStep}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
