"use client";

// ─── Vacuum Box Testing (VBT) — report editor ───
// Sixth main module (alongside Piping / Vessel / Tank / Metro / RLA).
// Independent view + API; the other modules are not touched. Content model
// follows the client's reference report "Tank Vacuum Box Test Report – May
// 2025": a 3-step wizard with the same navigation pattern as the other
// families (Save & Next between steps, report created at the first save,
// everything editable afterwards).
//   Step 1 — Report Details (client / plant / report no / tank block /
//            sign-off with signature scans)
//   Step 2 — Inspection Content (Test Results, Observations, Test
//            Parameters, Tank Technical Details, Reference Standards,
//            List of Inspection Activities)
//   Step 3 — Attachments (Tank Bottom Plate Drawing, VBT Photographs,
//            Calibration Certificates) → Review Report
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarIcon,
  Save,
  Loader2,
  Plus,
  Trash2,
  Camera,
  X,
  Upload,
  FileText,
  PenTool,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RichTextArea } from "@/components/rich-text";
import { AuthImage } from "@/components/auth-image";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import {
  defaultVbtFormState,
  normalizeVbtFormState,
  newVbtRowId,
  VBT_LOCATION_OPTIONS,
  VBT_JOINT_OPTIONS,
  VBT_WELD_OPTIONS,
  VBT_VACUUM_BOX_TYPE_OPTIONS,
  VBT_TEST_MEDIUM_OPTIONS,
  VBT_ACCEPTANCE_OPTIONS,
  VBT_TYPE_OF_CONSTRUCTION_OPTIONS,
  type VbtFormState,
  type VbtJointWeldRow,
} from "@/lib/vbt-form";

interface VbtPhotoRow {
  id: string;
  fileName: string;
  category: string;
  caption: string;
}

interface VbtReportRecord {
  id: string;
  reportNumber: string;
  clientId: string;
  plantId: string | null;
  location: string | null;
  inspectionDate: string;
  status: string;
  revisionNumber: number;
  inspectorName: string;
  formState: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  photos?: VbtPhotoRow[];
}

interface ClientOption { id: string; name: string; }
interface PlantOption { id: string; name: string; location: string | null; }

// ── Select with a Custom entry: picking "Custom…" reveals a text input.
// The stored value is the typed text itself — never the word "Custom".
// ─── Calendar date picker (reuses the Metro FieldDate behaviour) ─────
// Every VBT calibration-due field opens a real calendar popover; values
// are stored as yyyy-MM-dd (the format the PDF builder already formats),
// legacy free-text values are parsed for the calendar and shown verbatim
// when they cannot be parsed, so existing data is preserved.
const VBT_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun",
  "jul", "aug", "sep", "oct", "nov", "dec"];

function parseVbtDate(value: string): Date | undefined {
  const v = (value ?? "").trim();
  if (!v) return undefined;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v); // yyyy-MM-dd
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/.exec(v); // dd.mm.yyyy
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  m = /^(\d{1,2})[.\/-]([A-Za-z]{3,})[.\/-](\d{4})$/.exec(v); // 26-May-2026
  if (m) {
    const mo = VBT_MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mo >= 0) return new Date(+m[3], mo, +m[1]);
  }
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d;
}

function toVbtIsoDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function isBareNumber(value: string): boolean {
  return /^\s*-?\d+(\.\d+)?\s*$/.test(value);
}

// Numeric-only typing: keep digits and a single decimal point (Vessel /
// Piping behaviour), so alphabetic characters and stray units can never
// be typed into measurement fields.
function sanitizeVbtNumeric(value: string): string {
  const firstDot = value.indexOf(".");
  const whole = value.slice(0, firstDot < 0 ? value.length : firstDot + 1).replace(/[^0-9]/g, "");
  const rest = firstDot < 0 ? "" : value.slice(firstDot + 1).replace(/[^0-9]/g, "");
  return whole + (firstDot < 0 ? "" : "." + rest);
}

