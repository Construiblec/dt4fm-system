import { useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Pencil } from "lucide-react";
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
import { formatDayMonthYear } from "@/shared/utils/dateUtils";
import { usePlan, usePlanTargets } from "../hooks/usePlanning";
import { PLANS_PATH, editPlanPath, historyPath } from "../routes";
import type { Period, TargetStatus } from "../types";
import {
  NOUNS,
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

const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);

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

  const pickPeriod = (index: number) => {
    setStatus("all");
    setParams({ tramo: String(index) });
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
                      <Link
                        to={historyPath(target.type, target.id)}
                        className="font-semibold text-brand hover:underline"
                      >
                        Historial
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
};
