"use client";

// ─── RFET report editor — FRONT PAGE + NAVIGATION ONLY ───
// Eighth module entry. The client instruction: the RFET technical report
// stays PENDING until its own reference document and option lists arrive.
// This editor therefore collects ONLY the front-page identity fields
// (report header, equipment block, primary photograph, sign-off) — the
// same VBT-style 3-step workflow, with no ECT content copied and no
// invented technical fields. Step 2 shows the explicit pending notice.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Save,
  Loader2,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  X,
  Upload,
  PenTool,
  Trash2,
  Hourglass,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AuthImage } from "@/components/auth-image";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  defaultRfetFormState,
  normalizeRfetFormState,
  type RfetFormState,
} from "@/lib/rfet-form";

interface RfetPhotoRow {
  id: string;
  fileName: string;
  category: string;
  caption: string;
}

interface RfetReportRecord {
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
  approvedAt?: string | null;
  approvedByName?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  photos?: RfetPhotoRow[];
}

interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

function parseRfetDate(value: string): Date | undefined {
  const v = (value ?? "").trim();
  if (!v) return undefined;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d;
}

function toRfetIsoDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function RfetDateField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const parsed = parseRfetDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-9 w-full justify-start text-left font-normal text-sm"
          onClick={() => setOpen(true)}
        >
          {parsed ? parsed.toLocaleDateString("en-GB") : <span className="text-zinc-400">Pick a date</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={parsed}
          defaultMonth={parsed}
          captionLayout="dropdown"
          onSelect={(d) => { onChange(d ? toRfetIsoDate(d) : ""); setOpen(false); }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function RfetReportFormView() {
  const { user, setView, editingRfetReportId, setEditingRfetReportId, openRfetReport } = useAppStore();

  const [reportNumber, setReportNumber] = useState("");
  const [clientId, setClientId] = useState("");
  const [plantId, setPlantId] = useState("");
  const [location, setLocation] = useState("");
  const [inspectionDate, setInspectionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [inspectorName, setInspectorName] = useState("");

  const [form, setForm] = useState<RfetFormState>(defaultRfetFormState());
  const [photos, setPhotos] = useState<Record<string, RfetPhotoRow[]>>({
    PRIMARY: [],
    SIGN_PREPARED: [],
    SIGN_REVIEWED: [],
    SIGN_APPROVED: [],
  });

  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const pendingUploads = useRef<Array<{ category: string; file: File }>>([]);
  const [approvedAt, setApprovedAt] = useState<string | null>(null);

  const updateForm = useCallback((patch: Partial<RfetFormState>) => {
    setForm((f) => ({ ...f, ...patch }));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ items: ClientOption[] }>("/api/clients?scope=standard");
        setClients(res.items ?? []);
        if (!editingRfetReportId) {
          const coromandel = (res.items ?? []).find((c) => c.name.includes("COROMANDEL"));
          if (coromandel) {
            const ennore = coromandel.plants.find((p) => p.name.includes("Ennore"));
            setPlantId(ennore?.id ?? coromandel.plants[0]?.id ?? "");
            setLocation(ennore?.location ?? coromandel.plants[0]?.location ?? "");
            setClientId(coromandel.id);
          }
        }
      } catch { /* dropdown stays empty */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const plantsForClient = clients.find((c) => c.id === clientId)?.plants ?? [];

  function onClientChange(nextClientId: string) {
    const c = clients.find((cl) => cl.id === nextClientId);
    setClientId(nextClientId);
    const firstPlant = c?.plants[0];
    setPlantId(firstPlant?.id ?? "");
    setLocation(firstPlant?.location ?? "");
  }

  function onPlantChange(nextPlantId: string) {
    setPlantId(nextPlantId);
    const p = plantsForClient.find((pl) => pl.id === nextPlantId);
    setLocation(p?.location ?? "");
  }

  useEffect(() => {
    if (!editingRfetReportId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<RfetReportRecord>(`/api/rfet/${editingRfetReportId}`);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setApprovedAt(r.approvedAt ?? null);
        setForm(normalizeRfetFormState(r.formState ? JSON.parse(r.formState) : {}));
        const pools: Record<string, RfetPhotoRow[]> = {
          PRIMARY: [], SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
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
  }, [editingRfetReportId]);

  async function saveHeader(): Promise<string | null> {
    if (!reportNumber.trim()) { toast.error("Report number is required"); return null; }
    if (!clientId) { toast.error("Client is required"); return null; }
    if (!plantId) { toast.error("Plant Location is required"); return null; }
    setSaving(true);
    try {
      let id = editingRfetReportId;
      const payload = {
        reportNumber: reportNumber.trim(),
        clientId,
        plantId: plantId || null,
        location: location.trim(),
        inspectionDate,
        inspectorName: inspectorName.trim() || user?.name || "",
        formState: form,
      };
      if (!id) {
        const created = await apiFetch<RfetReportRecord>("/api/rfet", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = created.id;
        setEditingRfetReportId(id);
        toast.success("RFET report created");
      } else {
        await apiFetch(`/api/rfet/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        toast.success("Saved");
      }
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

  async function uploadOne(category: string, file: File, reportId: string): Promise<void> {
    if (!file.type.startsWith("image/")) { toast.error(`"${file.name}" is not an image file.`); return; }
    if (file.size > 10 * 1024 * 1024) { toast.error(`"${file.name}" is too large (max 10 MB).`); return; }
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", "");
      fd.append("category", category);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/rfet/${reportId}/photos`, {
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
      setPhotos((ps) => {
        const existing = ps[category] ?? [];
        // Single-image pools: PRIMARY + SIGN_* — the API replaces, the
        // local pool mirrors that.
        const pool = existing.length > 0
          ? existing.map((p) => ({ id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? "" }))
          : [{ id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? "" }];
        return { ...ps, [category]: pool };
      });
      toast.success(`Uploaded "${file.name}"`);
    } catch (e) {
      toast.error(`Upload failed for "${file.name}": ${(e as Error).message}`);
    }
  }

  async function handleFiles(category: string, files: FileList | File[] | null) {
    if (!files || files.length === 0) return;
    if (!editingRfetReportId) {
      for (const f of Array.from(files)) pendingUploads.current.push({ category, file: f });
      toast.info("Files will be uploaded when the report is saved.");
      return;
    }
    for (const f of Array.from(files)) await uploadOne(category, f, editingRfetReportId);
  }

  async function removePhoto(category: string, photoId: string) {
    try {
      await apiFetch(`/api/rfet/${editingRfetReportId}/photos/${photoId}`, { method: "DELETE" });
      setPhotos((ps) => ({ ...ps, [category]: (ps[category] ?? []).filter((p) => p.id !== photoId) }));
      toast.success("Removed");
    } catch (e) {
      toast.error((e as Error).message ?? "Delete failed");
    }
  }

  async function saveCaption(category: string, photoId: string, caption: string) {
    if (!editingRfetReportId || !photoId) return;
    try {
      await apiFetch(`/api/rfet/${editingRfetReportId}/photos/${photoId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caption }),
      });
    } catch { /* caption stays local on API failure */ }
  }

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
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading RFET report…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-40 bg-background/95 backdrop-blur pb-2 border-b">
        <Button variant="ghost" size="sm" onClick={() => setView("pipeline-reports")}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to list
        </Button>
        <div className="mt-2 flex items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">
            {editingRfetReportId ? `Edit Report ${reportNumber || "RFET"}` : "New RFET Report"}
          </h1>
          <Badge variant="outline" className="border-violet-500 text-violet-700">
            Remote Field Electromagnetic Testing
          </Badge>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        {[
          { num: 1, label: "Report Details" },
          { num: 2, label: "Technical Sections (pending)" },
          { num: 3, label: "Findings & Photos" },
        ].map((s) => {
          const isActive = step === s.num;
          const isDone = step > s.num;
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
              {s.num < 3 && <span className="text-zinc-300">→</span>}
            </div>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground">Step {step} of 3</span>
      </div>

      {step === 1 && renderStep1()}
      {step === 2 && renderStep2Pending()}
      {step === 3 && renderStep3()}
    </div>
  );

  function renderStep1() {
    const selectedClient = clients.find((c) => c.id === clientId);
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white" style={{ width: "140px", height: "70px" }}>
            <AuthImage src="/api/settings/service-logo" alt="Aruntech Logo"
              className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain" />
          </div>
          <div className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white" style={{ width: "140px", height: "70px" }}>
            {(() => {
              if (!selectedClient) {
                return <span className="text-[10px] text-zinc-500 text-center">Select a client<br />to preview logo</span>;
              }
              const mappedLogoFile = resolveClientLogo(selectedClient.name);
              if (mappedLogoFile) {
                return <AuthImage src={`/api/client-logo/${mappedLogoFile}`} alt={`${selectedClient.name} Logo`}
                  className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain" />;
              } else if (selectedClient.logoPath) {
                return <AuthImage src={`/api/clients/${selectedClient.id}/logo`} alt={`${selectedClient.name} Logo`}
                  className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain" />;
              }
              return (
                <span className="text-[10px] text-zinc-500 text-center">
                  {selectedClient.name.slice(0, 24)}<br />Client Logo
                </span>
              );
            })()}
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report Header</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2">
              <Label>Report Number *</Label>
              <Input
                value={reportNumber}
                onChange={(e) => setReportNumber(e.target.value.toUpperCase())}
                placeholder="e.g. ATL/RFET/CIL-VZG/MAY-2025/01"
              />
            </div>
            <div className="space-y-2">
              <Label>Client *</Label>
              <Select value={clientId} onValueChange={onClientChange}>
                <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Plant Location *</Label>
              <Select value={plantId} onValueChange={onPlantChange} disabled={!clientId}>
                <SelectTrigger><SelectValue placeholder="Select plant" /></SelectTrigger>
                <SelectContent>
                  {plantsForClient.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} {p.location ? `· ${p.location}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
            <CardTitle className="text-base">Equipment Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2 sm:col-span-2">
              <Label>Equipment Name / Description</Label>
              <Input value={form.equipmentName} onChange={(e) => updateForm({ equipmentName: e.target.value })}
                placeholder="e.g. SURFACE CONDENSER" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Equipment Identification No.</Label>
              <Input value={form.equipmentIdNo} onChange={(e) => updateForm({ equipmentIdNo: e.target.value })}
                placeholder="e.g. C-101" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Unit Name</Label>
              <Input value={form.unit} onChange={(e) => updateForm({ unit: e.target.value })}
                placeholder="e.g. VPT" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Primary Inspection Photograph</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(() => {
              const photo = (photos.PRIMARY ?? [])[0] ?? null;
              if (photo) {
                return (
                  <div className="flex flex-wrap items-start gap-4">
                    <div className="overflow-hidden rounded border bg-zinc-50" style={{ maxWidth: "360px", minWidth: "240px" }}>
                      <AuthImage src={`/api/rfet/${editingRfetReportId}/photos/${photo.id}`} alt="Primary inspection photo"
                        className="h-auto max-h-[260px] w-full object-contain" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-3">
                      <div className="flex items-start gap-2 text-emerald-700">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                        <div className="text-xs"><p className="font-semibold">Photo uploaded successfully</p></div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <label className="cursor-pointer">
                          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
                            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void handleFiles("PRIMARY", [f]); }} />
                          <Button size="sm" variant="outline" asChild>
                            <span><RefreshCw className="mr-2 h-4 w-4" /> Replace Photo</span>
                          </Button>
                        </label>
                        <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700"
                          onClick={async () => { await removePhoto("PRIMARY", photo.id); }}>
                          <Trash2 className="mr-2 h-4 w-4" /> Remove Photo
                        </Button>
                      </div>
                      <Input type="text" className="h-8 text-sm" value={photo.caption}
                        onChange={(e) => setPhotos((ps) => ({
                          ...ps,
                          PRIMARY: (ps.PRIMARY ?? []).map((x) => ({ ...x, caption: e.target.value })),
                        }))}
                        onBlur={() => void saveCaption("PRIMARY", photo.id, photo.caption)}
                        placeholder="Caption printed above the photograph (optional)" />
                    </div>
                  </div>
                );
              }
              return (
                <label className="block cursor-pointer">
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void handleFiles("PRIMARY", [f]); }} />
                  <div className="rounded-md border-2 border-dashed border-zinc-300 p-8 text-center transition-colors hover:border-amber-400 hover:bg-zinc-50">
                    <Upload className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                    <p className="text-sm font-medium text-zinc-700">Drag and drop the primary inspection photograph here</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      or <span className="text-amber-700 underline">click to select a file</span> (PNG · JPG · JPEG · WEBP, max 10 MB)
                    </p>
                  </div>
                </label>
              );
            })()}
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2 sticky bottom-0 z-40 bg-background/95 backdrop-blur border-t pt-2 mt-2">
          <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </div>
    );
  }

  // ═══ STEP 2 — TECHNICAL SECTIONS: PENDING ═══
  // The client instruction is explicit: no ECT fields copied, no invented
  // RFET technical content. This step shows only the pending notice.
  function renderStep2Pending() {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setStep(1)} disabled={saving}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
        </div>
        <Card>
          <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
            <Hourglass className="h-10 w-10 text-amber-600" />
            <p className="text-lg font-semibold">RFET technical sections — pending</p>
            <p className="max-w-xl text-sm text-muted-foreground">
              The RFET technical report (observations, instrument details,
              calibration, results and certificates) will be implemented once
              the RFET reference document and option lists are provided. No
              technical fields are invented and nothing is copied from the
              ECT module.
            </p>
          </CardContent>
        </Card>
        <div className="flex flex-wrap items-center gap-2 sticky bottom-0 z-40 bg-background/95 backdrop-blur border-t pt-2 mt-2">
          <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Proceed to Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  function renderStep3() {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setStep(2)} disabled={saving}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
        </div>

        {/* ─── SIGN-OFF — same block as every family ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sign-Off (front page)</CardTitle>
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
                        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
                          onChange={(e) => { void handleFiles(s.cat, e.target.files); e.target.value = ""; }} />
                        <Button size="sm" variant="outline" asChild>
                          <span><PenTool className="mr-1.5 h-3.5 w-3.5" />{sigPhoto ? "Replace" : "Upload"} Signature</span>
                        </Button>
                      </label>
                    </div>
                    {sigPhoto && (
                      <div className="flex items-center gap-2">
                        <div className="relative h-10 w-32 rounded border bg-zinc-50">
                          <AuthImage src={`/api/rfet/${editingRfetReportId}/photos/${sigPhoto.id}`} alt="Signature"
                            className="h-full w-full object-contain" />
                        </div>
                        <button onClick={() => void removePhoto(s.cat, sigPhoto.id)}
                          className="rounded-full bg-red-600 p-1 text-white hover:bg-red-700" title="Remove signature">
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label className="text-xs">Name</Label>
                      <Input value={sig.name}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, name: e.target.value } } as Partial<RfetFormState>)}
                        placeholder="e.g. Akhil" className="text-sm"
                        readOnly={s.key === "signReviewed"}
                        title={s.key === "signReviewed" ? "Reviewed By is fixed for all Arun Tech reports" : undefined} />
                      <Label className="text-xs">Designation</Label>
                      <Input value={sig.designation}
                        onChange={(e) => updateForm({ [s.key]: { ...sig, designation: e.target.value } } as Partial<RfetFormState>)}
                        placeholder="e.g. NDT Technician" className="text-sm"
                        readOnly={s.key === "signReviewed"} />
                      <Label className="text-xs">Date</Label>
                      {s.key === "signApproved" ? (
                        <div className="flex h-9 w-full items-center rounded-md border bg-zinc-50 px-3 text-sm text-zinc-600">
                          {approvedAt
                            ? new Date(approvedAt).toLocaleDateString("en-GB")
                            : <span className="text-zinc-400">Auto-filled on admin approval</span>}
                        </div>
                      ) : (
                        <RfetDateField
                          value={sig.date}
                          onChange={(v) => updateForm({ [s.key]: { ...sig, date: v } } as Partial<RfetFormState>)}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setStep(2)}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Previous
          </Button>
          <Button variant="ghost" onClick={() => void saveHeader()} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Draft
          </Button>
          <Button
            onClick={() => {
              void saveHeader().then(() => {
                if (editingRfetReportId) openRfetReport(editingRfetReportId);
              });
            }}
            disabled={saving || !editingRfetReportId}
          >
            Review Report <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }
}
