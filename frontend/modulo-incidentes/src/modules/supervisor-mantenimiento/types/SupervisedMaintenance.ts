import type { ChecklistNote } from "@/modules/incidentes/types/PreventiveChecklist";
import type { ReporterKind } from "@/shared/components/CorrectiveCard";
import type { LogEntry } from "@/shared/components/NotesLogCard";

/** Tipo de mantenimiento; también es el segmento de ruta y del endpoint. */
export type MaintenanceKind = "corrective" | "preventive";

export type MaintenanceRef = {
  id: number;
  name: string;
};

/** Contrato común que devuelve `/maintenance-supervision`. */
export type SupervisedMaintenance = {
  id: number;
  kind: MaintenanceKind;
  number: string | null;
  subject: string | null;
  /** Identificador estable del estado, independiente del idioma */
  statusCode: string | null;
  /** Etiqueta ya traducida por openMAINT */
  status: string | null;
  isClosed: boolean;
  site: string | null;
  /** Planta. Solo correctivos */
  floor?: string | null;
  /** Unidad o área común. Solo correctivos */
  area?: string | null;
  /** Quien reportó; huésped, visitante e IoT con su nombre real. Solo correctivos */
  reporter?: { name: string; kind: ReporterKind } | null;
  /** Equipo intervenido; en preventivos, el grupo de equipos si el plan lo tiene */
  asset?: MaintenanceRef | null;
  /** Plan del que se generó. Solo preventivos */
  plan?: MaintenanceRef | null;
  /** Solo correctivos; vacía en los reportes del portal del huésped */
  category?: MaintenanceRef | null;
  /** También es el título (`subject`), salvo con «Otro» */
  subcategory?: (MaintenanceRef & { isOther: boolean }) | null;
  assignee: MaintenanceRef | null;
  team: MaintenanceRef | null;
  /** Código estable (`Critical|High|Medium|Low`). Los preventivos no la traen */
  priority: { code: string; label: string } | null;
  openingDate: string | null;
  /** `ExpExecStartDate`: cuándo se planificó empezar */
  plannedStart: string | null;
  /** `DueExecEndDate`. Solo lo traen los preventivos */
  dueDate: string | null;
  /** Sigue abierto y ya pasó su fecha límite */
  isOverdue: boolean;
  execStartDate: string | null;
  execEndDate: string | null;
  /**
   * Motivo de la suspensión. Solo en preventivos, y solo mientras lo están:
   * openMAINT lo limpia al reanudar.
   */
  suspensionReason?: string | null;
  /** Lo que escribió quien reportó la novedad. Solo correctivos. */
  reportNotes?: string | null;
  /** Notas de la bitácora en orden cronológico; en correctivos, sin el reporte. */
  log?: LogEntry[];
  /** Lista de operación en solo lectura. Solo en el detalle de un preventivo; `null` si no se pudo leer */
  checklist?: SupervisedChecklistItem[] | null;
};

export type SupervisedChecklistItem = {
  order: number;
  label: string;
  /** Ya legible: en los desplegables, la etiqueta de la opción */
  value: string | number | null;
  isResolved: boolean;
  equipment: string | null;
  /** Equipo de la fila: un plan sobre un grupo repite cada actividad por equipo */
  ci: number | null;
  notApplicable: boolean;
  notes: ChecklistNote[];
};

export type Assignee = {
  id: number;
  name: string;
  team: MaintenanceRef | null;
  /** Un proveedor pertenece a un solo equipo: sus trabajos no se reasignan */
  isSupplier: boolean;
};

export type ListParams = {
  status?: string;
  assigned?: boolean;
  /** Excluye aprobados y cancelados; el backend lo ignora si hay `status`. */
  hideClosed?: boolean;
  limit?: number;
  offset?: number;
  /**
   * Rango de inicio previsto, **inclusivo**, en ISO-8601. Solo lo admite el
   * listado de preventivos. Se mandan instantes y no fechas sueltas porque el
   * corte del día depende del huso del usuario, que el navegador sí conoce.
   */
  from?: string;
  to?: string;
};

export type ListResponse = {
  success: boolean;
  data: SupervisedMaintenance[];
  meta: {
    total: number;
    limit: number;
    offset: number;
    /** Cuántos esperan revisión; `null` en preventivo, que no tiene ese paso */
    pendingReview: number | null;
    /**
     * Cuántos esperan cesionario. Es el trabajo pendiente de despachar y no
     * depende del filtro activo. `null` si el conteo falló.
     */
    unassigned: number | null;
  };
};

export type AssigneesResponse = {
  success: boolean;
  data: Assignee[];
  meta: { total: number };
};

/** Foto de evidencia; `dataUrl` viene en base64 y se pinta tal cual. */
export type MaintenanceEvidence = {
  id: string;
  name: string | null;
  uploadDate: string | null;
  dataUrl: string;
};

export type EvidenceResponse = {
  success: boolean;
  data: MaintenanceEvidence[];
  meta: { total: number };
};

export type MaintenanceResponse = {
  success: boolean;
  data: SupervisedMaintenance;
};

export type AssignPayload = {
  assigneeId: number;
  /** Código estable (`Critical|High|Medium|Low`). Solo correctivos */
  priority?: string;
  /** Se ignora en preventivo: `Team` no es escribible en su flujo */
  teamId?: number;
  plannedStart?: string;
  /** Equipo intervenido. Solo correctivos y opcional */
  assetId?: number;
  /** Solo correctivos: la subcategoría pasa a ser el título */
  categoryId?: number;
  subcategoryId?: number;
  /** Solo con la subcategoría «Otro» */
  shortDescription?: string;
  notes?: string;
};

/** Equipo candidato a intervenido en un correctivo. */
export type AssetOption = {
  id: number;
  code: string | null;
  description: string | null;
  place: string | null;
};
