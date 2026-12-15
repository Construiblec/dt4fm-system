import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Field,
  InlineAlert,
} from "@/modules/coordinador/components/ui";
import { Drawer } from "@/modules/coordinador/components/overlays";
import { inputClass } from "@/modules/coordinador/components/uiUtils";
import { todayYmd } from "@/modules/coordinador/domain/dates";
import { PlannedStartInputs } from "@/modules/supervisor-mantenimiento/components/PlannedStartInputs";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import { formatDayMonthYear } from "@/shared/utils/dateUtils";
import { plannedStartProblem } from "@/shared/utils/plannedStart";
import { PLANNING_KEY, useTeamMembers } from "../hooks/usePlanning";
import { startExecution } from "../services/planningService";
import type { Period, PlanDetail, TargetType } from "../types";
import { NOUNS, capitalize, defaultStart, periodRange } from "../utils/labels";

/** Tope del backend por «Crear preventivos». */
const MAX_PER_RUN = 40;

export const CreatePreventivesDrawer = ({
  plan,
  period,
  type,
  targets,
  onClose,
  onCreated,
}: {
  plan: PlanDetail;
  period: Period;
  type: TargetType;
  targets: { id: number; name: string }[];
  onClose: () => void;
  onCreated: (executionId: number) => void;
}) => {
  const queryClient = useQueryClient();
  const members = useTeamMembers(plan.team?.id);
  const start = defaultStart(period.start, todayYmd());
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [fecha, setFecha] = useState(start.fecha);
  const [hora, setHora] = useState(start.hora);
  const [notes, setNotes] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = [
    !assigneeId && "Elige el responsable.",
    plannedStartProblem(fecha, hora),
    fecha &&
      (fecha < period.start || fecha > period.end) &&
      `El inicio previsto debe caer dentro del tramo (${periodRange(period)}).`,
    targets.length > MAX_PER_RUN &&
      `Como máximo ${MAX_PER_RUN} por vez: quita ${targets.length - MAX_PER_RUN}.`,
  ].filter(Boolean) as string[];

  const save = async () => {
    setTried(true);
    if (problems.length > 0) return;
    setSaving(true);
    setError(null);
    try {
      const execution = await startExecution(plan.id, {
        targets: targets.map((t) => ({ type, id: t.id })),
        assigneeId: assigneeId as number,
        plannedStart: new Date(`${fecha}T${hora}`).toISOString(),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
      onCreated(execution.id);
    } catch (err) {
      setError(
        getApiErrorMessage(err, "No se pudieron crear los preventivos."),
      );
      setSaving(false);
    }
  };

  const noun = NOUNS[type];

  return (
    <Drawer
      title="Crear preventivos"
      eyebrow={`${plan.name} · Tramo ${period.index + 1}, ${periodRange(period)}`}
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
            onClick={() => void save()}
          >
            {targets.length === 1
              ? "Crear 1 preventivo"
              : `Crear ${targets.length} preventivos`}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <p className="text-sm font-semibold text-slate-700">
            {capitalize(targets.length === 1 ? noun.one : noun.many)} (
            {targets.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {targets.map((t) => (
              <span
                key={t.id}
                className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700"
              >
                {t.name}
              </span>
            ))}
          </div>
        </div>

        <Field
          label="Responsable"
          htmlFor="run-assignee"
          required
          hint={plan.team ? `Personas del equipo ${plan.team.name}` : undefined}
        >
          <select
            id="run-assignee"
            value={assigneeId ?? ""}
            onChange={(e) => setAssigneeId(Number(e.target.value) || null)}
            className={inputClass(tried && !assigneeId)}
          >
            <option value="">
              {members.isLoading ? "Cargando…" : "Elige una persona"}
            </option>
            {(members.data ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Inicio previsto" htmlFor="run-start" required>
          <PlannedStartInputs
            id="run-start"
            fecha={fecha}
            hora={hora}
            onFecha={setFecha}
            onHora={setHora}
          />
        </Field>

        <Field label="Notas para el técnico" htmlFor="run-notes">
          <textarea
            id="run-notes"
            rows={3}
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Opcional"
            className={inputClass()}
          />
        </Field>

        <InlineAlert tone="neutral">
          Se crea un preventivo por cada {noun.one}, con fecha límite{" "}
          {formatDayMonthYear(period.end)}. Los que ya tengan preventivo en este
          tramo no se repiten.
        </InlineAlert>
        {tried && problems.length > 0 ? (
          <InlineAlert tone="warning">
            <ul className="list-disc pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </InlineAlert>
        ) : null}
        {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
      </div>
    </Drawer>
  );
};
