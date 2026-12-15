import type {
  ChecklistAnswer,
  PreventiveChecklistItem,
} from "@/modules/incidentes/types/PreventiveChecklist";

/** Identifica la fila: la misma actividad se repite por cada equipo del grupo. */
export const checklistRowKey = (
  item: Pick<PreventiveChecklistItem, "taskDefId" | "ci">,
) => `${item.taskDefId}:${item.ci ?? ""}`;

type WithEquipment = { ci: number | null; equipment: string | null };

export type EquipmentGroup<T extends WithEquipment = PreventiveChecklistItem> = {
  key: string;
  equipment: string | null;
  items: T[];
};

/** Agrupa por equipo conservando el orden de llegada de equipos y actividades. */
export const groupByEquipment = <T extends WithEquipment>(
  items: T[],
): EquipmentGroup<T>[] => {
  const groups = new Map<string, EquipmentGroup<T>>();

  for (const item of items) {
    const key = String(item.ci ?? "");
    const group = groups.get(key) ?? { key, equipment: item.equipment, items: [] };

    group.items.push(item);
    groups.set(key, group);
  }

  return [...groups.values()];
};

/** Respuesta de una actividad marcada «No aplica»: cuenta como resuelta. */
export const NOT_APPLICABLE = "__no_aplica__";

/**
 * Respuestas a enviar. Las editadas van aunque queden vacías, para que
 * desmarcar un «No aplica» llegue al backend.
 */
export const buildChecklistPayload = (
  items: PreventiveChecklistItem[],
  answers: Record<string, string>,
  edits: Record<string, string>,
  notes: Record<string, string>,
): ChecklistAnswer[] =>
  items.flatMap((item) => {
    const key = checklistRowKey(item);
    const answer = answers[key] ?? "";
    const note = notes[key]?.trim();

    if (!answer && !(key in edits) && !note) return [];

    const notApplicable = answer === NOT_APPLICABLE;

    return [
      {
        taskDefId: item.taskDefId,
        ci: item.ci,
        value: notApplicable ? "" : answer,
        notApplicable,
        ...(note ? { note } : {}),
      },
    ];
  });

export const countAnswered = (
  items: PreventiveChecklistItem[],
  answers: Record<string, string>,
) => items.filter((item) => Boolean(answers[checklistRowKey(item)])).length;

export const isGroupComplete = (
  group: EquipmentGroup,
  answers: Record<string, string>,
) => countAnswered(group.items, answers) === group.items.length;
