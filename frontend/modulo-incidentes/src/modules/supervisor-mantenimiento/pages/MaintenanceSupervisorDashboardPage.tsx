import { ClipboardList } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHeader, Segmented } from "@/modules/coordinador/components/ui";
import { ListStateMessage } from "@/modules/incidentes/components/ListStateMessage";
import { SupervisionFilters } from "@/modules/supervisor-mantenimiento/components/SupervisionFilters";
import { useSupervisedMaintenances } from "@/modules/supervisor-mantenimiento/hooks/useSupervisedMaintenances";
import type { MaintenanceKind } from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";
import {
  toCardData,
  toCorrectiveCardData,
} from "@/modules/supervisor-mantenimiento/utils/toMaintenanceCard";
import { CorrectiveCard } from "@/shared/components/CorrectiveCard";
import { MaintenanceCard } from "@/shared/components/MaintenanceCard";
import { Pagination } from "@/shared/components/Pagination";

const Tile = ({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: string;
}) => (
  <div className={`flex-1 basis-40 rounded-2xl px-5 py-4 shadow-sm ${tone}`}>
    <p className="text-sm font-semibold opacity-80">{label}</p>
    <p className="text-3xl font-bold tabular-nums">{value}</p>
  </div>
);

export const MaintenanceSupervisorDashboardPage = () => {
  // El deep link de una notificación preselecciona el tipo: ?kind=preventive
  const [searchParams] = useSearchParams();
  const [kind, setKind] = useState<MaintenanceKind>(() =>
    searchParams.get("kind") === "preventive" ? "preventive" : "corrective",
  );

  const {
    items,
    total,
    pendingReview,
    unassigned,
    loading,
    error,
    status,
    changeStatus,
    showCompleted,
    changeShowCompleted,
    from,
    to,
    applyDateRange,
    clearFilters,
    page,
    setPage,
    totalPages,
  } = useSupervisedMaintenances(kind);

  const switchKind = (next: MaintenanceKind) => {
    if (next === kind) return;
    // El filtro de estado no es compartido: los códigos difieren entre flujos.
    clearFilters();
    setKind(next);
  };

  return (
    <>
      <PageHeader
        title="Correctivos y preventivos"
        subtitle="Lo que hay que asignar, revisar y seguir en mantenimiento."
      />

      <Segmented
        label="Tipo de mantenimiento"
        value={kind}
        onChange={switchKind}
        options={[
          { value: "corrective", label: "Correctivos" },
          { value: "preventive", label: "Preventivos" },
        ]}
      />

      <div className="flex flex-wrap gap-3">
        <Tile label="Total" value={total} tone="bg-white text-slate-900" />
        {/* Trabajo pendiente de despachar; no depende del filtro activo */}
        {unassigned !== null ? (
          <Tile
            label="Sin asignar"
            value={unassigned}
            tone="bg-rose-50 text-rose-700"
          />
        ) : null}
        {/* El preventivo no tiene paso de revisión: el backend manda null */}
        {pendingReview !== null ? (
          <Tile
            label="Por revisar"
            value={pendingReview}
            tone="bg-amber-50 text-amber-700"
          />
        ) : null}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <SupervisionFilters
          kind={kind}
          status={status}
          onStatusChange={changeStatus}
          showCompleted={showCompleted}
          onShowCompletedChange={changeShowCompleted}
          from={from}
          to={to}
          onDateRangeApply={applyDateRange}
          onClear={clearFilters}
        />

        <section className="min-w-0 space-y-4" aria-label="Mantenimientos">
          <ListStateMessage
            loading={loading}
            error={error}
            isEmpty={items.length === 0}
            hasNoMatches={items.length === 0}
            loadingMessage="Cargando mantenimientos..."
            emptyMessage="No hay mantenimientos con los filtros actuales"
            noMatchesMessage="No hay mantenimientos con los filtros actuales"
          />

          {!loading && !error && items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-white p-8 text-center shadow-sm">
              <ClipboardList className="h-10 w-10 text-slate-300" />
            </div>
          ) : null}

          {!loading && !error && items.length > 0 ? (
            <>
              <ul
                role="list"
                className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3"
              >
                {items.map((maintenance) => (
                  <li key={`${maintenance.kind}-${maintenance.id}`}>
                    {maintenance.kind === "corrective" ? (
                      <CorrectiveCard
                        data={toCorrectiveCardData(maintenance)}
                        perspective="supervisor"
                        to={`/supervisor-mantenimiento/corrective/${maintenance.id}`}
                      />
                    ) : (
                      <MaintenanceCard
                        maintenance={toCardData(maintenance)}
                        perspective="supervisor"
                        to={`/supervisor-mantenimiento/${maintenance.kind}/${maintenance.id}`}
                      />
                    )}
                  </li>
                ))}
              </ul>

              <Pagination
                currentPage={page}
                totalPages={totalPages}
                onChange={setPage}
              />
            </>
          ) : null}
        </section>
      </div>
    </>
  );
};
