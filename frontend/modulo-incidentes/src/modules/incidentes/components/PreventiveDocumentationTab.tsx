import { useState } from "react";
import { Paperclip } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { AttachmentListSection } from "@/modules/incidentes/components/AttachmentListSection";
import { PreventiveDocumentsSection } from "@/modules/incidentes/components/PreventiveDocumentsSection";
import { PreventiveHistorySection } from "@/modules/incidentes/components/PreventiveHistorySection";
import { UploadDocumentSheet } from "@/modules/incidentes/components/UploadDocumentSheet";
import { PREVENTIVE_UPLOAD_ENABLED } from "@/modules/incidentes/constants/preventiveDocuments";
import { usePreventiveMaintenanceAttachments } from "@/modules/incidentes/hooks/usePreventiveMaintenanceAttachments";
import { usePreventiveMaintenanceDocuments } from "@/modules/incidentes/hooks/usePreventiveMaintenanceDocuments";
import { usePreventiveMaintenanceHistory } from "@/modules/incidentes/hooks/usePreventiveMaintenanceHistory";
import {
  deletePreventiveMaintenanceDocument,
  uploadPreventiveMaintenanceDocument,
} from "@/modules/incidentes/services/preventiveMaintenanceService";
import type { PreventiveMaintenanceAttachment } from "@/modules/incidentes/types/PreventiveMaintenance";
import { ConfirmModal } from "@/shared/components/ConfirmModal";
import { ErrorModal } from "@/shared/components/ErrorModal";
import { UploadFab } from "@/shared/components/UploadFab";

type Props = {
  id: string;
  /** Los datos se piden la primera vez que la pestaña se activa */
  active: boolean;
  /** Cerrado o sin iniciar, los documentos son solo de consulta */
  canManage: boolean;
};

/** Pestaña de documentos del preventivo: adjuntos, documentos del equipo e historial. */
export const PreventiveDocumentationTab = ({ id, active, canManage }: Props) => {
  const navigate = useNavigate();
  const history = usePreventiveMaintenanceHistory(id, active);
  const equipmentDocs = usePreventiveMaintenanceDocuments(id, active);
  const attachments = usePreventiveMaintenanceAttachments(id, active);
  const [showUploadSheet, setShowUploadSheet] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [documentToDelete, setDocumentToDelete] =
    useState<PreventiveMaintenanceAttachment | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = async (attachment: PreventiveMaintenanceAttachment) => {
    try {
      setDocumentToDelete(null);
      setDeletingId(attachment.id);

      attachments.replace(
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

      attachments.replace(await uploadPreventiveMaintenanceDocument(id, file));
      setShowUploadSheet(false);
    } catch {
      setUploadError("No se pudo adjuntar el documento");
    } finally {
      setIsUploading(false);
    }
  };

  if (!active) {
    return null;
  }

  return (
    <>
      <AttachmentListSection
        icon={Paperclip}
        title="Documentos adjuntos"
        subtitle="Archivos que se adjuntaron a este mantenimiento."
        attachments={attachments.documents}
        emptyMessage="Todavía no hay documentos adjuntos."
        loading={attachments.loading}
        error={attachments.error}
        hideWhenEmpty
        onDelete={canManage ? setDocumentToDelete : undefined}
        deletingId={deletingId}
      />

      <PreventiveDocumentsSection
        documents={equipmentDocs.documents}
        loading={equipmentDocs.loading}
        error={equipmentDocs.error}
      />

      <PreventiveHistorySection
        entries={history.entries}
        loading={history.loading}
        error={history.error}
        onOpen={(historyId) =>
          navigate(`/preventive-maintenance/historial/${historyId}`)
        }
      />

      {/* Anclado al ancho de la app */}
      {canManage ? (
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
        open={uploadError !== null}
        title="No se pudo completar la acción"
        message={uploadError ?? ""}
        onClose={() => setUploadError(null)}
      />
    </>
  );
};
