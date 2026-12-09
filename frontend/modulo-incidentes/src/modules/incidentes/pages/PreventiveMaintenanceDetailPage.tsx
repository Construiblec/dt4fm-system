import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Image as ImageIcon,
  Paperclip,
  PauseCircle,
} from "lucide-react";
import { AppLayout } from "@/app/layout/AppLayout";
import { UploadFab } from "@/shared/components/UploadFab";
import { AttachmentListSection } from "@/modules/incidentes/components/AttachmentListSection";
import { PreventiveChecklist } from "@/modules/incidentes/components/PreventiveChecklist";
import { PreventiveDetailTabs } from "@/modules/incidentes/components/PreventiveDetailTabs";
import type { PreventiveDetailTab } from "@/modules/incidentes/components/PreventiveDetailTabs";
import { PreventiveDocumentsSection } from "@/modules/incidentes/components/PreventiveDocumentsSection";
import { PreventiveHistorySection } from "@/modules/incidentes/components/PreventiveHistorySection";
import { PreventivePreStart } from "@/modules/incidentes/components/PreventivePreStart";
import { SuspendMaintenanceModal } from "@/modules/incidentes/components/SuspendMaintenanceModal";
import { UploadDocumentSheet } from "@/modules/incidentes/components/UploadDocumentSheet";
import { PREVENTIVE_UPLOAD_ENABLED } from "@/modules/incidentes/constants/preventiveDocuments";
import {
  getPreventiveStatusLabel,
  getPreventiveStatusPill,
} from "@/modules/incidentes/constants/preventiveStatus";
import { usePreventiveChecklist } from "@/modules/incidentes/hooks/usePreventiveChecklist";
import { usePreventiveMaintenanceAttachments } from "@/modules/incidentes/hooks/usePreventiveMaintenanceAttachments";
import { usePreventiveMaintenanceDocuments } from "@/modules/incidentes/hooks/usePreventiveMaintenanceDocuments";
import { usePreventiveMaintenanceHistory } from "@/modules/incidentes/hooks/usePreventiveMaintenanceHistory";
import {
  groupByEquipment,
  isGroupComplete,
} from "@/modules/incidentes/utils/checklistGroups";
import {
  completePreventiveMaintenance,
  deletePreventiveMaintenanceDocument,
  getSuspensionReasons,
  openPreventiveMaintenance,
  savePreventiveChecklist,
  startPreventiveMaintenance,
  suspendPreventiveMaintenance,
  uploadPreventiveMaintenanceDocument,
} from "@/modules/incidentes/services/preventiveMaintenanceService";
import type {
  PreventiveMaintenanceAttachment,
  PreventiveMaintenanceDetail,
  SuspensionReason,
} from "@/modules/incidentes/types/PreventiveMaintenance";
import { ActionNotice } from "@/shared/components/ActionNotice";
import { ConfirmModal } from "@/shared/components/ConfirmModal";
import { ErrorModal } from "@/shared/components/ErrorModal";
import { LoadingModal } from "@/shared/components/LoadingModal";
import { SuccessModal } from "@/shared/components/SuccessModal";

import { formatMediumDateTime as formatDateTimeUtil } from "@/shared/utils/dateUtils";

const formatDateTime = (value: string | null) => formatDateTimeUtil(value, "—");

type InfoRowProps = {
  label: string;
  value: string | null;
};

const InfoRow = ({ label, value }: InfoRowProps) => (
  <div className="flex items-start justify-between gap-4 rounded-xl bg-slate-50 p-3">
    <span className="text-sm text-slate-500">{label}</span>
    <span className="text-right text-sm font-medium text-slate-900">
      {value ?? "—"}
    </span>
  </div>
);

