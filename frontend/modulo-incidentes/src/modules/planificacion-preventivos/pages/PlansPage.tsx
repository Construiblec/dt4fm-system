import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarRange, Plus, Wrench } from "lucide-react";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Segmented,
  Skeleton,
  TD,
  TH,
} from "@/modules/coordinador/components/ui";
import { todayYmd } from "@/modules/coordinador/domain/dates";
import { formatDayMonthYear } from "@/shared/utils/dateUtils";
import { useBuildings, useOneOffs, usePlans } from "../hooks/usePlanning";
import { ONE_OFF_PATH, newPlanPath, planPath } from "../routes";
import type { PlanListItem, StatusCounts } from "../types";
import {
  countOf,
  endsIn,
  frequencyText,
  periodRange,
  progressText,
  scheduleText,
} from "../utils/labels";

const sum = (plans: PlanListItem[], key: keyof StatusCounts) =>
  plans.reduce(
    (total, plan) => total + (plan.currentPeriod?.progress[key] ?? 0),
    0,
  );

const ProgressBar = ({ progress }: { progress: StatusCounts }) => {
  const pct = (n: number) => (progress.total ? (n / progress.total) * 100 : 0);
  return (
    <div
      aria-hidden="true"
      className="flex h-2 overflow-hidden rounded-full bg-slate-200"
    >
      <span
        className="bg-emerald-600"
        style={{ width: `${pct(progress.done)}%` }}
      />
      <span
        className="bg-blue-600"
        style={{ width: `${pct(progress.in_progress)}%` }}
      />
    </div>
  );
};

const Tile = ({
  label,
  value,
  hint,
  tone = "text-slate-900",
}: {
  label: string;
  value: number;
  hint: string;
  tone?: string;
}) => (
  <div className="flex-1 basis-56 rounded-2xl bg-white px-5 py-4 shadow-sm">
    <p className="text-sm font-semibold text-slate-600">{label}</p>
    <p className={`text-3xl font-bold tabular-nums ${tone}`}>{value}</p>
    <p className="text-sm text-slate-500">{hint}</p>
  </div>
);

