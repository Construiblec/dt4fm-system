import { useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Pencil, Plus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Card,
  Chip,
  Details,
  ErrorState,
  FOCUS,
  InlineAlert,
  PageHeader,
  Segmented,
  Skeleton,
  TD,
  TH,
} from "@/modules/coordinador/components/ui";
import { cx } from "@/modules/coordinador/components/uiUtils";
import { getApiErrorMessage } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import {
  formatDayMonthYear,
  formatDayMonthYearTime,
} from "@/shared/utils/dateUtils";
import { CreatePreventivesDrawer } from "../components/CreatePreventivesDrawer";
import { MarkNotExecutedDrawer } from "../components/MarkNotExecutedDrawer";
import {
  PLANNING_KEY,
  useExecutions,
  usePlan,
  usePlanTargets,
} from "../hooks/usePlanning";
import { undoNotExecuted } from "../services/planningService";
import {
  PLANS_PATH,
  editPlanPath,
  executionPath,
  historyPath,
} from "../routes";
import type { Period, PlanTarget, TargetStatus } from "../types";
import {
  EXECUTION_STATUS,
  NOUNS,
  capitalize,
  STATUS,
  STATUS_ORDER,
  countOf,
  frequencyText,
  periodRange,
  periodTag,
  scheduleText,
  targetDetail,
} from "../utils/labels";

const periodNote = (period: Period) =>
  period.hasEnded
    ? "Este tramo ya terminó: no se pueden crear preventivos en él."
    : !period.isCurrent
      ? `Este tramo empieza el ${formatDayMonthYear(period.start)}. Sus preventivos se pueden crear desde ahora con un inicio previsto dentro del tramo.`
      : null;

/** Lo pendiente o vencido se puede elegir: para crear su preventivo o marcarlo. */
const canPick = (target: PlanTarget) =>
  target.status === "pending" || target.status === "overdue";

