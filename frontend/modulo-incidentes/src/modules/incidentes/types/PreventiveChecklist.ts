/** Clase de campo con la que se resuelve cada actividad del checklist. */
export type ChecklistFieldKind =
  | "date"
  | "time"
  | "number"
  | "lookup"
  | "posneg"
  | "text"
  | "flag"
  | "datetime";

export type ChecklistOption = {
  id: string;
  label: string;
};

export type ChecklistNote = {
  user: string | null;
  date: string | null;
  value: string;
};

export type PreventiveChecklistItem = {
  order: number;
  /** Clave estable con la que se envía la respuesta al backend */
  taskDefId: number;
  label: string;
  kind: ChecklistFieldKind;
  value: string | number | null;
  isResolved: boolean;
  /** Equipo concreto sobre el que se ejecuta la actividad */
  equipment: string | null;
  /** Id de ese equipo: un plan sobre un grupo repite cada actividad por equipo */
  ci: number | null;
  /** Solo en los tipos con desplegable */
  options?: ChecklistOption[];
  /** Resuelta como «No aplica», sin resultado */
  notApplicable: boolean;
  notes: ChecklistNote[];
};

export type ChecklistAnswer = {
  taskDefId: number;
  ci: number | null;
  value: string;
  notApplicable?: boolean;
  /** Observación nueva; el backend le pone autor y fecha */
  note?: string;
};