export const PlansPage = () => {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const buildings = useBuildings();
  const siteId =
    Number(params.get("edificio")) || buildings.data?.[0]?.id || null;
  const plans = usePlans(siteId);
  const oneOffs = useOneOffs(siteId);
  const today = todayYmd();
  const building = buildings.data?.find((b) => b.id === siteId);
  const list = plans.data?.data ?? [];
  const open = list.filter((plan) => plan.currentPeriod).length;

  return (
    <>
      <PageHeader
        title="Planes preventivos"
        subtitle="Primero creas el plan con su checklist y sus tramos. Después, en cada tramo, eliges los equipos, unidades o áreas comunales y creas sus preventivos."
        actions={
          <>
            <Button
              icon={Wrench}
              onClick={() =>
                navigate(
                  `${ONE_OFF_PATH}${siteId ? `?edificio=${siteId}` : ""}`,
                )
              }
            >
              Preventivo puntual
            </Button>
            <Button
              variant="primary"
              icon={Plus}
              onClick={() => navigate(newPlanPath(siteId))}
            >
              Nuevo plan
            </Button>
          </>
        }
      />

      {buildings.isError ? (
        <ErrorState onRetry={() => void buildings.refetch()} />
      ) : buildings.data ? (
        <Segmented
          label="Edificio"
          value={String(siteId)}
          onChange={(value) => setParams({ edificio: value })}
          options={buildings.data.map((b) => ({
            value: String(b.id),
            label: b.name,
          }))}
        />
      ) : null}

      {plans.data ? (
        <div className="flex flex-wrap gap-3">
          <Tile
            label="Pendientes"
            value={sum(list, "pending")}
            hint={`en los tramos abiertos de ${open} ${open === 1 ? "plan" : "planes"}`}
          />
          <Tile
            label="En curso"
            value={sum(list, "in_progress")}
            hint="preventivos asignados sin cerrar"
            tone="text-blue-700"
          />
          <Tile
            label="Vencidos"
            value={plans.data.meta.overdue}
            hint="del último tramo cerrado, sin atender"
            tone="text-red-700"
          />
        </div>
      ) : null}

      <Card
        title={building ? `Planes de ${building.name}` : "Planes"}
        bodyClass=""
      >
        {plans.isError ? (
          <ErrorState onRetry={() => void plans.refetch()} />
        ) : !plans.data ? (
          <Skeleton />
        ) : list.length === 0 ? (
          <EmptyState
            icon={CalendarRange}
            title="Este edificio aún no tiene planes"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="border-b border-slate-100 bg-slate-50">
                <tr>
                  <th scope="col" className={TH}>
                    Plan
                  </th>
                  <th scope="col" className={TH}>
                    Qué atiende
                  </th>
                  <th scope="col" className={TH}>
                    Frecuencia
                  </th>
                  <th scope="col" className={TH}>
                    Tramo actual
                  </th>
                  <th scope="col" className={TH}>
                    Avance del tramo
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((plan) => {
                  const period = plan.currentPeriod;
                  const type = plan.group?.targetType ?? "asset";
                  return (
                    <tr key={plan.id}>
                      <th scope="row" className={`${TD} text-left font-normal`}>
                        <Link
                          to={planPath(plan.id)}
                          className="font-semibold text-brand hover:underline"
                        >
                          {plan.name}
                        </Link>
                        <p className="text-slate-500">
                          Checklist: {plan.checklist?.name ?? "—"}
                        </p>
                      </th>
                      <td className={TD}>
                        <p>{plan.group?.name ?? "—"}</p>
                        {period ? (
                          <p className="text-slate-500">
                            {countOf(period.progress.total, type)}
                          </p>
                        ) : null}
                      </td>
                      <td className={TD}>
                        <p>{frequencyText(plan)}</p>
                        <p className="text-slate-500">{scheduleText(plan)}</p>
                      </td>
                      <td className={TD}>
                        {period ? (
                          <>
                            <p>
                              {period.index + 1}
                              {plan.periodCount
                                ? ` de ${plan.periodCount}`
                                : ""}{" "}
                              · {periodRange(period)}
                            </p>
                            <p className="text-slate-500">
                              {endsIn(period.end, today)}
                            </p>
                          </>
                        ) : (
                          <p className="text-slate-500">Sin tramo en curso</p>
                        )}
                        {plan.overdue?.count ? (
                          <p className="font-semibold text-red-700">
                            {plan.overdue.count}{" "}
                            {plan.overdue.count === 1 ? "vencido" : "vencidos"}{" "}
                            del tramo {periodRange(plan.overdue.period)}
                          </p>
                        ) : null}
                      </td>
                      <td className={TD}>
                        {period ? (
                          <div className="space-y-1.5">
                            <ProgressBar progress={period.progress} />
                            <p className="text-slate-700">
                              {progressText(period.progress)}
                            </p>
                          </div>
                        ) : (
                          <p className="text-slate-500">—</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {plans.data?.meta.activePlans ? (
          <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
            {plans.data.meta.activePlans === 1
              ? "Otro plan de este edificio crea sus órdenes de forma automática y no se gestiona desde aquí."
              : `Otros ${plans.data.meta.activePlans} planes de este edificio crean sus órdenes de forma automática y no se gestionan desde aquí.`}
          </p>
        ) : null}
      </Card>

      <Card
        title="Preventivos puntuales abiertos"
        bodyClass=""
        actions={
          <Button
            size="sm"
            icon={Plus}
            onClick={() =>
              navigate(`${ONE_OFF_PATH}${siteId ? `?edificio=${siteId}` : ""}`)
            }
          >
            Crear uno
          </Button>
        }
      >
        {oneOffs.isError ? (
          <ErrorState onRetry={() => void oneOffs.refetch()} />
        ) : !oneOffs.data ? (
          <Skeleton rows={2} />
        ) : oneOffs.data.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate-500">
            No hay preventivos puntuales abiertos en este edificio.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {oneOffs.data.map((oneOff) => (
              <li
                key={oneOff.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm"
              >
                <Link
                  to={planPath(oneOff.id)}
                  className="min-w-0 flex-1 basis-72 font-semibold text-brand hover:underline"
                >
                  {oneOff.name}
                </Link>
                <span className="text-slate-600">{oneOff.group?.name}</span>
                {oneOff.period ? (
                  <span className="text-slate-600">
                    Vence {formatDayMonthYear(oneOff.period.end)}
                  </span>
                ) : null}
                {oneOff.progress ? (
                  <span className="text-slate-700">
                    {progressText(oneOff.progress)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
};