export const PlanDetailPage = () => {
  const id = Number(useParams().id);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tramo = params.get("tramo");
  const plan = usePlan(id);
  const targets = usePlanTargets(
    id,
    tramo === null ? undefined : Number(tramo),
  );
  const [status, setStatus] = useState<TargetStatus | "all">("all");
  const [floor, setFloor] = useState("all");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [dialog, setDialog] = useState<"create" | "mark" | null>(null);
  const [undoing, setUndoing] = useState<number | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const executions = useExecutions(id, targets.data?.period.index);

  if (plan.isError) {
    return <ErrorState onRetry={() => void plan.refetch()} />;
  }
  if (!plan.data) return <Skeleton rows={6} />;

  const p = plan.data;
  const type = p.group?.targetType ?? "asset";
  const data = targets.data;
  const period = data?.period;
  const floors = [
    ...new Set((data?.targets ?? []).map((t) => t.floor).filter(Boolean)),
  ] as string[];
  const byFloor = (data?.targets ?? []).filter(
    (t) => floor === "all" || t.floor === floor,
  );
  const rows = byFloor.filter((t) => status === "all" || t.status === status);
  const note = period ? periodNote(period) : null;
  const selectable = byFloor.filter(canPick);
  const chosen = (data?.targets ?? []).filter(
    (t) => selected.has(t.id) && canPick(t),
  );

  const pickPeriod = (index: number) => {
    setStatus("all");
    setSelected(new Set());
    setParams({ tramo: String(index) });
  };

  const toggle = (targetId: number) => {
    const next = new Set(selected);
    if (next.has(targetId)) next.delete(targetId);
    else next.add(targetId);
    setSelected(next);
  };

  const undo = async (skipId: number) => {
    setUndoing(skipId);
    setUndoError(null);
    try {
      await undoNotExecuted(id, skipId);
      await queryClient.invalidateQueries({ queryKey: PLANNING_KEY });
    } catch (err) {
      setUndoError(getApiErrorMessage(err, "No se pudo deshacer."));
    } finally {
      setUndoing(null);
    }
  };

  return (
    <>
      <nav aria-label="Ruta" className="text-sm text-slate-500">
        <Link to={PLANS_PATH} className="text-brand hover:underline">
          Planes preventivos
        </Link>{" "}
        / {p.name}
      </nav>

      <PageHeader
        title={p.name}
        subtitle={`${frequencyText(p)} · ${scheduleText(p)}`}
        actions={
          p.isOneOff ? null : (
            <Button icon={Pencil} onClick={() => navigate(editPlanPath(p.id))}>
              Editar plan
            </Button>
          )
        }
      />

      <Card>
        <Details
          items={[
            {
              label: "Qué atiende",
              value: data
                ? `${p.group?.name ?? "—"} · ${countOf(data.summary.total, type)}`
                : p.group?.name,
            },
            { label: "Checklist", value: p.checklist?.name },
            { label: "Equipo de trabajo", value: p.team?.name },
            { label: "Edificio", value: p.building?.name },
          ]}
        />
      </Card>

      <section aria-labelledby="h-tramos" className="space-y-3">
        <h2 id="h-tramos" className="text-base font-semibold">
          Tramos
        </h2>
        <div className="flex flex-wrap gap-3">
          {p.periods.map((item) => {
            const on = item.index === period?.index;
            return (
              <button
                key={item.index}
                type="button"
                aria-pressed={on}
                onClick={() => pickPeriod(item.index)}
                className={cx(
                  "flex flex-1 basis-48 flex-col items-start gap-1 rounded-2xl bg-white px-4 py-3 text-left shadow-sm",
                  FOCUS,
                  on ? "ring-2 ring-brand" : "ring-1 ring-slate-200",
                )}
              >
                <span
                  className={cx(
                    "text-xs font-bold",
                    item.isCurrent ? "text-brand" : "text-slate-500",
                  )}
                >
                  Tramo {item.index + 1} · {periodTag(item)}
                </span>
                <span className="text-sm font-semibold">
                  {periodRange(item)}
                </span>
                <span className="text-xs text-slate-600">
                  {item.progress.done} de {item.progress.total} realizados
                  {item.progress.overdue
                    ? ` · ${item.progress.overdue} vencidos`
                    : ""}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <Card
        title={
          period
            ? `${capitalize(NOUNS[type].many)} en el tramo ${period.index + 1}`
            : capitalize(NOUNS[type].many)
        }
        bodyClass=""
        actions={
          data ? (
            <>
              {type === "unit" && floors.length > 1 ? (
                <Segmented
                  label="Filtrar por piso"
                  value={floor}
                  onChange={setFloor}
                  options={[
                    { value: "all", label: "Todos los pisos" },
                    ...floors.map((f) => ({ value: f, label: f })),
                  ]}
                />
              ) : null}
              <Segmented
                label="Filtrar por estado"
                value={status}
                onChange={setStatus}
                options={[
                  {
                    value: "all" as const,
                    label: "Todos",
                    count: byFloor.length,
                  },
                  ...STATUS_ORDER.map((s) => ({
                    value: s,
                    label: STATUS[s].label,
                    count: byFloor.filter((t) => t.status === s).length,
                  })).filter((o) => o.count > 0),
                ]}
              />
            </>
          ) : null
        }
      >
        {note ? (
          <div className="px-5 pt-4">
            <InlineAlert tone="neutral">{note}</InlineAlert>
          </div>
        ) : null}
        {undoError ? (
          <div className="px-5 pt-4">
            <InlineAlert tone="error">{undoError}</InlineAlert>
          </div>
        ) : null}
        {period && data?.targets.some(canPick) ? (
          <div className="mx-5 mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-sm font-semibold text-slate-900">
                {chosen.length === 0
                  ? "Nada elegido todavía"
                  : `${chosen.length} ${chosen.length === 1 ? "elegido" : "elegidos"}`}
              </p>
              <p className="text-xs text-slate-600">
                {period.hasEnded
                  ? "Elige los vencidos que no se hicieron y márcalos como no ejecutados, con su motivo."
                  : `Elige ${NOUNS[type].many} y crea sus preventivos, o marca como no ejecutados los que no se harán.`}
              </p>
            </div>
            <Button
              size="sm"
              disabled={selectable.length === 0}
              onClick={() => setSelected(new Set(selectable.map((t) => t.id)))}
            >
              {period.hasEnded
                ? "Elegir los vencidos"
                : "Elegir los pendientes"}
            </Button>
            <Button
              size="sm"
              disabled={chosen.length === 0}
              onClick={() => setDialog("mark")}
            >
              Marcar como no ejecutado
            </Button>
            {!period.hasEnded ? (
              <Button
                size="sm"
                variant="primary"
                icon={Plus}
                disabled={chosen.length === 0}
                onClick={() => setDialog("create")}
              >
                Crear preventivos
              </Button>
            ) : null}
          </div>
        ) : null}
        {targets.isError ? (
          <ErrorState onRetry={() => void targets.refetch()} />
        ) : !data ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate-500">
            Nada que mostrar con este filtro.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b border-slate-100 bg-slate-50">
                <tr>
                  <th scope="col" className={TH}>
                    <span className="sr-only">Elegir</span>
                  </th>
                  <th scope="col" className={TH}>
                    {capitalize(NOUNS[type].one)}
                  </th>
                  <th scope="col" className={TH}>
                    Estado
                  </th>
                  <th scope="col" className={TH}>
                    Preventivo
                  </th>
                  <th scope="col" className={TH}>
                    Detalle
                  </th>
                  <th scope="col" className={TH}>
                    <span className="sr-only">Historial</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((target) => (
                  <tr key={target.id}>
                    <td className={`${TD} w-12`}>
                      {canPick(target) ? (
                        <input
                          type="checkbox"
                          aria-label={`Elegir ${target.name}`}
                          checked={selected.has(target.id)}
                          onChange={() => toggle(target.id)}
                          className="h-5 w-5 accent-brand"
                        />
                      ) : null}
                    </td>
                    <th scope="row" className={`${TD} text-left font-normal`}>
                      <p className="font-semibold">{target.name}</p>
                      {target.floor ? (
                        <p className="text-slate-500">{target.floor}</p>
                      ) : null}
                    </th>
                    <td className={TD}>
                      <Chip tone={STATUS[target.status].tone}>
                        {STATUS[target.status].label}
                      </Chip>
                    </td>
                    <td className={`${TD} tabular-nums text-slate-700`}>
                      {target.preventive?.number ?? "—"}
                    </td>
                    <td className={`${TD} text-slate-700`}>
                      {targetDetail(target, data.period)}
                    </td>
                    <td className={TD}>
                      <div className="flex flex-wrap items-center gap-x-4">
                        {target.status === "not_executed" && target.skip ? (
                          <button
                            type="button"
                            disabled={undoing === target.skip.id}
                            onClick={() =>
                              target.skip && void undo(target.skip.id)
                            }
                            className={cx(
                              "font-semibold text-brand hover:underline disabled:opacity-50",
                              FOCUS,
                            )}
                          >
                            Deshacer
                          </button>
                        ) : null}
                        <Link
                          to={historyPath(target.type, target.id)}
                          className="font-semibold text-brand hover:underline"
                        >
                          Historial
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {executions.data && executions.data.length > 0 ? (
        <Card title="Preventivos creados en este tramo" bodyClass="">
          <ul className="divide-y divide-slate-100">
            {executions.data.map((execution) => (
              <li
                key={execution.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm"
              >
                <span className="font-semibold">
                  {formatDayMonthYearTime(execution.createdAt)}
                </span>
                <span className="min-w-0 flex-1 text-slate-600">
                  {execution.createdBy}
                </span>
                <span className="text-slate-700">
                  {execution.summary.assigned} de {execution.summary.total}{" "}
                  creados
                </span>
                <Chip tone={EXECUTION_STATUS[execution.status].tone}>
                  {EXECUTION_STATUS[execution.status].label}
                </Chip>
                <Link
                  to={executionPath(execution.id)}
                  className="font-semibold text-brand hover:underline"
                >
                  Ver
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {dialog === "create" && period ? (
        <CreatePreventivesDrawer
          plan={p}
          period={period}
          type={type}
          targets={chosen}
          onClose={() => setDialog(null)}
          onCreated={(executionId) => navigate(executionPath(executionId))}
        />
      ) : null}
      {dialog === "mark" && period ? (
        <MarkNotExecutedDrawer
          planId={p.id}
          planName={p.name}
          period={period}
          type={type}
          targets={chosen}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setSelected(new Set());
          }}
        />
      ) : null}
    </>
  );
};