function VbtDateField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const parsed = parseVbtDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className={`h-9 w-full justify-start text-left text-sm font-normal ${value ? "" : "text-zinc-400"}`}
        >
          <CalendarIcon className="mr-2 h-3.5 w-3.5 shrink-0 text-zinc-500" />
          {value ? (parsed ? toVbtIsoDate(parsed).split("-").reverse().join("/") : value) : "Pick a date"}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={parsed}
          defaultMonth={parsed}
          captionLayout="dropdown"
          onSelect={(d) => { onChange(d ? toVbtIsoDate(d) : ""); setOpen(false); }}
        />
        {value ? (
          <div className="flex justify-end border-t px-1 py-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-red-600"
              onClick={() => { onChange(""); setOpen(false); }}
            >
              Clear
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

// Fixed-unit numeric input (Vessel / Piping UnitSuffixInput behaviour):
// the user types just the number — the unit renders as a non-editable
// suffix inside the field whenever the value is empty or a bare number,
// so a unit can never be typed, deleted or doubled.
function VbtUnitInput({
  value,
  onChange,
  unit,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  unit: string;
  placeholder?: string;
}) {
  const showUnit = value.trim() === "" || isBareNumber(value);
  return (
    <div className="relative">
      <Input
        type="text"
        inputMode="decimal"
        className={`text-sm ${showUnit ? (unit.length > 3 ? "pr-12" : "pr-9") : ""}`}
        value={value}
        onChange={(e) => onChange(sanitizeVbtNumeric(e.target.value))}
        placeholder={placeholder}
      />
      {showUnit && (
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-muted-foreground">
          {unit}
        </span>
      )}
    </div>
  );
}

// Per-table save bar (Part 6): a Save button consistently placed ABOVE
// each table so users can persist that table without completing the
// whole report. Saves go to the existing report record.
function VbtTableSaveBar({ label, busy, onSave }: { label: string; busy: boolean; onSave: () => void }) {
  return (
    <div className="flex items-center justify-end gap-2 border-b pb-2">
      <span className="text-xs text-muted-foreground">{busy ? `Saving ${label}…` : `Save the ${label} table`}</span>
      <Button type="button" size="sm" className="h-7 bg-red-600 text-white hover:bg-red-700" disabled={busy} onClick={onSave}>
        {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
        Save
      </Button>
    </div>
  );
}

function VbtSelect({ value, onChange, options, placeholder, customLabel = "Custom / Other" }: {
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  placeholder: string;
  customLabel?: string;
}) {
  const known = options.includes(value);
  const isCustom = value.trim() !== "" && !known;
  return (
    <div className="space-y-1.5">
      <select
        className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        value={isCustom ? "__custom__" : value}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__custom__") onChange(value);
          else onChange(v);
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
        <option value="__custom__">{customLabel}</option>
      </select>
      {isCustom && (
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Type the exact value"
          className="h-8 text-sm"
        />
      )}
    </div>
  );
}

export function VbtReportFormView() {
  const {
    editingVbtReportId,
    setEditingVbtReportId,
    setView,
    openVbtReport,
    user,
  } = useAppStore();

  // ── header state ──
  const [reportNumber, setReportNumber] = useState("");
  const [clientId, setClientId] = useState("");
  const [plantId, setPlantId] = useState("");
  const [location, setLocation] = useState("");
  const [inspectionDate, setInspectionDate] = useState(new Date().toISOString().slice(0, 10));
  const [inspectorName, setInspectorName] = useState(user?.name ?? "");

  // ── content state (formState JSON) ──
  const [form, setForm] = useState<VbtFormState>(() => defaultVbtFormState());
  const [photos, setPhotos] = useState<Record<string, VbtPhotoRow[]>>({
    INSPECTION: [], CERTIFICATE: [], DRAWING: [],
    SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
  });

  // ── wizard + saves ──
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [plants, setPlants] = useState<PlantOption[]>([]);
  // Pending files chosen before the report exists are remembered and
  // uploaded automatically right after the header is first saved.
  const pendingUploads = useRef<Array<{ category: string; file: File }>>([]);

  const updateForm = useCallback((patch: Partial<VbtFormState>) => {
    setForm((f) => ({ ...f, ...patch }));
  }, []);

  // ── initial loads: clients + plants dropdowns ──
  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ items: ClientOption[] }>("/api/clients");
        setClients(res.items ?? []);
      } catch { /* dropdown stays empty */ }
    })();
  }, []);

  useEffect(() => {
    if (!clientId) { setPlants([]); return; }
    void (async () => {
      try {
        const res = await apiFetch<{ items: PlantOption[] }>(`/api/clients/${clientId}/plants`);
        setPlants(res.items ?? []);
      } catch { setPlants([]); }
    })();
  }, [clientId]);

  // ── load an existing report ──
  useEffect(() => {
    if (!editingVbtReportId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<VbtReportRecord>(`/api/vbt/${editingVbtReportId}`);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setForm(normalizeVbtFormState(r.formState ? JSON.parse(r.formState) : {}));
        const pools: Record<string, VbtPhotoRow[]> = {
          INSPECTION: [], CERTIFICATE: [], DRAWING: [],
          SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
        };
        for (const p of r.photos ?? []) {
          if (p.category in pools) {
            pools[p.category].push({ id: p.id, fileName: p.fileName, category: p.category, caption: p.caption ?? "" });
          }
        }
        setPhotos(pools);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load report");
      } finally {
        setLoading(false);
      }
    })();
  }, [editingVbtReportId]);

  // ── save the header: POST creates the report on first save, PUT updates ──
  async function saveHeader(): Promise<string | null> {
    if (!reportNumber.trim()) { toast.error("Report number is required"); return null; }
    if (!clientId) { toast.error("Client is required"); return null; }
    if (!location.trim()) { toast.error("Location / Unit details are required"); return null; }
    setSaving(true);
    try {
      let id = editingVbtReportId;
      if (!id) {
        const created = await apiFetch<VbtReportRecord>("/api/vbt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reportNumber: reportNumber.trim(),
            clientId,
            plantId: plantId || null,
            location: location.trim(),
            inspectionDate,
            inspectorName: inspectorName.trim() || user?.name || "",
            formState: form,
          }),
        });
        id = created.id;
        setEditingVbtReportId(id);
        toast.success("VBT report created");
      } else {
        await apiFetch(`/api/vbt/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reportNumber: reportNumber.trim(),
            clientId,
            plantId: plantId || null,
            location: location.trim(),
            inspectionDate,
            inspectorName: inspectorName.trim() || user?.name || "",
            formState: form,
          }),
        });
        toast.success("Saved");
      }
      // Flush uploads that were picked before the report existed.
      if (pendingUploads.current.length > 0 && id) {
        const queued = pendingUploads.current;
        pendingUploads.current = [];
        for (const u of queued) await uploadOne(u.category, u.file, id);
      }
      return id;
    } catch (e) {
      toast.error((e as Error).message ?? "Save failed");
      return null;
    } finally {
      setSaving(false);
    }
  }

  // ── per-table save (Part 6): persist the current form to the existing
  // report record without navigating — same PUT as Save Draft ──
  const [savingTable, setSavingTable] = useState<string | null>(null);
  async function saveTableNow(label: string) {
    setSavingTable(label);
    try {
      const id = editingVbtReportId ?? (await saveHeader());
      if (!id) return;
      await apiFetch(`/api/vbt/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportNumber: reportNumber.trim(),
          clientId,
          plantId: plantId || null,
          location: location.trim(),
          inspectionDate,
          inspectorName: inspectorName.trim() || user?.name || "",
          formState: form,
        }),
      });
      toast.success(`Saved — ${label}`);
    } catch (e) {
      toast.error((e as Error).message ?? "Save failed");
    } finally {
      setSavingTable(null);
    }
  }

  // ── photo helpers ──
  async function uploadOne(category: string, file: File, reportId: string): Promise<void> {
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", "");
      fd.append("category", category);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/vbt/${reportId}/photos`, {
        method: "POST",
        body: fd,
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Upload failed");
      }
      const photo = await res.json();
      setPhotos((ps) => ({
        ...ps,
        [category]: [...(ps[category] ?? []), {
          id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? "",
        }],
      }));
      toast.success(`Uploaded "${file.name}"`);
    } catch (e) {
      toast.error(`Failed to upload "${file.name}": ${(e as Error).message}`);
    }
  }

  async function handleFiles(category: string, files: FileList | File[] | null) {
    if (!files || files.length === 0) return;
    if (!editingVbtReportId) {
      // Picked before the report exists — queue for after the first save.
      for (const f of Array.from(files)) pendingUploads.current.push({ category, file: f });
      toast.info("Files will be uploaded when the report is saved.");
      return;
    }
    for (const f of Array.from(files)) await uploadOne(category, f, editingVbtReportId);
  }

  async function removePhoto(category: string, photoId: string) {
    try {
      await apiFetch(`/api/vbt/${editingVbtReportId}/photos/${photoId}`, { method: "DELETE" });
      setPhotos((ps) => ({ ...ps, [category]: (ps[category] ?? []).filter((p) => p.id !== photoId) }));
      toast.success("Removed");
    } catch (e) {
      toast.error((e as Error).message ?? "Delete failed");
    }
  }

  async function saveCaption(category: string, photoId: string, caption: string) {
    if (!editingVbtReportId || !photoId) return;
    try {
      await apiFetch(`/api/vbt/${editingVbtReportId}/photos/${photoId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caption }),
      });
    } catch { /* caption stays local on API failure */ }
  }

  // ── wizard navigation ──
  async function proceedToNext() {
    if (step === 1) {
      const id = await saveHeader();
      if (!id) return;
      setStep(2);
    } else if (step === 2) {
      const id = await saveHeader();
      if (!id) return;
      setStep(3);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-16 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading VBT report…
      </div>
    );
  }

  const stepLabel = step === 1 ? "Report Details" : step === 2 ? "Inspection Content" : "Attachments & Review";

  return (
    <div className="space-y-4">
      {/* ─── header bar: back / title / step indicator / nav ─── */}
      <div className="flex flex-wrap items-center gap-2 border-b pb-3">
        <Button variant="ghost" onClick={() => setView("pipeline-reports")}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <div className="flex-1">
          <div className="text-lg font-semibold">
            {editingVbtReportId ? "Edit Vacuum Box Testing (VBT) Report" : "New Vacuum Box Testing (VBT) Report"}
          </div>
          <div className="text-xs text-muted-foreground">
            Tank Bottom Plate Weld Inspection by Vacuum Box Testing (VBT) — follows the
            client&apos;s May 2025 reference format.
          </div>
        </div>
        <div className="text-xs text-muted-foreground">
          Step {step} of 3 — {stepLabel}
        </div>
      </div>

      {error && <div className="text-sm text-red-600">{error}</div>}

      {/* ─── step action bar (top) ─── */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        {step < 3 && (
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        )}
        {step === 3 && editingVbtReportId && (
          <Button onClick={() => openVbtReport(editingVbtReportId)}>
            <FileText className="mr-2 h-4 w-4" /> Review Report
          </Button>
        )}
      </div>

      {step === 1 && renderStep1()}
      {step === 2 && renderStep2()}
      {step === 3 && renderStep3()}

      {/* ─── step navigation (bottom) ─── */}
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        {step > 1 && (
          <Button variant="ghost" onClick={() => setStep(step - 1)}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
        )}
        <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save Draft
        </Button>
        {step < 3 && (
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Save &amp; Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        )}
        {step === 3 && editingVbtReportId && (
          <Button onClick={() => openVbtReport(editingVbtReportId)}>
            <FileText className="mr-2 h-4 w-4" /> Review Report
          </Button>
        )}
      </div>
    </div>
  );

  // ═══ STEP 1 — REPORT DETAILS ═══
  function renderStep1() {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="space-y-2">
              <Label>Client *</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={clientId}
                onChange={(e) => { setClientId(e.target.value); setPlantId(""); }}
              >
                <option value="">Select client</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Plant / Site</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={plantId}
                onChange={(e) => setPlantId(e.target.value)}
              >
                <option value="">Select plant</option>
                {plants.map((p) => <option key={p.id} value={p.id}>{p.name}{p.location ? ` · ${p.location}` : ""}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Location / Unit details *</Label>
              <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Visakhapatnam" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Report No. *</Label>
              <Input value={reportNumber} onChange={(e) => setReportNumber(e.target.value)} placeholder="e.g. ATL/VBT/CIL-VZG/MAY-2025/01" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspection Date</Label>
              <Input type="date" value={inspectionDate} onChange={(e) => setInspectionDate(e.target.value)} className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspector Name</Label>
              <Input value={inspectorName} onChange={(e) => setInspectorName(e.target.value)} placeholder="e.g. Akhil" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tank Block (cover page + every report page header)</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="space-y-2">
              <Label>Equipment / Tank Name</Label>
              <Input value={form.tankName} onChange={(e) => updateForm({ tankName: e.target.value })} placeholder="e.g. PHOSPHORIC ACID STORAGE TANK" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Tank No.</Label>
              <Input value={form.tankNo} onChange={(e) => updateForm({ tankNo: e.target.value })} placeholder="e.g. FB-1921 A" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Unit</Label>
              <Input value={form.unit} onChange={(e) => updateForm({ unit: e.target.value })} placeholder="e.g. VPT" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sign-Off (cover page table)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {([
                { key: "signPrepared" as const, label: "Prepared By", cat: "SIGN_PREPARED" },
                { key: "signReviewed" as const, label: "Reviewed By", cat: "SIGN_REVIEWED" },
                { key: "signApproved" as const, label: "Approved By", cat: "SIGN_APPROVED" },
              ]).map((s) => {
                const sig = form[s.key];
                const sigPhoto = (photos[s.cat] ?? [])[0];
                return (
                  <div key={s.key} className="space-y-2 rounded-md border p-3">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm font-semibold">{s.label}</Label>
                      <label className="cursor-pointer">
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => { void handleFiles(s.cat, e.target.files); e.target.value = ""; }}
                        />
                        <Button size="sm" variant="outline" asChild>
                          <span><PenTool className="mr-1.5 h-3.5 w-3.5" />{sigPhoto ? "Replace" : "Upload"} Signature</span>
                        </Button>
                      </label>
                    </div>
                    {sigPhoto && (
                      <div className="flex items-center gap-2">
                        <div className="relative h-10 w-32 rounded border bg-zinc-50">
                          <AuthImage
                            src={`/api/vbt/${editingVbtReportId}/photos/${sigPhoto.id}`}
                            alt="Signature"
                            className="h-full w-full object-contain"
                          />
                        </div>
                        <button
                          onClick={() => void removePhoto(s.cat, sigPhoto.id)}
                          className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                          title="Remove signature"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label className="text-xs">Name</Label>
                      <Input
                        value={sig.name}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, name: e.target.value } } as Partial<VbtFormState>)}
                        placeholder="e.g. Akhil"
                        className="text-sm"
                      />
                      <Label className="text-xs">Designation</Label>
                      <Input
                        value={sig.designation}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, designation: e.target.value } } as Partial<VbtFormState>)}
                        placeholder="e.g. NDT Technician"
                        className="text-sm"
                      />
                      <Label className="text-xs">Date</Label>
                      <Input
                        value={sig.date}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, date: e.target.value } } as Partial<VbtFormState>)}
                        placeholder="e.g. 19 May 2025"
                        className="text-sm"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ═══ STEP 2 — INSPECTION CONTENT ═══
  function renderStep2() {
    // Part 4 — permanently fixed units for the measurement fields.
    const VBT_TECH_UNIT = {
      tankDiameter: "m",
      tankHeight: "m",
      capacity: "m³",
      bottomPlateThickness: "mm",
      totalLengthOfWeldsFlat: "m",
      totalLengthOfWeldsCorner: "m",
    } as const;
    const techLabels: Array<[string, keyof VbtFormState["technical"]]> = [
      ["Item", "item"],
      ["Tank No", "tankNo"],
      ["Tank Description", "tankDescription"],
      ["Tank Diameter", "tankDiameter"],
      ["Tank Height", "tankHeight"],
      ["Capacity", "capacity"],
      ["Material", "material"],
      ["Bottom Plate Thickness", "bottomPlateThickness"],
      ["No. of Annular Plates", "noOfAnnularPlates"],
      ["No. of Sketch Plates", "noOfSketchPlates"],
      ["No. of Welds for Flat Test", "noOfWeldsForFlatTest"],
      ["Total Length of Welds-Flat", "totalLengthOfWeldsFlat"],
      ["Total Length of Welds-Corner", "totalLengthOfWeldsCorner"],
    ];
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Test Results</CardTitle>
          </CardHeader>
          <CardContent>
            <RichTextArea
              rows={5}
              value={form.results}
              onChange={(v) => updateForm({ results: v })}
              defaultJustify
              placeholder="Describe the vacuum box test outcome — full coverage, leak observations, acceptance per the applicable code…"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Observations</CardTitle>
          </CardHeader>
          <CardContent>
            <RichTextArea
              rows={4}
              value={form.observations}
              onChange={(v) => updateForm({ observations: v })}
              defaultJustify
              placeholder="Observations made during the vacuum box test…"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Test Parameters</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <VbtTableSaveBar label="Test Parameters" busy={savingTable === "Test Parameters"} onSave={() => saveTableNow("Test Parameters")} />
            {/* Test Locations — joint/weld rows (grouped in the PDF exactly
                like the reference: contiguous rows sharing a location print
                as one grouped row). */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-semibold">Test Locations — Type of Joint / Type of Weld</Label>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => updateForm({
                    jointWeldRows: [...form.jointWeldRows, { id: newVbtRowId(), location: "", joint: "", weld: "" } as VbtJointWeldRow],
                  })}
                >
                  <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Row
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-sm">
                  <thead>
                    <tr className="bg-muted/40">
                      <th className="border px-2 py-1.5 text-left font-semibold">Test Location</th>
                      <th className="border px-2 py-1.5 text-left font-semibold">Type of Joint</th>
                      <th className="border px-2 py-1.5 text-left font-semibold">Type of Weld</th>
                      <th className="border px-2 py-1.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.jointWeldRows.map((row) => (
                      <tr key={row.id}>
                        <td className="border px-2 py-1">
                          <VbtSelect
                            value={row.location}
                            options={VBT_LOCATION_OPTIONS}
                            placeholder="Select location"
                            onChange={(v) => updateForm({
                              jointWeldRows: form.jointWeldRows.map((r) => r.id === row.id ? { ...r, location: v } : r),
                            })}
                          />
                        </td>
                        <td className="border px-2 py-1">
                          <VbtSelect
                            value={row.joint}
                            options={VBT_JOINT_OPTIONS}
                            placeholder="Select joint"
                            onChange={(v) => updateForm({
                              jointWeldRows: form.jointWeldRows.map((r) => r.id === row.id ? { ...r, joint: v } : r),
                            })}
                          />
                        </td>
                        <td className="border px-2 py-1">
                          <VbtSelect
                            value={row.weld}
                            options={VBT_WELD_OPTIONS}
                            placeholder="Select weld"
                            onChange={(v) => updateForm({
                              jointWeldRows: form.jointWeldRows.map((r) => r.id === row.id ? { ...r, weld: v } : r),
                            })}
                          />
                        </td>
                        <td className="border px-2 py-1 text-center">
                          <button
                            onClick={() => updateForm({ jointWeldRows: form.jointWeldRows.filter((r) => r.id !== row.id) })}
                            className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                            title="Remove row"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {form.jointWeldRows.length === 0 && (
                      <tr><td colSpan={4} className="border px-2 py-3 text-center text-xs text-muted-foreground">No test-location rows yet — add one row per joint/weld combination.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Fixed parameter rows — same labels and order as the
                reference's Test Parameters table. */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Type of Vacuum Box Used</Label>
                <VbtSelect value={form.typeOfVacuumBoxUsed} options={VBT_VACUUM_BOX_TYPE_OPTIONS} placeholder="e.g. Flat Type" onChange={(v) => updateForm({ typeOfVacuumBoxUsed: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Test Pressure</Label>
                <Input value={form.testPressure} onChange={(e) => updateForm({ testPressure: e.target.value })} placeholder='e.g. 15" Mercury Column' className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Test Medium</Label>
                <VbtSelect value={form.testMedium} options={VBT_TEST_MEDIUM_OPTIONS} placeholder="e.g. Detergent Liquid" onChange={(v) => updateForm({ testMedium: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Test Surface Temperature (ºC)</Label>
                <VbtUnitInput unit="ºC" value={form.testSurfaceTemperature} onChange={(v) => updateForm({ testSurfaceTemperature: v })} placeholder="e.g. 21" />
              </div>
              <div className="space-y-1.5">
                <Label>Duration of Test (Hours)</Label>
                <Input value={form.durationOfTest} onChange={(e) => updateForm({ durationOfTest: e.target.value })} placeholder="e.g. 04 Hours" className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box - Flat — Sl.No.</Label>
                <Input value={form.vacuumBoxFlatSerial} onChange={(e) => updateForm({ vacuumBoxFlatSerial: e.target.value })} placeholder="Serial number" className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box – Flat, Calibration Due</Label>
                <VbtDateField value={form.vacuumBoxFlatCalDue} onChange={(v) => updateForm({ vacuumBoxFlatCalDue: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box - Corner — Sl.No.</Label>
                <Input value={form.vacuumBoxCornerSerial} onChange={(e) => updateForm({ vacuumBoxCornerSerial: e.target.value })} placeholder="Serial number" className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Vacuum Box – Corner, Calibration Due</Label>
                <VbtDateField value={form.vacuumBoxCornerCalDue} onChange={(v) => updateForm({ vacuumBoxCornerCalDue: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Pressure Gauge Serial No.</Label>
                <Input value={form.pressureGaugeSerialNo} onChange={(e) => updateForm({ pressureGaugeSerialNo: e.target.value })} placeholder="e.g. 700215" className="text-sm" />
              </div>
              <div className="space-y-1.5">
                <Label>Pressure Gauge Calibration Due.</Label>
                <VbtDateField value={form.pressureGaugeCalDue} onChange={(v) => updateForm({ pressureGaugeCalDue: v })} />
              </div>
              <div className="space-y-1.5">
                <Label>Acceptance Criteria</Label>
                <VbtSelect value={form.acceptanceCriteria} options={VBT_ACCEPTANCE_OPTIONS} placeholder="e.g. No Bubbles accepted" onChange={(v) => updateForm({ acceptanceCriteria: v })} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">4. Tank Technical Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <VbtTableSaveBar label="Tank Technical Details" busy={savingTable === "Tank Technical Details"} onSave={() => saveTableNow("Tank Technical Details")} />
          </CardContent>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {techLabels.map(([label, key]) => {
              // Fixed units (Part 4) — permanently displayed, numeric-only
              // typing; every other field keeps its plain input.
              const unit = VBT_TECH_UNIT[key as keyof typeof VBT_TECH_UNIT];
              return (
                <div key={key} className="space-y-1.5">
                  <Label>{label}</Label>
                  {unit ? (
                    <VbtUnitInput
                      unit={unit}
                      value={form.technical[key]}
                      onChange={(v) => updateForm({ technical: { ...form.technical, [key]: v } })}
                    />
                  ) : (
                    <Input
                      value={form.technical[key]}
                      onChange={(e) => updateForm({ technical: { ...form.technical, [key]: e.target.value } })}
                      placeholder=""
                      className="text-sm"
                    />
                  )}
                </div>
              );
            })}
            <div className="space-y-1.5">
              <Label>Type of Construction</Label>
              <VbtSelect
                value={form.technical.typeOfConstruction}
                options={VBT_TYPE_OF_CONSTRUCTION_OPTIONS}
                placeholder="e.g. Above Ground - Vertical Type"
                onChange={(v) => updateForm({ technical: { ...form.technical, typeOfConstruction: v } })}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">5. Reference Standards</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <VbtTableSaveBar label="Reference Standards" busy={savingTable === "Reference Standards"} onSave={() => saveTableNow("Reference Standards")} />
            <p className="text-xs text-muted-foreground">The following documents shall be referred to in conjunction with this procedure:</p>
            {form.standards.map((s) => (
              <div key={s.id} className="flex items-start gap-2">
                <Input
                  value={s.code}
                  onChange={(e) => updateForm({ standards: form.standards.map((x) => x.id === s.id ? { ...x, code: e.target.value } : x) })}
                  placeholder="Standard (e.g. ASME V)"
                  className="h-8 w-40 text-sm"
                />
                <Input
                  value={s.description}
                  onChange={(e) => updateForm({ standards: form.standards.map((x) => x.id === s.id ? { ...x, description: e.target.value } : x) })}
                  placeholder="Description"
                  className="h-8 flex-1 text-sm"
                />
                <button
                  onClick={() => updateForm({ standards: form.standards.filter((x) => x.id !== s.id) })}
                  className="mt-0.5 rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                  title="Remove standard"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => updateForm({ standards: [...form.standards, { id: newVbtRowId(), code: "", description: "" }] })}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Standard
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">6. List of Inspection Activities</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <VbtTableSaveBar label="Inspection Activities" busy={savingTable === "Inspection Activities"} onSave={() => saveTableNow("Inspection Activities")} />
            <p className="text-xs text-muted-foreground">The Inspection details are given below</p>
            {form.activities.map((a) => (
              <div key={a.id} className="flex items-center gap-2">
                <span className="text-sm">•</span>
                <Input
                  value={a.label}
                  onChange={(e) => updateForm({ activities: form.activities.map((x) => x.id === a.id ? { ...x, label: e.target.value } : x) })}
                  placeholder="Activity"
                  className="h-8 flex-1 text-sm"
                />
                <button
                  onClick={() => updateForm({ activities: form.activities.filter((x) => x.id !== a.id) })}
                  className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                  title="Remove activity"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={() => updateForm({ activities: [...form.activities, { id: newVbtRowId(), label: "" }] })}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Activity
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ═══ STEP 3 — ATTACHMENTS & REVIEW ═══
  function renderStep3() {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">7. Tank Bottom Plate Drawing</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">Upload the tank bottom plate drawing — printed full-width with its aspect ratio preserved.</p>
              <label className="cursor-pointer">
                <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
                  onChange={(e) => { void handleFiles("DRAWING", e.target.files); e.target.value = ""; }} />
                <Button size="sm" asChild>
                  <span><Upload className="mr-2 h-4 w-4" />{(photos.DRAWING ?? []).length > 0 ? "Add Drawing" : "Upload Drawing"}</span>
                </Button>
              </label>
            </div>
            {(photos.DRAWING ?? []).length > 0 ? (
              <div className="space-y-3">
                {(photos.DRAWING ?? []).map((p, idx) => (
                  <div key={p.id} className="relative inline-block w-full">
                    <div className="flex items-center justify-center max-h-[420px] overflow-hidden rounded border bg-zinc-50">
                      <AuthImage
                        src={`/api/vbt/${editingVbtReportId}/photos/${p.id}`}
                        alt={p.caption || `Drawing ${idx + 1}`}
                        className="max-h-[420px] w-auto max-w-full object-contain"
                      />
                    </div>
                    <button
                      onClick={() => void removePhoto("DRAWING", p.id)}
                      className="absolute top-2 right-2 rounded-full bg-red-600 p-1.5 text-white hover:bg-red-700"
                      title="Remove drawing"
                    >
                      <X className="h-4 w-4" />
                    </button>
                    <div className="mt-1.5 flex items-center gap-2">
                      <span className="shrink-0 text-xs font-semibold text-zinc-600">Drawing {idx + 1}</span>
                      <Input
                        type="text"
                        className="h-7 text-xs"
                        value={p.caption}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPhotos((ps) => ({
                            ...ps,
                            DRAWING: (ps.DRAWING ?? []).map((x) => x.id === p.id ? { ...x, caption: v } : x),
                          }));
                        }}
                        onBlur={() => void saveCaption("DRAWING", p.id, p.caption)}
                        placeholder={`Drawing ${idx + 1} — caption (optional)`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                <Upload className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
                The drawing will appear here after upload.
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">8. Vacuum Box Test Photographs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">JPEG, PNG, WebP, GIF — max 10 MB each. Printed in a 2×3 grid, aspect ratio preserved.</p>
              <label className="cursor-pointer">
                <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
                  onChange={(e) => { void handleFiles("INSPECTION", e.target.files); e.target.value = ""; }} />
                <Button size="sm" asChild>
                  <span><Camera className="mr-2 h-4 w-4" /> Upload Photos</span>
                </Button>
              </label>
            </div>
            {(photos.INSPECTION ?? []).length > 0 ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {(photos.INSPECTION ?? []).map((p) => (
                  <div key={p.id} className="rounded-md border">
                    <div className="relative aspect-video bg-zinc-100">
                      <AuthImage
                        src={`/api/vbt/${editingVbtReportId}/photos/${p.id}`}
                        alt={p.caption || p.fileName}
                        className="h-full w-full object-cover"
                      />
                      <button
                        onClick={() => void removePhoto("INSPECTION", p.id)}
                        className="absolute top-1 right-1 rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                        title="Remove photo"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="p-2">
                      <Input
                        type="text"
                        className="h-7 text-xs"
                        value={p.caption}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPhotos((ps) => ({
                            ...ps,
                            INSPECTION: (ps.INSPECTION ?? []).map((x) => x.id === p.id ? { ...x, caption: v } : x),
                          }));
                        }}
                        onBlur={() => void saveCaption("INSPECTION", p.id, p.caption)}
                        placeholder="Caption (optional — not printed)"
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                Drag and drop files on the Upload button, or click to select — photographs appear here.
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">9. Calibration Certificate</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">One certificate per PDF page (portrait scans are fitted and centered).</p>
              <label className="cursor-pointer">
                <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden"
                  onChange={(e) => { void handleFiles("CERTIFICATE", e.target.files); e.target.value = ""; }} />
                <Button size="sm" asChild>
                  <span><Upload className="mr-2 h-4 w-4" /> Upload Certificates</span>
                </Button>
              </label>
            </div>
            {(photos.CERTIFICATE ?? []).length > 0 ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {(photos.CERTIFICATE ?? []).map((p) => (
                  <div key={p.id} className="rounded-md border">
                    <div className="relative aspect-[3/4] bg-zinc-100">
                      <AuthImage
                        src={`/api/vbt/${editingVbtReportId}/photos/${p.id}`}
                        alt={p.fileName}
                        className="h-full w-full object-contain"
                      />
                      <button
                        onClick={() => void removePhoto("CERTIFICATE", p.id)}
                        className="absolute top-1 right-1 rounded-full bg-red-600 p-1 text-white hover:bg-red-700"
                        title="Remove certificate"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="p-2 space-y-1">
                      <Input
                        type="text"
                        className="h-7 text-xs"
                        value={p.caption}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPhotos((ps) => ({
                            ...ps,
                            CERTIFICATE: (ps.CERTIFICATE ?? []).map((x) => x.id === p.id ? { ...x, caption: v } : x),
                          }));
                        }}
                        onBlur={() => void saveCaption("CERTIFICATE", p.id, p.caption)}
                        placeholder="Caption (optional — printed under the certificate)"
                      />
                      <div className="text-[10px] text-muted-foreground truncate">{p.fileName}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                Calibration certificate scans appear here.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }
}
