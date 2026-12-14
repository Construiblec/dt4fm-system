import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, History } from "lucide-react";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  TD,
  TH,
} from "@/modules/coordinador/components/ui";
import { formatDayMonthYear } from "@/shared/utils/dateUtils";
import { useTargetHistory } from "../hooks/usePlanning";
import { PLANS_PATH } from "../routes";
import type { TargetType } from "../types";

const THIS: Record<TargetType, string> = {
  asset: "este equipo",
  unit: "esta unidad",
  common_area: "esta área comunal",
};

export const TargetHistoryPage = () => {
  const { type = "", id } = useParams();
  const navigate = useNavigate();
  const history = useTargetHistory(type, Number(id));

  if (history.isError) {
    return <ErrorState onRetry={() => void history.refetch()} />;
  }
  if (!history.data) return <Skeleton rows={6} />;

  const { target, lastDoneAt, preventives } = history.data;

  return (
    <>
      <nav aria-label="Ruta" className="text-sm text-slate-500">
        <Link to={PLANS_PATH} className="text-brand hover:underline">
          Planes preventivos
        </Link>{" "}
        / Historial
      </nav>

      <PageHeader
        title={target.name}
        subtitle={`Historial de preventivos de ${THIS[target.type]}`}
        actions={
          <Button icon={ArrowLeft} onClick={() => navigate(-1)}>
            Volver
          </Button>
        }
      />

      <Card>
        <p className="text-sm font-semibold text-slate-600">
          Última vez realizado
        </p>
        <p className="text-xl font-bold">
          {formatDayMonthYear(lastDoneAt, "Nunca")}
        </p>
      </Card>

      <Card title="Preventivos" bodyClass="">
        {preventives.length === 0 ? (
          <EmptyState icon={History} title="Aún no tiene preventivos" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-slate-100 bg-slate-50">
                <tr>
                  <th scope="col" className={TH}>
                    Preventivo
                  </th>
                  <th scope="col" className={TH}>
                    Plan
                  </th>
                  <th scope="col" className={TH}>
                    Fecha límite
                  </th>
                  <th scope="col" className={TH}>
                    Estado
                  </th>
                  <th scope="col" className={TH}>
                    Resultado
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preventives.map((pm) => (
                  <tr key={pm.id}>
                    <th
                      scope="row"
                      className={`${TD} text-left font-semibold tabular-nums`}
                    >
                      {pm.number ?? "—"}
                    </th>
                    <td className={TD}>{pm.plan?.name ?? "—"}</td>
                    <td className={TD}>{formatDayMonthYear(pm.dueDate)}</td>
                    <td className={TD}>{pm.statusLabel ?? "—"}</td>
                    <td className={`${TD} text-slate-700`}>
                      {pm.execEndDate
                        ? `${formatDayMonthYear(pm.execEndDate)}${pm.assignee ? ` · ${pm.assignee.name}` : ""}`
                        : (pm.assignee?.name ?? "—")}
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
