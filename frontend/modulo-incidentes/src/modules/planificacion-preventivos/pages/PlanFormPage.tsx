import { useMemo, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import {
  Button,
  Card,
  ErrorState,
  Field,
  InlineAlert,
  PageHeader,
  Segmented,
  Skeleton,
} from "@/modules/coordinador/components/ui";
import { cx, inputClass } from "@/modules/coordinador/components/uiUtils";
import { todayYmd } from "@/modules/coordinador/domain/dates";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import { formatDayMonthYear } from "@/shared/utils/dateUtils";
import {
  PLANNING_KEY,
  useBuildingLocations,
  useBuildings,
  useCatalogs,
  useChecklists,
  usePlan,
  usePlanTargets,
} from "../hooks/usePlanning";
import { CHECKLISTS_PATH, PLANS_PATH, planPath } from "../routes";
import { createPlan, updatePlan } from "../services/planningService";
import type {
  FrequencyUnit,
  PlanDetail,
  PlanUpdate,
  TargetType,
} from "../types";
import {
  NOUNS,
  durationText,
  frequencyText,
  scheduleText,
} from "../utils/labels";
import {
  addDays,
  addMonths,
  fromInterval,
  fromOccurrences,
  isDate,
  type Schedule,
} from "../utils/schedule";

type Candidate = {
  id: number;
  name: string;
  sub: string | null;
  inGroup: boolean;
};

const TYPE_OPTIONS: { value: TargetType; label: string }[] = [
  { value: "asset", label: "Equipos de un grupo" },
  { value: "unit", label: "Unidades" },
  { value: "common_area", label: "Áreas comunales" },
];

const UNIT_OPTIONS: { value: FrequencyUnit; label: string }[] = [
  { value: "days", label: "días" },
  { value: "weeks", label: "semanas" },
  { value: "months", label: "meses" },
  { value: "years", label: "años" },
];

const sameIds = (a: number[], b: number[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

const PlanForm = ({
  initial,
}: {
  initial?: { plan: PlanDetail; targetIds: number[] };
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search] = useSearchParams();
  const plan = initial?.plan;
  const today = todayYmd();

  const buildings = useBuildings();
  const [siteChoice, setSiteChoice] = useState<number | null>(
    plan?.building?.id ?? (Number(search.get("edificio")) || null),
  );
  const siteId = siteChoice ?? buildings.data?.[0]?.id ?? null;
  const [name, setName] = useState(plan?.name ?? "");
  const [kind, setKind] = useState<TargetType>(
    plan?.group?.targetType ?? "asset",
  );
  const [groupId, setGroupId] = useState<number | null>(
    plan?.group?.id ?? null,
  );
  const [checklistId, setChecklistId] = useState<number | null>(
    plan?.checklist?.id ?? null,
  );
  const [teamId, setTeamId] = useState<number | null>(plan?.team?.id ?? null);
  // `null`: aún sin tocar, valen los de por defecto.
  const [picked, setPicked] = useState<number[] | null>(
    initial?.targetIds ?? null,
  );
  const [mode, setMode] = useState<"range" | "open">("range");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(addMonths(today, 12), -1));
  const [times, setTimes] = useState("4");
  const [every, setEvery] = useState("1");
  const [unit, setUnit] = useState<FrequencyUnit>("months");
  const [endDate, setEndDate] = useState(plan?.endDate ?? "");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const catalogs = useCatalogs(siteId);
  const checklists = useChecklists();
  const locations = useBuildingLocations(siteId, kind !== "asset");

  const spaceGroup = catalogs.data?.spaceGroups.find(
    (g) => g.targetType === kind,
  );
  const effectiveGroupId =
    kind === "asset" ? groupId : (spaceGroup?.id ?? null);

  const candidates = useMemo<Candidate[]>(() => {
    if (kind === "asset") {
      const assets = catalogs.data?.assets ?? [];
      const classes = new Set(
        assets.filter((a) => a.groupId === groupId).map((a) => a.className),
      );
      return assets
        .filter((a) => classes.has(a.className))
        .map((a) => ({
          id: a.id,
          name: a.name,
          sub: a.groupId === groupId ? null : "Fuera del grupo",
          inGroup: a.groupId === groupId,
        }))
        .sort((a, b) => Number(b.inGroup) - Number(a.inGroup));
    }
    const wanted = kind === "unit" ? "Unit" : "CommonArea";
    const data = locations.data;
    if (!data) return [];
    return [
      ...data.floors.flatMap((floor) =>
        floor.areas.map((area) => ({ area, floor: floor.label })),
      ),
      ...data.unassignedAreas.map((area) => ({ area, floor: null })),
    ]
      .filter(({ area }) => area.kind === wanted)
      .map(({ area, floor }) => ({
        id: area.id,
        name: area.label,
        sub: floor,
        inGroup: true,
      }));
  }, [kind, groupId, catalogs.data, locations.data]);

  const defaults = candidates.filter((c) => c.inGroup).map((c) => c.id);
  const selected = new Set(picked ?? defaults);
  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked([...next]);
  };
  const systems = (catalogs.data?.systems ?? [])
    .map((system) => ({
      ...system,
      ids: system.assetIds.filter((id) => candidates.some((c) => c.id === id)),
    }))
    .filter((system) => kind === "asset" && system.ids.length > 0);

  let schedule: Schedule | null = null;
  let scheduleError: string | null = null;
  if (!plan) {
    try {
      schedule =
        mode === "range"
          ? fromOccurrences(from, to, Number(times))
          : fromInterval(from, Number(every), unit);
    } catch (err) {
      scheduleError = (err as Error).message;
    }
  }

  const problems = [
    !name.trim() && "Escribe el nombre del plan.",
    !siteId && "Elige el edificio.",
    kind === "asset" && !groupId && "Elige el grupo de equipos.",
    kind !== "asset" &&
      catalogs.data &&
      !spaceGroup &&
      `Este edificio aún no tiene el grupo de ${NOUNS[kind].many}.`,
    !checklistId && "Elige el checklist.",
    !teamId && "Elige el equipo de trabajo.",
    selected.size === 0 && `Elige al menos un ${NOUNS[kind].one}.`,
    scheduleError,
    plan && endDate && !isDate(endDate) && "La fecha de fin no es válida.",
  ].filter(Boolean) as string[];

  const save = async () => {
    setTried(true);
    if (problems.length > 0) return;
    setSaving(true);
    setError(null);
    const targets = [...selected].map((id) => ({ type: kind, id }));
    try {
      if (plan) {
        const update: PlanUpdate = {};
        if (name.trim() !== plan.name) update.name = name.trim();
        if (teamId !== plan.team?.id) update.teamId = teamId as number;
        if ((endDate || null) !== plan.endDate)
          update.endDate = endDate || null;
        if (!sameIds([...selected], initial?.targetIds ?? []))
          update.targets = targets;
        if (Object.keys(update).length > 0) await updatePlan(plan.id, update);
        await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
        navigate(planPath(plan.id));
      } else {
        const s = schedule as Schedule;
        const created = await createPlan({
          name: name.trim(),
          siteId: siteId as number,
          groupId: effectiveGroupId as number,
          checklistId: checklistId as number,
          teamId: teamId as number,
          frequency: { every: s.every, unit: s.unit },
          firstDueDate: s.firstDueDate,
          endDate: s.endDate,
          targets,
        });
        await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
        navigate(planPath(created.id));
      }
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo guardar el plan."));
    } finally {
      setSaving(false);
    }
  };

  const resetTargets = () => setPicked(null);

  return (
    <>
      <nav aria-label="Ruta" className="text-sm text-slate-500">
        <Link to={PLANS_PATH} className="text-brand hover:underline">
          Planes preventivos
        </Link>{" "}
        / {plan ? plan.name : "Nuevo plan"}
      </nav>
      <PageHeader
        title={plan ? "Editar plan" : "Nuevo plan"}
        subtitle="Define qué se revisa, sobre qué y cada cuánto."
      />

      {catalogs.isError ? (
        <ErrorState onRetry={() => void catalogs.refetch()} />
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-6">
          <Card title="Qué se revisa">
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Nombre del plan"
                htmlFor="plan-name"
                required
                className="md:col-span-2"
              >
                <input
                  id="plan-name"
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Limpieza de colectores solares"
                  className={inputClass(tried && !name.trim())}
                />
              </Field>

              <Field label="Edificio" htmlFor="plan-site" required>
                <select
                  id="plan-site"
                  value={siteId ?? ""}
                  disabled={!!plan}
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
                label="Equipo de trabajo"
                htmlFor="plan-team"
                required
                hint="El responsable de cada preventivo se elige entre las personas de este equipo."
              >
                <select
                  id="plan-team"
                  value={teamId ?? ""}
                  onChange={(e) => setTeamId(Number(e.target.value) || null)}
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

              <div className="space-y-1.5 md:col-span-2">
                <p className="text-sm font-semibold text-slate-700">
                  Qué atiende
                </p>
                {plan ? (
                  <p className="text-sm">{plan.group?.name}</p>
                ) : (
                  <Segmented
                    label="Qué atiende"
                    value={kind}
                    onChange={(value) => {
                      setKind(value);
                      resetTargets();
                    }}
                    options={TYPE_OPTIONS}
                  />
                )}
              </div>

              {kind === "asset" && !plan ? (
                <Field label="Grupo de equipos" htmlFor="plan-group" required>
                  <select
                    id="plan-group"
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

              <Field
                label="Checklist"
                htmlFor="plan-checklist"
                required
                hint={
                  plan ? (
                    "El checklist no se cambia: con otro checklist, crea otro plan."
                  ) : (
                    <Link
                      to={`${CHECKLISTS_PATH}?nuevo=1`}
                      className="font-semibold text-brand hover:underline"
                    >
                      Crear checklist
                    </Link>
                  )
                }
              >
                <select
                  id="plan-checklist"
                  value={checklistId ?? ""}
                  disabled={!!plan}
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
                  {plan?.checklist &&
                  !checklists.data?.some((c) => c.id === plan.checklist?.id) ? (
                    <option value={plan.checklist.id}>
                      {plan.checklist.name}
                    </option>
                  ) : null}
                </select>
              </Field>
            </div>
          </Card>

          <Card
            title={`${NOUNS[kind].many[0].toUpperCase()}${NOUNS[kind].many.slice(1)} del plan`}
            subtitle={`${selected.size} de ${candidates.length} elegidos`}
            actions={
              candidates.length > 0 ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => setPicked(candidates.map((c) => c.id))}
                  >
                    Marcar todos
                  </Button>
                  <Button size="sm" onClick={() => setPicked([])}>
                    Quitar todos
                  </Button>
                </>
              ) : null
            }
          >
            {kind === "asset" && !groupId ? (
              <p className="text-sm text-slate-500">
                Elige primero el grupo de equipos.
              </p>
            ) : (kind === "asset" ? !catalogs.data : !locations.data) ? (
              <Skeleton rows={3} />
            ) : candidates.length === 0 ? (
              <p className="text-sm text-slate-500">
                No hay {NOUNS[kind].many} para elegir en este edificio.
              </p>
            ) : (
              <div className="space-y-3">
                {systems.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-slate-600">
                      Agregar los de un sistema:
                    </span>
                    {systems.map((system) => (
                      <Button
                        key={system.id}
                        size="sm"
                        variant="subtle"
                        icon={Plus}
                        onClick={() =>
                          setPicked([...new Set([...selected, ...system.ids])])
                        }
                      >
                        {system.name} ({system.ids.length})
                      </Button>
                    ))}
                  </div>
                ) : null}
                <ul className="grid gap-1 sm:grid-cols-2 2xl:grid-cols-3">
                  {candidates.map((c) => (
                    <li key={c.id}>
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={selected.has(c.id)}
                          onChange={() => toggle(c.id)}
                          className="h-5 w-5 accent-brand"
                        />
                        <span className="min-w-0 text-sm">
                          <span className="font-semibold">{c.name}</span>
                          {c.sub ? (
                            <span className="block text-xs text-slate-500">
                              {c.sub}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {kind === "asset" ? (
                  <p className="text-xs text-slate-500">
                    Se listan los equipos del mismo tipo que los del grupo:
                    todos los del plan comparten el checklist.
                  </p>
                ) : null}
              </div>
            )}
          </Card>

          <Card title="Cada cuánto">
            {plan ? (
              <div className="space-y-4">
                <p className="text-sm">
                  {frequencyText(plan)} · {scheduleText(plan)}
                </p>
                <Field
                  label="Fecha de fin"
                  htmlFor="plan-end"
                  hint="Con preventivos ya creados, solo se puede alargar. Vacía, el plan no termina."
                >
                  <input
                    id="plan-end"
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className={cx(inputClass(), "max-w-xs")}
                  />
                </Field>
              </div>
            ) : (
              <div className="space-y-4">
                <Segmented
                  label="Fin del plan"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: "range", label: "Varias veces entre dos fechas" },
                    { value: "open", label: "Sin fecha de fin" },
                  ]}
                />
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Desde" htmlFor="plan-from" required>
                    <input
                      id="plan-from"
                      type="date"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                      className={inputClass()}
                    />
                  </Field>
                  {mode === "range" ? (
                    <>
                      <Field label="Hasta" htmlFor="plan-to" required>
                        <input
                          id="plan-to"
                          type="date"
                          value={to}
                          onChange={(e) => setTo(e.target.value)}
                          className={inputClass()}
                        />
                      </Field>
                      <Field label="Veces" htmlFor="plan-times" required>
                        <input
                          id="plan-times"
                          type="number"
                          min={1}
                          value={times}
                          onChange={(e) => setTimes(e.target.value)}
                          className={inputClass()}
                        />
                      </Field>
                    </>
                  ) : (
                    <>
                      <Field label="Cada" htmlFor="plan-every" required>
                        <input
                          id="plan-every"
                          type="number"
                          min={1}
                          max={366}
                          value={every}
                          onChange={(e) => setEvery(e.target.value)}
                          className={inputClass()}
                        />
                      </Field>
                      <Field label="Unidad" htmlFor="plan-unit" required>
                        <select
                          id="plan-unit"
                          value={unit}
                          onChange={(e) =>
                            setUnit(e.target.value as FrequencyUnit)
                          }
                          className={inputClass()}
                        >
                          {UNIT_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </>
                  )}
                </div>
              </div>
            )}
          </Card>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-6">
          {!plan ? (
            <Card title="Tramos del plan">
              {schedule ? (
                <p className="text-sm leading-relaxed text-slate-700">
                  {schedule.endDate
                    ? `${times} ${Number(times) === 1 ? "tramo" : "tramos"} de ${durationText(schedule.every, schedule.unit)}. `
                    : `Tramos de ${durationText(schedule.every, schedule.unit)}, sin fecha de fin. `}
                  El primero va del {formatDayMonthYear(from)} al{" "}
                  {formatDayMonthYear(schedule.firstDueDate)}
                  {schedule.endDate
                    ? `; el último termina el ${formatDayMonthYear(schedule.endDate)}.`
                    : "."}
                </p>
              ) : (
                <InlineAlert tone="warning">{scheduleError}</InlineAlert>
              )}
              <p className="mt-3 text-xs text-slate-500">
                Cada preventivo vence el último día de su tramo.
              </p>
            </Card>
          ) : null}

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
              Guardar plan
            </Button>
          </div>
        </aside>
      </div>
    </>
  );
};

const EditPlan = ({ id }: { id: number }) => {
  const plan = usePlan(id);
  const targets = usePlanTargets(id, undefined);
  if (plan.isError || targets.isError) {
    return (
      <ErrorState
        onRetry={() => {
          void plan.refetch();
          void targets.refetch();
        }}
      />
    );
  }
  if (!plan.data || !targets.data) return <Skeleton rows={6} />;
  if (plan.data.isOneOff) {
    return (
      <InlineAlert tone="neutral">
        Un preventivo puntual no se edita: crea otro o cancela su preventivo.
      </InlineAlert>
    );
  }
  return (
    <PlanForm
      initial={{
        plan: plan.data,
        targetIds: targets.data.targets.map((t) => t.id),
      }}
    />
  );
};

export const PlanFormPage = () => {
  const { id } = useParams();
  return id ? <EditPlan id={Number(id)} /> : <PlanForm />;
};
