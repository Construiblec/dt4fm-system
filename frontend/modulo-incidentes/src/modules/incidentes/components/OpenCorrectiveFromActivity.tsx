import { useState } from "react";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import {
  openCorrectiveFromPreventive,
  type OpenedCorrective,
} from "@/modules/incidentes/services/preventiveMaintenanceService";
import type { PreventiveChecklistItem } from "@/modules/incidentes/types/PreventiveChecklist";
import { stripLeadingCode } from "@/modules/incidentes/utils/equipmentLabel";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";

/** «Abrir correctivo» desde una actividad: queda enlazado al preventivo y a su equipo. */
export const OpenCorrectiveFromActivity = ({
  preventiveId,
  item,
}: {
  preventiveId: string;
  item: PreventiveChecklistItem;
}) => {
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OpenedCorrective | null>(null);
  const target = item.equipment
    ? stripLeadingCode(item.equipment)
    : "este preventivo";

  if (result) {
    return (
      <p
        role="status"
        className="mt-3 flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900"
      >
        <CheckCircle2
          className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
          aria-hidden
        />
        <span>
          {result.created
            ? `Correctivo ${result.number ?? ""} abierto para ${target}. El supervisor ya lo ve en incidencias.`
            : `Ya había un correctivo abierto para ${target}: ${result.number ?? ""}.`}
        </span>
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-red-700"
      >
        <TriangleAlert className="h-4 w-4" aria-hidden />
        Abrir correctivo
      </button>
    );
  }

  const submit = async () => {
    if (!description.trim()) return;
    setSaving(true);
    setError(null);
    try {
      setResult(
        await openCorrectiveFromPreventive(preventiveId, {
          description: description.trim(),
          taskDefId: item.taskDefId,
          ...(item.ci ? { equipmentId: item.ci } : {}),
        }),
      );
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo abrir el correctivo."));
    } finally {
      setSaving(false);
    }
  };

  const fieldId = `corrective-${item.taskDefId}-${item.ci ?? "pm"}`;

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-red-200 bg-white p-3">
      <label
        htmlFor={fieldId}
        className="block text-sm font-semibold text-slate-800"
      >
        Qué encontraste
      </label>
      <textarea
        id={fieldId}
        rows={3}
        maxLength={500}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Ej. Gotea la unión de salida"
        className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
      />
      <p className="text-xs text-slate-500">
        Se abre una incidencia para {target}, enlazada a este preventivo.
      </p>
      {error ? (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={saving}
          className="min-h-11 rounded-xl px-4 text-sm font-semibold text-slate-600"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={saving || !description.trim()}
          className="min-h-11 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          {saving ? "Abriendo…" : "Abrir correctivo"}
        </button>
      </div>
    </div>
  );
};
