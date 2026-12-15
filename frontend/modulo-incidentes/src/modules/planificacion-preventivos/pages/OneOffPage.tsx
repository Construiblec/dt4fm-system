import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Card,
  Field,
  InlineAlert,
  PageHeader,
  Segmented,
} from "@/modules/coordinador/components/ui";
import { inputClass } from "@/modules/coordinador/components/uiUtils";
import { todayYmd } from "@/modules/coordinador/domain/dates";
import { PlannedStartInputs } from "@/modules/supervisor-mantenimiento/components/PlannedStartInputs";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import { DateField } from "@/shared/components/DateField";
import { plannedStartProblem } from "@/shared/utils/plannedStart";
import { TargetPicker } from "../components/TargetPicker";
import { useCandidates } from "../hooks/useCandidates";
import {
  PLANNING_KEY,
  useBuildings,
  useChecklists,
  useTeamMembers,
} from "../hooks/usePlanning";
import { CHECKLISTS_PATH, PLANS_PATH, executionPath } from "../routes";
import { createOneOff } from "../services/planningService";
import type { TargetType } from "../types";
import { NOUNS, defaultStart } from "../utils/labels";
import { addDays } from "../utils/schedule";

const TYPE_OPTIONS: { value: TargetType; label: string }[] = [
  { value: "asset", label: "Equipos" },
  { value: "unit", label: "Unidades" },
  { value: "common_area", label: "Áreas comunales" },
];

const MAX_TARGETS = 40;

