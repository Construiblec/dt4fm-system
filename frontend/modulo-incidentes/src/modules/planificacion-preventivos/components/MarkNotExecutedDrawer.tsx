import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Field,
  InlineAlert,
} from "@/modules/coordinador/components/ui";
import { Drawer } from "@/modules/coordinador/components/overlays";
import { inputClass } from "@/modules/coordinador/components/uiUtils";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import { PLANNING_KEY } from "../hooks/usePlanning";
import { markNotExecuted } from "../services/planningService";
import type { Period, SkipReason, TargetType } from "../types";
import { NOUNS, SKIP_REASONS, capitalize, periodRange } from "../utils/labels";

export const MarkNotExecutedDrawer = ({
  planId,
  planName,
  period,
  type,
  targets,
  onClose,
  onDone,
}: {
  planId: number;
  planName: string;
  period: Period;
  type: TargetType;
  targets: { id: number; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) => {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState<SkipReason>("occupied");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsNotes = reason === "other" && !notes.trim();

  const save = async () => {
    if (needsNotes) return;
    setSaving(true);
    setError(null);
    try {
      await markNotExecuted(planId, {
        period: period.index,
        targets: targets.map((t) => ({ type, id: t.id })),
        reason,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
      onDone();
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo marcar como no ejecutado."));
      setSaving(false);
    }
  };

  return (
    <Drawer
      title="Marcar como no ejecutado"
      eyebrow={`${planName} · Tramo ${period.index + 1}, ${periodRange(period)}`}
      width="max-w-[480px]"
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={saving}>
            Volver
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={needsNotes}
            onClick={() => void save()}
          >
            {targets.length === 1
              ? "Marcar 1 como no ejecutado"
              : `Marcar ${targets.length} como no ejecutados`}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <p className="text-sm font-semibold text-slate-700">
            {capitalize(
              targets.length === 1 ? NOUNS[type].one : NOUNS[type].many,
            )}{" "}
            ({targets.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {targets.map((t) => (
              <span
                key={t.id}
                className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800"
              >
                {t.name}
              </span>
            ))}
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="pb-1 text-sm font-semibold text-slate-700">
            Motivo
          </legend>
          {(Object.keys(SKIP_REASONS) as SkipReason[]).map((key) => (
            <label
              key={key}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <input
                type="radio"
                name="skip-reason"
                checked={reason === key}
                onChange={() => setReason(key)}
                className="h-4 w-4 accent-brand"
              />
              {SKIP_REASONS[key]}
            </label>
          ))}
        </fieldset>

        <Field
          label={
            reason === "other"
              ? "Observación (obligatoria con «Otro»)"
              : "Observación (opcional)"
          }
          htmlFor="skip-notes"
        >
          <textarea
            id="skip-notes"
            rows={3}
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ej. El huésped no permitió el ingreso"
            className={inputClass()}
          />
        </Field>

        <InlineAlert tone="neutral">
          No se crea ningún preventivo y deja de contar como pendiente o
          vencido. Si fue un error, puedes deshacerlo desde la lista.
        </InlineAlert>
        {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
      </div>
    </Drawer>
  );
};
