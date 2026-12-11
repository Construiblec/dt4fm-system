import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Play,
  UserPlus,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AppLayout } from "@/app/layout/AppLayout";
import { WorkDatesCard } from "@/modules/incidentes/components/corrective/WorkDatesCard";
import { PreventiveDocumentationTab } from "@/modules/incidentes/components/PreventiveDocumentationTab";
import {
  getPreventiveStatusLabel,
  getPreventiveStatusPill,
} from "@/modules/incidentes/constants/preventiveStatus";
import { MaintenanceEvidence } from "@/modules/supervisor-mantenimiento/components/MaintenanceEvidence";
import { PlannedStartSheet } from "@/modules/supervisor-mantenimiento/components/PlannedStartSheet";
import { PreventiveAssignSheet } from "@/modules/supervisor-mantenimiento/components/PreventiveAssignSheet";
import { PreventiveSummaryCard } from "@/modules/supervisor-mantenimiento/components/PreventiveSummaryCard";
import { SupervisedChecklistCard } from "@/modules/supervisor-mantenimiento/components/SupervisedChecklistCard";
import {
  getApiErrorMessage,
  getMaintenanceDetail,
  getMaintenanceEvidence,
  resumePreventive,
} from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import type {
  MaintenanceEvidence as MaintenanceEvidenceItem,
  SupervisedMaintenance,
} from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";
import {
  getPreventiveActions,
  getPreventiveNotice,
} from "@/modules/supervisor-mantenimiento/utils/preventiveDetailRules";
import { ActionNotice } from "@/shared/components/ActionNotice";
import { DetailTabs } from "@/shared/components/DetailTabs";
import { NotesLogCard } from "@/shared/components/NotesLogCard";

type Tab = "work" | "documentation";
type Modal = "assign" | "reassign" | "planned-start" | null;

const TABS: { value: Tab; label: string }[] = [
  { value: "work", label: "Trabajo" },
  { value: "documentation", label: "Documentación" },
];

const primaryButton =
  "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 text-[15px] font-semibold text-white shadow-sm transition hover:bg-brand-hover focus:outline-none focus-visible:ring-4 focus-visible:ring-brand/30 disabled:opacity-60";
const secondaryButton =
  "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 text-[15px] font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-slate-900/10";