export const PreventiveMaintenanceDetailPage = () => {
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const [maintenance, setMaintenance] =
    useState<PreventiveMaintenanceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [tab, setTab] = useState<PreventiveDetailTab>("checklist");
  const [showUploadSheet, setShowUploadSheet] = useState(false);
  const {
    entries: historyEntries,
    loading: loadingHistory,
    error: historyError,
  } = usePreventiveMaintenanceHistory(id, tab === "documents");
  const {
    documents,
    loading: loadingDocuments,
    error: documentsError,
  } = usePreventiveMaintenanceDocuments(id, tab === "documents");
  const {
    documents: attachedDocuments,
    loading: loadingAttachments,
    error: attachmentsError,
    replace: replaceAttachments,
  } = usePreventiveMaintenanceAttachments(id, tab === "documents");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [documentToDelete, setDocumentToDelete] =
    useState<PreventiveMaintenanceAttachment | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // En Asignación todavía no se inició: se enseña la pantalla previa y el
  // inicio queda en manos del técnico.
  const isAssigned = maintenance?.statusCode === "Acceptance";
  // Antes de iniciar los documentos son solo de consulta
  const canManageDocuments = maintenance?.isClosed === false && !isAssigned;
  const showUploadFab =
    tab === "documents" && !loading && !error && canManageDocuments;
  const showExecution = tab === "checklist" && !isAssigned;

  const handleDelete = async (attachment: PreventiveMaintenanceAttachment) => {
    try {
      setDocumentToDelete(null);
      setDeletingId(attachment.id);

      replaceAttachments(
        await deletePreventiveMaintenanceDocument(id, attachment.id),
      );
    } catch {
      setUploadError("No se pudo eliminar el documento");
    } finally {
      setDeletingId(null);
    }
  };

  const handleUpload = async (file: File) => {
    try {
      setIsUploading(true);
      setUploadError(null);

      replaceAttachments(await uploadPreventiveMaintenanceDocument(id, file));
      setShowUploadSheet(false);
    } catch {
      setUploadError("No se pudo adjuntar el documento");
    } finally {
      setIsUploading(false);
    }
  };

  // ── Inicio ──────────────────────────────────────────────────────────────────
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const handleStart = async () => {
    try {
      setIsStarting(true);

      // Devuelve el detalle ya en Ejecución y con el inicio real sellado, así
      // que la página pasa sola a la lista de operación.
      setMaintenance(await startPreventiveMaintenance(id));
    } catch {
      setStartError("No se pudo iniciar el mantenimiento preventivo");
    } finally {
      setIsStarting(false);
    }
  };

  // ── Ejecución del checklist y cierre ────────────────────────────────────────
  // Memoizado porque `?? []` daría un array nuevo en cada render mientras el
  // detalle carga, y `usePreventiveChecklist` resembraría las respuestas en bucle.
  const checklistItems = useMemo(
    () => maintenance?.checklist ?? [],
    [maintenance],
  );
  const {
    answers,
    setAnswer,
    completedCount,
    totalCount,
    isComplete,
    payload,
  } = usePreventiveChecklist(checklistItems);
  const [observations, setObservations] = useState("");
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [successOpen, setSuccessOpen] = useState(false);

  // ── Suspensión ──────────────────────────────────────────────────────────────
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [suspensionReasons, setSuspensionReasons] = useState<
    SuspensionReason[]
  >([]);
  const [loadingReasons, setLoadingReasons] = useState(false);
  const reasonsRequested = useRef(false);
  const [isSuspending, setIsSuspending] = useState(false);
  const [suspendError, setSuspendError] = useState<string | null>(null);
  const [suspendSuccessOpen, setSuspendSuccessOpen] = useState(false);

  const canComplete = Boolean(maintenance?.canComplete) && isComplete;

  // Un plan sobre un grupo repite el checklist por equipo
  const equipmentGroups = groupByEquipment(checklistItems);
  const isGrouped = equipmentGroups.length > 1;
  const completedGroups = equipmentGroups.filter((group) =>
    isGroupComplete(group, answers),
  ).length;

  const validationMessage = !maintenance?.canComplete
    ? "Este mantenimiento no está en ejecución, no puede finalizarse."
    : !isComplete
      ? isGrouped
        ? "Completa las actividades de todos los equipos para finalizar."
        : `Completa todas las actividades del checklist (${completedCount}/${totalCount} resueltas)`
      : null;

  const handleConfirmComplete = async () => {
    if (!canComplete || isCompleting) {
      setShowConfirmModal(false);
      return;
    }

    try {
      setShowConfirmModal(false);
      setIsCompleting(true);
      setCompleteError(null);

      // OpenMAINT exige el checklist resuelto antes de permitir el cierre
      await savePreventiveChecklist(id, payload);
      await completePreventiveMaintenance(id, observations);

      setSuccessOpen(true);
    } catch {
      setCompleteError("No se pudo finalizar el mantenimiento preventivo");
    } finally {
      setIsCompleting(false);
    }
  };

  const handleConfirmSuspend = async (reasonId: string, notes: string) => {
    if (isSuspending) {
      return;
    }

    try {
      setShowSuspendModal(false);
      setIsSuspending(true);
      setSuspendError(null);

      // `payload` solo lleva las respondidas; el backend marca el resto como N.D.
      await suspendPreventiveMaintenance(id, {
        reasonId,
        notes,
        items: payload,
      });

      setSuspendSuccessOpen(true);
    } catch {
      setSuspendError("No se pudo suspender el mantenimiento preventivo");
    } finally {
      setIsSuspending(false);
    }
  };

  // Los motivos se piden la primera vez que se abre el modal. El ref evita
  // repetir la petición sin meter el flag de carga en las dependencias, que
  // reejecutaría el efecto y descartaría la respuesta en vuelo.
  useEffect(() => {
    if (!showSuspendModal || reasonsRequested.current) {
      return;
    }

    reasonsRequested.current = true;
    setLoadingReasons(true);

    getSuspensionReasons()
      .then(setSuspensionReasons)
      .catch(() => {
        // Se permite reintentar al reabrir el modal
        reasonsRequested.current = false;
        setSuspendError("No se pudieron cargar los motivos de suspensión");
      })
      .finally(() => setLoadingReasons(false));
  }, [showSuspendModal]);

  useEffect(() => {
    let isMounted = true;

    const load = async () => {
      if (!id) {
        setError("Mantenimiento preventivo no encontrado");
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);

        // Abrir no inicia: uno en Asignación espera a «Iniciar mantenimiento».
        // Sí devuelve a pendientes lo que quedó N.D. tras una suspensión.
        const data = await openPreventiveMaintenance(id);

        if (isMounted) {
          setMaintenance(data);
        }
      } catch {
        if (isMounted) {
          setError("No se pudo cargar el detalle del mantenimiento preventivo");
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      isMounted = false;
    };
  }, [id]);

  return (
    <AppLayout className="bg-[#f1f1f2]">
      <main className="min-h-screen bg-[#f1f1f2]">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-4 py-4 backdrop-blur">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => navigate("/dashboard")}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-700 transition hover:bg-slate-200"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>

              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-400">
                  Preventivo
                </p>
                <h1 className="text-base font-semibold text-slate-900">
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

        {/* El FAB flota sobre el final de la lista, de ahí el respiro extra */}
        <div className={`space-y-5 px-4 py-5 ${showUploadFab ? "pb-28" : ""}`}>
          {loading ? (
            <section className="rounded-3xl bg-white p-5 text-sm text-slate-500 shadow-sm">
              Cargando detalle del mantenimiento...
            </section>
          ) : null}

          {!loading && error ? (
            <section className="rounded-3xl bg-white p-5 text-sm text-red-600 shadow-sm">
              {error}
            </section>
          ) : null}

          {!loading && !error && maintenance ? (
            <>
              {isAssigned ? (
                <ActionNotice
                  tone="blue"
                  title="Tienes este mantenimiento asignado"
                  message="Empieza cuando llegues al sitio. Al iniciar quedará registrada la fecha y hora."
                />
              ) : null}

              {/* Solo visible si la reanudación automática al abrir no se aplicó */}
              {maintenance.statusCode === "Suspension" ? (
                <section className="flex items-start gap-2 rounded-3xl bg-violet-50 p-5 shadow-sm ring-1 ring-violet-200">
                  <PauseCircle className="mt-0.5 h-5 w-5 shrink-0 text-violet-600" />
                  <div>
                    <p className="text-sm font-semibold text-violet-900">
                      Mantenimiento suspendido
                    </p>
                    <p className="mt-1 text-sm text-violet-700">
                      {maintenance.suspensionReason ?? "Sin motivo registrado"}
                    </p>
                  </div>
                </section>
              ) : null}

              <section className="rounded-3xl bg-white p-5 shadow-sm">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-400">
                      Datos del mantenimiento
                    </p>
                    <h2 className="mt-2 text-lg font-semibold text-slate-900">
                      {maintenance.subject ?? "Mantenimiento preventivo"}
                    </h2>
                  </div>

                  {maintenance.isOverdue ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-200">
                      <AlertTriangle className="h-3 w-3" />
                      Vencido
                    </span>
                  ) : null}
                </div>

                <div className="mt-5 space-y-2">
                  <InfoRow label="Equipo" value={maintenance.equipment} />
                  <InfoRow label="Sitio" value={maintenance.site} />
                  <InfoRow label="Equipo de trabajo" value={maintenance.team} />
                  <InfoRow label="Responsable" value={maintenance.assignee} />
                </div>
              </section>

              <section className="rounded-3xl bg-white p-5 shadow-sm">
                <h2 className="text-base font-semibold text-slate-900">
                  Programación
                </h2>

                <div className="mt-4 space-y-2">
                  <InfoRow
                    label="Inicio previsto"
                    value={formatDateTime(maintenance.expectedStartDate)}
                  />
                  <InfoRow
                    label="Fecha límite"
                    value={formatDateTime(maintenance.dueDate)}
                  />
                  {/* Antes de iniciar todavía no existe */}
                  {!isAssigned ? (
                    <InfoRow
                      label="Inicio real"
                      value={formatDateTime(maintenance.execStartDate)}
                    />
                  ) : null}
                </div>
              </section>

              <PreventiveDetailTabs
                value={tab}
                onChange={setTab}
                checklistLabel={isAssigned ? "Antes de empezar" : undefined}
              />

              {tab === "documents" ? (
                <>
                  <AttachmentListSection
                    icon={Paperclip}
                    title="Documentos adjuntos"
                    subtitle="Archivos que se adjuntaron a este mantenimiento."
                    attachments={attachedDocuments}
                    emptyMessage="Todavía no hay documentos adjuntos."
                    loading={loadingAttachments}
                    error={attachmentsError}
                    hideWhenEmpty
                    onDelete={
                      canManageDocuments ? setDocumentToDelete : undefined
                    }
                    deletingId={deletingId}
                  />

                  <PreventiveDocumentsSection
                    documents={documents}
                    loading={loadingDocuments}
                    error={documentsError}
                  />

                  <PreventiveHistorySection
                    entries={historyEntries}
                    loading={loadingHistory}
                    error={historyError}
                    onOpen={(historyId) =>
                      navigate(`/preventive-maintenance/historial/${historyId}`)
                    }
                  />
                </>
              ) : null}

              {tab === "checklist" && isAssigned ? (
                <PreventivePreStart
                  items={checklistItems}
                  isStarting={isStarting}
                  onStart={() => void handleStart()}
                />
              ) : null}

              {showExecution && maintenance.images.length > 0 ? (
                <section className="rounded-3xl bg-white p-5 shadow-sm">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="h-5 w-5 text-slate-500" />
                    <h2 className="text-base font-semibold text-slate-900">
                      Evidencia
                    </h2>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    {maintenance.images.map((image, index) => (
                      <div
                        key={`${maintenance.id}-${index}`}
                        className="overflow-hidden rounded-2xl bg-slate-100"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedImage(image)}
                          className="block w-full"
                        >
                          <img
                            src={image}
                            alt={`Evidencia ${index + 1} del mantenimiento ${maintenance.number ?? ""}`}
                            loading="lazy"
                            className="h-32 w-full object-cover transition hover:scale-[1.02]"
                          />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {showExecution && maintenance.notes !== null ? (
                <section className="rounded-3xl bg-white p-5 shadow-sm">
                  <h2 className="text-base font-semibold text-slate-900">
                    Notas
                  </h2>
                  <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-600">
                    {maintenance.notes}
                  </p>
                </section>
              ) : null}

              {showExecution ? (
                <PreventiveChecklist
                  items={checklistItems}
                  answers={answers}
                  onAnswerChange={setAnswer}
                  disabled={isCompleting || !maintenance.canComplete}
                />
              ) : null}

              {showExecution &&
              (maintenance.canComplete || maintenance.canSuspend) ? (
                <>
                  <section className="rounded-3xl bg-white p-5 shadow-sm">
                    <label
                      htmlFor="observations"
                      className="text-base font-semibold text-slate-900"
                    >
                      Observaciones
                    </label>
                    <textarea
                      id="observations"
                      rows={4}
                      maxLength={1000}
                      placeholder="Describe cualquier hallazgo del mantenimiento"
                      value={observations}
                      onChange={(event) => setObservations(event.target.value)}
                      className="mt-3 w-full resize-none rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-900 outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/20"
                    />
                  </section>

                  <section className="rounded-3xl bg-white p-5 shadow-sm">
                    <div className="rounded-2xl bg-slate-50 p-4">
                      <p className="text-sm font-semibold text-slate-900">
                        {completedCount}/{totalCount} actividades resueltas
                        {isGrouped
                          ? ` · ${completedGroups} de ${equipmentGroups.length} equipos`
                          : null}
                      </p>
                      <p className="mt-2 text-sm text-slate-500">
                        {validationMessage ??
                          "Checklist completo. Ya puedes finalizar el mantenimiento."}
                      </p>
                    </div>

                    {/* Suspender no depende del progreso del checklist */}
                    {maintenance.canSuspend ? (
                      <button
                        type="button"
                        onClick={() => setShowSuspendModal(true)}
                        disabled={isSuspending || isCompleting}
                        className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-4 text-sm font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <PauseCircle className="h-4 w-4" />
                        {isSuspending ? "Suspendiendo..." : "Suspender"}
                      </button>
                    ) : null}

                    {maintenance.canComplete ? (
                      <button
                        type="button"
                        onClick={() => setShowConfirmModal(true)}
                        disabled={!canComplete || isCompleting}
                        className={`mt-3 w-full rounded-2xl px-4 py-4 text-sm font-semibold text-white shadow-sm transition ${
                          canComplete && !isCompleting
                            ? "bg-emerald-600 hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-200"
                            : "cursor-not-allowed bg-slate-300"
                        }`}
                      >
                        {isCompleting
                          ? "Finalizando mantenimiento..."
                          : "Finalizar mantenimiento"}
                      </button>
                    ) : null}
                  </section>
                </>
              ) : null}
            </>
          ) : null}
        </div>

        {/* Anclado al ancho de la app. Uno cerrado o sin iniciar no admite adjuntos */}
        {showUploadFab ? (
          <UploadFab
            label="Subir informe o documento"
            onClick={() => setShowUploadSheet(true)}
          />
        ) : null}

        <UploadDocumentSheet
          open={showUploadSheet}
          enabled={PREVENTIVE_UPLOAD_ENABLED}
          isUploading={isUploading}
          onSelect={(file) => void handleUpload(file)}
          onTooLarge={() =>
            setUploadError("El documento supera el máximo de 10 MB")
          }
          onCancel={() => setShowUploadSheet(false)}
        />

        <ConfirmModal
          open={documentToDelete !== null}
          title="Eliminar documento"
          message={`¿Seguro que deseas eliminar "${documentToDelete?.fileName ?? ""}"? Se quitará del mantenimiento.`}
          onConfirm={() => {
            if (documentToDelete) {
              void handleDelete(documentToDelete);
            }
          }}
          onCancel={() => setDocumentToDelete(null)}
        />

        <ErrorModal
          open={startError !== null}
          title="No se pudo iniciar el mantenimiento"
          message={startError ?? ""}
          onClose={() => setStartError(null)}
        />

        <ErrorModal
          open={uploadError !== null}
          title="No se pudo completar la acción"
          message={uploadError ?? ""}
          onClose={() => setUploadError(null)}
        />

        <ConfirmModal
          open={showConfirmModal}
          title="Confirmar acción"
          message="¿Está seguro que desea finalizar este mantenimiento preventivo? El checklist se guardará y no podrá modificarse."
          onConfirm={() => void handleConfirmComplete()}
          onCancel={() => setShowConfirmModal(false)}
        />

        <LoadingModal
          open={isCompleting}
          message="Finalizando mantenimiento..."
        />

        <SuccessModal
          open={successOpen}
          title="Mantenimiento completado"
          message="El mantenimiento preventivo fue finalizado correctamente."
          buttonLabel="Volver al Dashboard"
          onClose={() => {
            setSuccessOpen(false);
            navigate("/dashboard");
          }}
        />

        <ErrorModal
          open={completeError !== null}
          title="No se pudo finalizar el mantenimiento"
          message={completeError ?? "No se pudo finalizar el mantenimiento"}
          onClose={() => setCompleteError(null)}
        />

        <SuspendMaintenanceModal
          open={showSuspendModal}
          reasons={suspensionReasons}
          loadingReasons={loadingReasons}
          isSubmitting={isSuspending}
          onConfirm={(reasonId, notes) =>
            void handleConfirmSuspend(reasonId, notes)
          }
          onCancel={() => setShowSuspendModal(false)}
        />

        <LoadingModal
          open={isSuspending}
          message="Suspendiendo mantenimiento..."
        />

        <SuccessModal
          open={suspendSuccessOpen}
          title="Mantenimiento suspendido"
          message="Las actividades sin completar se registraron como N.D. y volverán a estar pendientes al reanudar."
          buttonLabel="Volver al Dashboard"
          onClose={() => {
            setSuspendSuccessOpen(false);
            navigate("/dashboard");
          }}
        />

        <ErrorModal
          open={suspendError !== null}
          title="No se pudo suspender el mantenimiento"
          message={suspendError ?? ""}
          onClose={() => setSuspendError(null)}
        />

        {selectedImage ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 px-4 py-6"
            onClick={() => setSelectedImage(null)}
          >
            <div
              className="relative w-full max-w-md"
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setSelectedImage(null)}
                className="absolute right-3 top-3 z-10 rounded-full bg-white/90 px-3 py-1 text-sm font-semibold text-slate-900 shadow-sm"
              >
                Cerrar
              </button>

              <div className="overflow-hidden rounded-3xl bg-white shadow-2xl">
                <img
                  src={selectedImage}
                  alt="Vista ampliada de evidencia"
                  className="max-h-[80vh] w-full object-contain bg-slate-950"
                />
              </div>
            </div>
          </div>
        ) : null}
      </main>
    </AppLayout>
  );
};
