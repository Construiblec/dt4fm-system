import { AppLayout } from "@/app/layout/AppLayout";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AppHeader } from "@/shared/components/AppHeader";
import { isSupplier } from "@/shared/auth/session";
import { FloatingReportButton } from "@/modules/incidentes/components/FloatingReportButton";
import { CleaningTaskCard } from "@/modules/incidentes/components/CleaningTaskCard";
import { ListStateMessage } from "@/modules/incidentes/components/ListStateMessage";
import {
  MaintenanceFilters,
  type MaintenanceStatusFilter,
} from "@/modules/incidentes/components/MaintenanceFilters";
import { CleaningFilters } from "@/modules/incidentes/components/CleaningFilters";
import { PreventiveFilters } from "@/modules/incidentes/components/PreventiveFilters";
import { getCorrectiveBlockedReason } from "@/modules/incidentes/constants/correctiveStatus";
import { CorrectiveCard } from "@/shared/components/CorrectiveCard";
import { MaintenanceCard } from "@/shared/components/MaintenanceCard";
import { useListPagination } from "@/modules/incidentes/hooks/useListPagination";
import { useMyPreventiveMaintenances } from "@/modules/incidentes/hooks/useMyPreventiveMaintenances";
import { getMyIncidents } from "@/modules/incidentes/services/incidentsService";
import { filterMyIncidents } from "@/modules/incidentes/utils/filterMyIncidents";
import { sortTasksForOperator } from "@/modules/incidentes/utils/sortCleaningTasks";
import {
  filterOperatorTasks,
  localDay,
} from "@/modules/incidentes/utils/operatorCleaningFilter";
import { formatDate } from "@/shared/utils/dateUtils";
import { fetchMyCleaningTasks } from "@/modules/incidentes/services/cleaningTasksService";
import type { Incident } from "@/modules/incidentes/types/Incident";
import type { CleaningTask } from "@/modules/incidentes/types/CleaningTask";
import {
  isActiveCleaningTaskPhase,
  useCleaningTaskExecutionStore,
} from "@/store/cleaningTaskExecutionStore";
import { Pagination } from "@/shared/components/Pagination";
import { CorrectionCard } from "@/modules/supervisor/components/CorrectionCard";
import { useMyCorrections } from "@/modules/supervisor/hooks/useMyCorrections";

type Tab = "maintenance" | "cleaning";
type MaintenanceKind = "corrective" | "preventive";

const ITEMS_PER_PAGE = 5;