export const OneOffPage = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search] = useSearchParams();
  const today = todayYmd();
  const start = defaultStart(today, today);

  const buildings = useBuildings();
  const [siteChoice, setSiteChoice] = useState<number | null>(
    Number(search.get("edificio")) || null,
  );
  const siteId = siteChoice ?? buildings.data?.[0]?.id ?? null;
  const [kind, setKind] = useState<TargetType>("asset");
  const [groupId, setGroupId] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [checklistId, setChecklistId] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [teamId, setTeamId] = useState<number | null>(null);
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [fecha, setFecha] = useState(start.fecha);
  const [hora, setHora] = useState(start.hora);
  const [dueDate, setDueDate] = useState(addDays(today, 4));
  const [notes, setNotes] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const picker = useCandidates({ siteId, kind, groupId });
  const { catalogs, spaceGroup } = picker;
  const checklists = useChecklists();
  const members = useTeamMembers(teamId);
  const selected = new Set(picked);
  const effectiveGroupId =
    kind === "asset" ? groupId : (spaceGroup?.id ?? null);

  const problems = [
    !reason.trim() && "Escribe el motivo.",
    !siteId && "Elige el edificio.",
    kind === "asset" && !groupId && "Elige el grupo de equipos.",
    kind !== "asset" &&
      catalogs.data &&
      !spaceGroup &&
      `Este edificio aún no tiene el grupo de ${NOUNS[kind].many}.`,
    selected.size === 0 && `Elige al menos un ${NOUNS[kind].one}.`,
    selected.size > MAX_TARGETS && `Como máximo ${MAX_TARGETS} por vez.`,
    !checklistId && "Elige el checklist.",
    !teamId && "Elige el equipo de trabajo.",
    !assigneeId && "Elige el responsable.",
    plannedStartProblem(fecha, hora),
    !dueDate && "Elige la fecha límite.",
    dueDate &&
      fecha &&
      dueDate < fecha &&
      "La fecha límite no puede ser anterior al inicio previsto.",
  ].filter(Boolean) as string[];

  const resetTargets = () => setPicked([]);

  const save = async () => {
    setTried(true);
    if (problems.length > 0) return;
    setSaving(true);
    setError(null);
    try {
      const created = await createOneOff({
        reason: reason.trim(),
        siteId: siteId as number,
        groupId: effectiveGroupId as number,
        checklistId: checklistId as number,
        teamId: teamId as number,
        targets: picked.map((id) => ({ type: kind, id })),
        assigneeId: assigneeId as number,
        plannedStart: new Date(`${fecha}T${hora}`).toISOString(),
        dueDate,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
      navigate(executionPath(created.executionId));
    } catch (err) {
      setError(
        getApiErrorMessage(err, "No se pudo crear el preventivo puntual."),
      );
      setSaving(false);
    }
  };

  return (
    <>
      <nav aria-label="Ruta" className="text-sm text-slate-500">
        <Link to={PLANS_PATH} className="text-brand hover:underline">
          Planes preventivos
        </Link>{" "}
        / Preventivo puntual
      </nav>
      <PageHeader
        title="Preventivo puntual"
        subtitle="Para una revisión que no está en ningún plan: después de un corte de agua, antes de entregar una unidad o por un pedido especial. No cuenta en el avance de los planes."
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-6">
          <Card title="Qué se revisa">
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Motivo"
                htmlFor="oneoff-reason"
                required
                className="md:col-span-2"
                hint="Es el título que verá el técnico."
              >
                <input
                  id="oneoff-reason"
                  value={reason}
                  maxLength={100}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ej. Revisión después del corte de agua del 12 dic"
                  className={inputClass(tried && !reason.trim())}
                />
              </Field>
              <Field label="Edificio" htmlFor="oneoff-site" required>
                <select
                  id="oneoff-site"
                  value={siteId ?? ""}
                  onChange={(e) => {
                    setSiteChoice(Number(e.target.value));
                    setGroupId(null);
                    resetTargets();
                  }}
                  className={inputClass()}
                >
                  {(buildings.data ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Checklist"
                htmlFor="oneoff-checklist"
                required
                hint={
                  <Link
                    to={`${CHECKLISTS_PATH}?nuevo=1`}
                    className="font-semibold text-brand hover:underline"
                  >
                    Crear checklist
                  </Link>
                }
              >
                <select
                  id="oneoff-checklist"
                  value={checklistId ?? ""}
                  onChange={(e) =>
                    setChecklistId(Number(e.target.value) || null)
                  }
                  className={inputClass(tried && !checklistId)}
                >
                  <option value="">Elige un checklist</option>
                  {(checklists.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.activityCount})
                    </option>
                  ))}
                </select>
              </Field>
              <div className="space-y-1.5 md:col-span-2">
                <p className="text-sm font-semibold text-slate-700">Tipo</p>
                <Segmented
                  label="Tipo"
                  value={kind}
                  onChange={(value) => {
                    setKind(value);
                    resetTargets();
                  }}
                  options={TYPE_OPTIONS}
                />
              </div>
              {kind === "asset" ? (
                <Field label="Grupo de equipos" htmlFor="oneoff-group" required>
                  <select
                    id="oneoff-group"
                    value={groupId ?? ""}
                    onChange={(e) => {
                      setGroupId(Number(e.target.value) || null);
                      resetTargets();
                    }}
                    className={inputClass(tried && !groupId)}
                  >
                    <option value="">Elige un grupo</option>
                    {(catalogs.data?.equipmentGroups ?? []).map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
            </div>
          </Card>

          <TargetPicker
            title="Elegidos"
            kind={kind}
            groupId={groupId}
            picker={picker}
            selected={selected}
            onChange={setPicked}
          />

          <Card title="Quién y cuándo">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Equipo de trabajo" htmlFor="oneoff-team" required>
                <select
                  id="oneoff-team"
                  value={teamId ?? ""}
                  onChange={(e) => {
                    setTeamId(Number(e.target.value) || null);
                    setAssigneeId(null);
                  }}
                  className={inputClass(tried && !teamId)}
                >
                  <option value="">Elige un equipo</option>
                  {(catalogs.data?.teams ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Responsable" htmlFor="oneoff-assignee" required>
                <select
                  id="oneoff-assignee"
                  value={assigneeId ?? ""}
                  disabled={!teamId}
                  onChange={(e) =>
                    setAssigneeId(Number(e.target.value) || null)
                  }
                  className={inputClass(tried && !assigneeId)}
                >
                  <option value="">
                    {!teamId
                      ? "Elige antes el equipo"
                      : members.isLoading
                        ? "Cargando…"
                        : "Elige una persona"}
                  </option>
                  {(members.data ?? []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Inicio previsto" htmlFor="oneoff-start" required>
                <PlannedStartInputs
                  id="oneoff-start"
                  fecha={fecha}
                  hora={hora}
                  onFecha={setFecha}
                  onHora={setHora}
                />
              </Field>
              <Field label="Fecha límite" htmlFor="oneoff-due" required>
                <DateField
                  id="oneoff-due"
                  value={dueDate}
                  onChange={setDueDate}
                  min={today}
                />
              </Field>
              <Field
                label="Notas para el técnico"
                htmlFor="oneoff-notes"
                className="md:col-span-2"
              >
                <textarea
                  id="oneoff-notes"
                  rows={2}
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Opcional"
                  className={inputClass()}
                />
              </Field>
            </div>
          </Card>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-6">
          {tried && problems.length > 0 ? (
            <InlineAlert tone="warning" title="Falta completar">
              <ul className="list-disc pl-4">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </InlineAlert>
          ) : null}
          {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => navigate(-1)} disabled={saving}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={() => void save()}
            >
              {selected.size > 1
                ? `Crear ${selected.size} preventivos`
                : "Crear preventivo"}
            </Button>
          </div>
        </aside>
      </div>
    </>
  );
};