/** Detalle del preventivo para el supervisor; el correctivo tiene su propia página. */
export const PreventiveSupervisorDetailPage = () => {
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const maintenanceKind = "preventive" as const;

  const [maintenance, setMaintenance] = useState<SupervisedMaintenance | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("work");
  const [modal, setModal] = useState<Modal>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<MaintenanceEvidenceItem[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(true);
  // Cada avance consume la actividad del paso: si una segunda petición sale
  // antes de que vuelva la primera, llega con un id ya gastado y openMAINT
  // responde con un volcado de Java. Este cerrojo lo evita.
  const [resuming, setResuming] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await getMaintenanceDetail(maintenanceKind, Number(id));
      setMaintenance(response.data);
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo cargar el mantenimiento"));
    } finally {
      setLoading(false);
    }
  }, [id, maintenanceKind]);

  useEffect(() => {
    void load();
  }, [load]);

  // La evidencia se pide aparte para que las fotos no retrasen el detalle, y un
  // fallo al traerlas no impida supervisar el mantenimiento.
  useEffect(() => {
    let cancelled = false;

    const loadEvidence = async () => {
      setEvidenceLoading(true);

      try {
        const response = await getMaintenanceEvidence(
          maintenanceKind,
          Number(id),
        );
        if (!cancelled) setEvidence(response.data);
      } catch {
        if (!cancelled) setEvidence([]);
      } finally {
        if (!cancelled) setEvidenceLoading(false);
      }
    };

    void loadEvidence();

    return () => {
      cancelled = true;
    };
  }, [id, maintenanceKind]);

  const applyUpdate = (updated: SupervisedMaintenance, message: string) => {
    // Las acciones no devuelven la lista de operación: se conserva la leída
    setMaintenance((current) => ({
      ...updated,
      checklist: updated.checklist ?? current?.checklist,
    }));
    setModal(null);
    setBanner(message);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const resume = async () => {
    if (!maintenance || resuming) return;

    try {
      setResuming(true);
      const response = await resumePreventive(maintenance.id);
      applyUpdate(response.data, "Mantenimiento reanudado.");
    } catch (err) {
      setError(getApiErrorMessage(err, "No se pudo reanudar el mantenimiento"));
    } finally {
      setResuming(false);
    }
  };

  const actions = maintenance ? getPreventiveActions(maintenance) : null;
  const notice = maintenance ? getPreventiveNotice(maintenance) : null;

  return (
    <AppLayout className="bg-[#f1f1f2]">
      <main className="min-h-screen bg-[#f1f1f2]">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => navigate("/supervisor-mantenimiento")}
                aria-label="Volver"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-700 transition hover:bg-slate-200"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div>
                <p className="text-sm font-medium text-slate-600">Preventivo</p>
                <h1 className="text-lg font-bold text-slate-900">
                  {maintenance?.number ?? "Detalle"}
                </h1>
              </div>
            </div>

            {maintenance ? (
              <span className={getPreventiveStatusPill(maintenance.statusCode)}>
                {getPreventiveStatusLabel(
                  maintenance.statusCode,
                  maintenance.status,
                )}
              </span>
            ) : null}
          </div>
        </header>

        <div
          className={`space-y-5 px-4 py-5 ${tab === "documentation" ? "pb-28" : ""}`}
        >
          {loading && !maintenance ? (
            <section className="rounded-3xl bg-white p-5 text-sm text-slate-600 shadow-sm">
              Cargando mantenimiento...
            </section>
          ) : null}

          {error ? (
            <section
              role="alert"
              className="rounded-3xl bg-red-50 p-4 text-sm text-red-700"
            >
              {error}
            </section>
          ) : null}

          {banner ? (
            <section
              role="status"
              className="flex items-start gap-3 rounded-3xl bg-emerald-50 p-4 text-sm text-emerald-800"
            >
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />
              <p>{banner}</p>
            </section>
          ) : null}

          {maintenance && actions ? (
            <>
              {notice ? <ActionNotice {...notice} /> : null}

              <PreventiveSummaryCard maintenance={maintenance} />

              <DetailTabs
                label="Secciones del preventivo"
                tabs={TABS}
                value={tab}
                onChange={setTab}
              />

              {tab === "work" ? (
                <>
                  <WorkDatesCard
                    plannedStart={maintenance.plannedStart}
                    execStartDate={maintenance.execStartDate}
                    execEndDate={maintenance.execEndDate}
                  />
                  {evidenceLoading || evidence.length > 0 ? (
                    <MaintenanceEvidence
                      images={evidence}
                      loading={evidenceLoading}
                    />
                  ) : null}
                  <SupervisedChecklistCard items={maintenance.checklist ?? []} />
                  <NotesLogCard
                    entries={maintenance.log}
                    emptyMessage={
                      actions.canAssign
                        ? "Aún no hay notas. Puedes dejar una al asignar el mantenimiento."
                        : undefined
                    }
                  />

                  <div className="space-y-3 pt-1">
                    {actions.canAssign ? (
                      <button
                        type="button"
                        onClick={() => setModal("assign")}
                        className={primaryButton}
                      >
                        <UserPlus className="h-4 w-4" aria-hidden />
                        Asignar responsable
                      </button>
                    ) : null}

                    {actions.canResume ? (
                      <button
                        type="button"
                        onClick={() => void resume()}
                        disabled={resuming}
                        className={primaryButton}
                      >
                        <Play className="h-4 w-4" aria-hidden />
                        {resuming ? "Reanudando..." : "Reanudar mantenimiento"}
                      </button>
                    ) : null}

                    {actions.canPlanStart ? (
                      <button
                        type="button"
                        onClick={() => setModal("planned-start")}
                        className={secondaryButton}
                      >
                        <CalendarClock className="h-4 w-4" aria-hidden />
                        {maintenance.plannedStart
                          ? "Cambiar inicio previsto"
                          : "Planificar inicio"}
                      </button>
                    ) : null}

                    {actions.canReassign ? (
                      <button
                        type="button"
                        onClick={() => setModal("reassign")}
                        className={secondaryButton}
                      >
                        <Users className="h-4 w-4" aria-hidden />
                        Reasignar responsable
                      </button>
                    ) : null}
                  </div>
                </>
              ) : null}

              <PreventiveDocumentationTab
                id={id}
                active={tab === "documentation"}
                canManage={!maintenance.isClosed}
              />
            </>
          ) : null}
        </div>
      </main>

      {maintenance && (modal === "assign" || modal === "reassign") ? (
        <PreventiveAssignSheet
          maintenance={maintenance}
          mode={modal}
          onClose={() => setModal(null)}
          onSuccess={(updated) =>
            applyUpdate(
              updated,
              modal === "assign"
                ? `Asignado a ${updated.assignee?.name ?? "el responsable"}.`
                : `Reasignado a ${updated.assignee?.name ?? "el responsable"}.`,
            )
          }
        />
      ) : null}

      {maintenance && modal === "planned-start" ? (
        <PlannedStartSheet
          maintenance={maintenance}
          onClose={() => setModal(null)}
          onSuccess={(updated) =>
            applyUpdate(updated, "Inicio previsto guardado.")
          }
        />
      ) : null}
    </AppLayout>
  );
};