export const DashboardPage = () => {
  const supplierUser = useMemo(() => isSupplier(), []);
  const syncActiveTask = useCleaningTaskExecutionStore(
    (state) => state.syncActiveTask,
  );
  const clearActiveTask = useCleaningTaskExecutionStore(
    (state) => state.clearActiveTask,
  );
  const releaseActiveTask = useCleaningTaskExecutionStore(
    (state) => state.releaseActiveTask,
  );
  const contextTaskId = useCleaningTaskExecutionStore(
    (state) => state.contextTaskId,
  );

  // ── Tab activo ──────────────────────────────────────────────────────────────
  // Los sub-tabs viven en memoria, así que el deep link de una notificación los
  // preselecciona por query param: /dashboard?tab=cleaning&kind=preventive
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<Tab>(() =>
    searchParams.get("tab") === "cleaning" ? "cleaning" : "maintenance",
  );
  const [maintenanceKind, setMaintenanceKind] = useState<MaintenanceKind>(() =>
    searchParams.get("kind") === "preventive" ? "preventive" : "corrective",
  );

  // ── Estado: incidentes de mantenimiento correctivo ─────────────────────────
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Los filtros no desaparecen al recargar ni si no queda nada abierto.
  const [incidentsLoaded, setIncidentsLoaded] = useState(false);

  // Filtros de mantenimiento correctivo
  const [priorityFilter, setPriorityFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] =
    useState<MaintenanceStatusFilter>("ALL");
  // Aprobados y cancelados quedan ocultos salvo que el técnico lo pida.
  const [showCompleted, setShowCompleted] = useState(false);

  // ── Estado: mantenimientos preventivos ─────────────────────────────────────
  // Se cargan solo al abrir el sub-tab, no al montar el dashboard.
  const {
    maintenances: preventives,
    loading: preventiveLoading,
    error: preventiveError,
  } = useMyPreventiveMaintenances(
    activeTab === "maintenance" && maintenanceKind === "preventive",
  );
  const [preventiveStatusFilter, setPreventiveStatusFilter] =
    useState<string>("ALL");

  // ── Estado: tareas de limpieza ─────────────────────────────────────────────
  const [cleaningTasks, setCleaningTasks] = useState<CleaningTask[]>([]);
  const [cleaningLoading, setCleaningLoading] = useState(true);
  const [cleaningError, setCleaningError] = useState<string | null>(null);

  // Correcciones que le asignó el supervisor: van aparte de las limpiezas
  // porque no dependen del día ni de la fase elegidos.
  const { corrections, isError: correctionsError } =
    useMyCorrections(!supplierUser);

  // Filtros de limpieza. `null` es hoy: se recalcula en cada render para que,
  // pasada la medianoche, la vista por defecto siga siendo el día en curso.
  const [phaseFilter, setPhaseFilter] = useState<string>("ALL");
  const [cleaningDay, setCleaningDay] = useState<string | null>(null);
  const today = localDay(new Date()) as string;
  const viewDay = cleaningDay ?? today;

  // ── Carga de datos ─────────────────────────────────────────────────────────
  // Apagado el toggle, el backend ya excluye lo cerrado; así el tope de 50 no
  // se llena con completados. `cancelled` descarta respuestas de un toggle viejo.
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await getMyIncidents(!showCompleted);
        if (cancelled) return;
        setIncidents(data);
        setIncidentsLoaded(true);
      } catch {
        if (!cancelled) setError("No se pudieron cargar los incidentes");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [showCompleted]);

  useEffect(() => {
    // Los proveedores no manejan limpiezas; evitar la llamada.
    if (supplierUser) {
      setCleaningLoading(false);
      return;
    }

    const load = async () => {
      try {
        setCleaningLoading(true);
        setCleaningError(null);
        const data = await fetchMyCleaningTasks();
        setCleaningTasks(data);
      } catch {
        setCleaningError("No se pudieron cargar las tareas de limpieza");
      } finally {
        setCleaningLoading(false);
      }
    };

    void load();
  }, [supplierUser]);

  // ── Sincronización con el store de tarea activa ────────────────────────────
  useEffect(() => {
    if (supplierUser) return;
    if (cleaningLoading) return;

    if (cleaningError) {
      clearActiveTask();
      return;
    }

    const backendActiveTask = cleaningTasks.find((task) =>
      isActiveCleaningTaskPhase(task.phase),
    );

    if (!backendActiveTask) {
      // Una tarea pausada tampoco está activa, pero su checklist, observaciones y
      // foto deben sobrevivir hasta que se reanude.
      const isContextTaskPaused = cleaningTasks.some(
        (task) => task.id === contextTaskId && task.isPaused,
      );

      if (isContextTaskPaused) {
        releaseActiveTask();
        return;
      }

      clearActiveTask();
      return;
    }

    syncActiveTask({
      id: backendActiveTask.id,
      taskNumber: backendActiveTask.taskNumber,
      description: backendActiveTask.description,
      phase: backendActiveTask.phase,
      actualStartTime:
        backendActiveTask.actualStartTime ?? new Date().toISOString(),
      // Cero del cronómetro según OpenMAINT. Sin esto, una ventana recién abierta
      // no tenía de dónde sacarlo y empezaba a contar desde cero.
      sessionStartedAt: backendActiveTask.sessionStartedAt,
      sessionBaseMinutes: backendActiveTask.sessionBaseMinutes ?? 0,
      accumulatedMinutes: backendActiveTask.executionTime ?? 0,
      plannedStartTime: backendActiveTask.plannedStartTime,
      plannedEndTime: backendActiveTask.plannedEndTime,
      unitDescription:
        backendActiveTask.unit?.description ?? backendActiveTask.description,
    });

  }, [
    supplierUser,
    cleaningLoading,
    cleaningError,
    cleaningTasks,
    clearActiveTask,
    contextTaskId,
    releaseActiveTask,
    syncActiveTask,
  ]);

  // ── Filtrado ───────────────────────────────────────────────────────────────
  const filteredIncidents = filterMyIncidents(incidents, {
    priority: priorityFilter,
    status: statusFilter,
    showCompleted,
  });

  const filteredPreventives = preventives.filter(
    (maintenance) =>
      preventiveStatusFilter === "ALL" ||
      maintenance.statusCode === preventiveStatusFilter,
  );

  // Las del día elegido (en hoy, también las en curso de otro día); las
  // completadas solo con su fase. En ejecución o en pausa primero; después, de
  // la más reciente a la más antigua.
  const filteredCleaningTasks = sortTasksForOperator(
    filterOperatorTasks(cleaningTasks, {
      phase: phaseFilter,
      day: viewDay,
      today,
    }),
  );

  // ── Paginación ─────────────────────────────────────────────────────────────
  const maintenancePagination = useListPagination(
    filteredIncidents,
    ITEMS_PER_PAGE,
    `${priorityFilter}|${statusFilter}|${showCompleted}`,
  );

  const preventivePagination = useListPagination(
    filteredPreventives,
    ITEMS_PER_PAGE,
    preventiveStatusFilter,
  );

  const cleaningPagination = useListPagination(
    filteredCleaningTasks,
    ITEMS_PER_PAGE,
    `${phaseFilter}|${viewDay}`,
  );

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <AppLayout className="bg-gray-100">
      <main className="min-h-screen flex flex-col bg-gray-100">
        <AppHeader />

        {/* Deja pasar el botón flotante; la barra inferior la reserva AppLayout. */}
        <section className="flex-1 px-4 pb-20">
          <div className="mx-auto w-full max-w-sm space-y-5">
            <h1 className="text-center text-2xl font-bold text-slate-900">
              {supplierUser ? "Mantenimientos" : "Mantenimiento y Limpieza"}
            </h1>

            <h2 className="text-xl font-bold text-slate-900">Mis tareas</h2>

            {/* Tab switcher — oculto para proveedores (solo ven mantenimiento) */}
            {!supplierUser && (
              <div className="flex rounded-xl bg-white p-1 shadow-sm">
                <button
                  type="button"
                  onClick={() => setActiveTab("maintenance")}
                  className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${activeTab === "maintenance"
                    ? "bg-slate-900 text-white"
                    : "text-slate-500 hover:text-slate-700"
                    }`}
                >
                  Mantenimiento
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("cleaning")}
                  className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${activeTab === "cleaning"
                    ? "bg-slate-900 text-white"
                    : "text-slate-500 hover:text-slate-700"
                    }`}
                >
                  Limpieza
                  {/* El dashboard abre en Mantenimiento: sin esto, las correcciones no se ven. */}
                  {corrections.length > 0 ? (
                    <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-bold text-white">
                      <span className="sr-only">, correcciones pendientes: </span>
                      {corrections.length}
                    </span>
                  ) : null}
                </button>
              </div>
            )}

            {/* ── Tab: Mantenimiento ─────────────────────────────────────── */}
            {activeTab === "maintenance" ? (
              <>
                {/* Sub-tabs: correctivo / preventivo */}
                <div className="flex rounded-xl bg-white p-1 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setMaintenanceKind("corrective")}
                    className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${maintenanceKind === "corrective"
                      ? "bg-brand/10 text-brand"
                      : "text-slate-500 hover:text-slate-700"
                      }`}
                  >
                    Correctivo
                  </button>
                  <button
                    type="button"
                    onClick={() => setMaintenanceKind("preventive")}
                    className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${maintenanceKind === "preventive"
                      ? "bg-brand/10 text-brand"
                      : "text-slate-500 hover:text-slate-700"
                      }`}
                  >
                    Preventivo
                  </button>
                </div>

                {/* ── Correctivo ─────────────────────────────────────────── */}
                {maintenanceKind === "corrective" ? (
                  <>
                    {incidentsLoaded && !error ? (
                      <MaintenanceFilters
                        priorityFilter={priorityFilter}
                        statusFilter={statusFilter}
                        showCompleted={showCompleted}
                        onShowCompletedChange={setShowCompleted}
                        onPriorityChange={setPriorityFilter}
                        onStatusChange={setStatusFilter}
                        onClear={() => {
                          setPriorityFilter("ALL");
                          setStatusFilter("ALL");
                          setShowCompleted(false);
                        }}
                      />
                    ) : null}

                    <ListStateMessage
                      loading={loading}
                      error={error}
                      isEmpty={incidents.length === 0}
                      hasNoMatches={filteredIncidents.length === 0}
                      loadingMessage="Cargando incidentes..."
                      emptyMessage="No tienes incidentes asignados"
                      noMatchesMessage="No hay incidentes que coincidan con los filtros"
                    />

                    {!loading && !error && filteredIncidents.length > 0 ? (
                      <>
                        <ul role="list" className="space-y-4">
                          {maintenancePagination.pageItems.map((incident) => (
                            <li key={incident.id}>
                              <CorrectiveCard
                                data={{
                                  id: incident.id,
                                  number: incident.number,
                                  subject: incident.subject ?? incident.location,
                                  statusCode: incident.statusCode,
                                  status: incident.status,
                                  site: incident.building,
                                  floor: incident.floor ?? null,
                                  area: incident.area ?? null,
                                  reporter: null,
                                  assignee: null,
                                  priorityCode:
                                    incident.priorityCode ?? incident.priority,
                                  openingDate: incident.createdAt,
                                  plannedStart: incident.plannedStart,
                                  execStartDate: incident.execStartDate ?? null,
                                  execEndDate: incident.execEndDate ?? null,
                                }}
                                perspective="operator"
                                to={`/incidents/${incident.id}`}
                                actionLabel={
                                  incident.statusCode === "Execution"
                                    ? "Continuar"
                                    : "Ver detalle"
                                }
                                // El técnico solo entra a lo que está en ejecución;
                                // el motivo se ajusta al estado real de la tarea.
                                disabledReason={getCorrectiveBlockedReason(
                                  incident.statusCode,
                                )}
                              />
                            </li>
                          ))}
                        </ul>
                        <Pagination
                          currentPage={maintenancePagination.page}
                          totalPages={maintenancePagination.totalPages}
                          onChange={maintenancePagination.setPage}
                        />
                      </>
                    ) : null}
                  </>
                ) : null}

                {/* ── Preventivo ─────────────────────────────────────────── */}
                {maintenanceKind === "preventive" ? (
                  <>
                    {!preventiveLoading &&
                      !preventiveError &&
                      preventives.length > 0 ? (
                      <PreventiveFilters
                        statusFilter={preventiveStatusFilter}
                        onStatusChange={setPreventiveStatusFilter}
                        onClear={() => setPreventiveStatusFilter("ALL")}
                      />
                    ) : null}

                    <ListStateMessage
                      loading={preventiveLoading}
                      error={preventiveError}
                      isEmpty={preventives.length === 0}
                      hasNoMatches={filteredPreventives.length === 0}
                      loadingMessage="Cargando mantenimientos preventivos..."
                      emptyMessage="No tienes mantenimientos preventivos asignados"
                      noMatchesMessage="No hay mantenimientos que coincidan con los filtros"
                    />

                    {!preventiveLoading &&
                      !preventiveError &&
                      filteredPreventives.length > 0 ? (
                      <>
                        <div className="space-y-4">
                          {preventivePagination.pageItems.map((maintenance) => {
                            // Reanudar un suspendido se hace en OpenMAINT
                            const isSuspended =
                              maintenance.statusCode === "Suspension";

                            return (
                              <MaintenanceCard
                                key={maintenance.id}
                                maintenance={{
                                  id: maintenance.id,
                                  number: maintenance.number,
                                  subject: maintenance.subject,
                                  statusCode: maintenance.statusCode,
                                  status: maintenance.status,
                                  site: maintenance.site,
                                  target: maintenance.equipment,
                                  assignee: null,
                                  priorityCode: null,
                                  plannedStart: maintenance.expectedStartDate,
                                  dueDate: maintenance.dueDate,
                                  execStartDate: maintenance.execStartDate,
                                  execEndDate: maintenance.execEndDate,
                                  suspensionReason: null,
                                  isOverdue: maintenance.isOverdue,
                                }}
                                perspective="operator"
                                to={`/preventive-maintenance/${maintenance.id}`}
                                disabledReason={
                                  isSuspended
                                    ? "Pendiente de reanudación"
                                    : null
                                }
                              />
                            );
                          })}
                        </div>
                        <Pagination
                          currentPage={preventivePagination.page}
                          totalPages={preventivePagination.totalPages}
                          onChange={preventivePagination.setPage}
                        />
                      </>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}

            {/* ── Tab: Limpieza (oculto para proveedores) ─────────────────── */}
            {!supplierUser && activeTab === "cleaning" ? (
              <>
                {corrections.length > 0 ? (
                  <section aria-labelledby="corrections-title" className="space-y-3">
                    <h3
                      id="corrections-title"
                      className="text-base font-bold text-slate-900"
                    >
                      Correcciones ({corrections.length})
                    </h3>
                    <div className="space-y-4">
                      {corrections.map((correction) => (
                        <CorrectionCard key={correction.id} correction={correction} />
                      ))}
                    </div>
                  </section>
                ) : null}
                {correctionsError ? (
                  <p className="text-xs text-slate-500">
                    No se pudieron cargar tus correcciones.
                  </p>
                ) : null}

                {!cleaningLoading &&
                  !cleaningError &&
                  cleaningTasks.length > 0 ? (
                  <CleaningFilters
                    phaseFilter={phaseFilter}
                    onPhaseChange={setPhaseFilter}
                    day={viewDay}
                    today={today}
                    onDayChange={(day) =>
                      setCleaningDay(day === today ? null : day)
                    }
                    onClear={() => {
                      setPhaseFilter("ALL");
                      setCleaningDay(null);
                    }}
                  />
                ) : null}

                <ListStateMessage
                  loading={cleaningLoading}
                  error={cleaningError}
                  isEmpty={cleaningTasks.length === 0}
                  hasNoMatches={filteredCleaningTasks.length === 0}
                  loadingMessage="Cargando tareas de limpieza..."
                  emptyMessage="No tienes tareas de limpieza asignadas"
                  noMatchesMessage={`${
                    viewDay === today
                      ? "No tienes limpiezas para hoy"
                      : `No hay limpiezas el ${formatDate(viewDay)}`
                  }${phaseFilter === "ALL" ? "" : " con ese filtro"}`}
                />

                {!cleaningLoading &&
                  !cleaningError &&
                  filteredCleaningTasks.length > 0 ? (
                  <>
                    <div className="space-y-4">
                      {cleaningPagination.pageItems.map((task) => (
                        <CleaningTaskCard key={task.id} {...task} />
                      ))}
                    </div>
                    <Pagination
                      currentPage={cleaningPagination.page}
                      totalPages={cleaningPagination.totalPages}
                      onChange={cleaningPagination.setPage}
                    />
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        </section>

        <FloatingReportButton />
      </main>
    </AppLayout>
  );
};
