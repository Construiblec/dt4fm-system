import type { ActionNoticeTone } from "@/shared/components/ActionNotice";

type PreventiveState = {
  statusCode: string | null;
  isClosed: boolean;
  assignee: { name: string } | null;
  suspensionReason?: string | null;
};

export type PreventiveActions = {
  canAssign: boolean;
  canReassign: boolean;
  canResume: boolean;
  canPlanStart: boolean;
};

/** Qué acciones del supervisor admite el preventivo en su estado actual. */
export const getPreventiveActions = (
  state: PreventiveState,
): PreventiveActions => {
  const code = state.statusCode ?? "";

  return {
    // Asignar avanza Planificación → Aceptación; la fecha solo se fija después
    canAssign: code === "Planning",
    canReassign:
      Boolean(state.assignee) &&
      !state.isClosed &&
      ["Acceptance", "Execution", "Suspension"].includes(code),
    canResume: code === "Suspension",
    // `ExpExecStartDate` solo es escribible en PM02
    canPlanStart: !state.isClosed && code === "Acceptance",
  };
};

export type PreventiveNotice = {
  tone: ActionNoticeTone;
  title: string;
  message: string;
};

/** Aviso que encabeza el detalle, o `null` si no hay nada pendiente. */
export const getPreventiveNotice = (
  state: PreventiveState,
): PreventiveNotice | null => {
  const who = state.assignee?.name;

  switch (state.statusCode) {
    case "Planning":
      return {
        tone: "amber",
        title: "Falta asignar este mantenimiento",
        message:
          "Elige quién lo hará. El equipo de trabajo ya lo define el plan.",
      };
    case "Acceptance":
      return {
        tone: "amber",
        title: "Asignado, aún sin iniciar",
        message: `${who ?? "El responsable"} todavía no ha empezado el trabajo.`,
      };
    case "Suspension":
      return {
        tone: "indigo",
        title: "Mantenimiento suspendido",
        message: `${state.suspensionReason ? `Motivo: ${state.suspensionReason}. ` : ""}Al reanudarlo vuelve a ejecución y ${who ?? "el responsable"} sigue donde lo dejó.`,
      };
    default:
      return null;
  }
};
