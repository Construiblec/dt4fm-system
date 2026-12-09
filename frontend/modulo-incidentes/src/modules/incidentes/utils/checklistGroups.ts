import type { PreventiveChecklistItem } from "@/modules/incidentes/types/PreventiveChecklist";

/** Identifica la fila: la misma actividad se repite por cada equipo del grupo. */
export const checklistRowKey = (
  item: Pick<PreventiveChecklistItem, "taskDefId" | "ci">,
) => `${item.taskDefId}:${item.ci ?? ""}`;

export type EquipmentGroup = {
  key: string;
  equipment: string | null;
  items: PreventiveChecklistItem[];
};

/** Agrupa por equipo conservando el orden de llegada de equipos y actividades. */
export const groupByEquipment = (
  items: PreventiveChecklistItem[],
): EquipmentGroup[] => {
  const groups = new Map<string, EquipmentGroup>();

  for (const item of items) {
    const key = String(item.ci ?? "");
    const group = groups.get(key) ?? { key, equipment: item.equipment, items: [] };

    group.items.push(item);
    groups.set(key, group);
  }

  return [...groups.values()];
};

export const countAnswered = (
  items: PreventiveChecklistItem[],
  answers: Record<string, string>,
) => items.filter((item) => Boolean(answers[checklistRowKey(item)])).length;

export const isGroupComplete = (
  group: EquipmentGroup,
  answers: Record<string, string>,
) => countAnswered(group.items, answers) === group.items.length;
