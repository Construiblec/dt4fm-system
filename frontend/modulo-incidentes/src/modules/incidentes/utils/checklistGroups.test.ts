import { describe, expect, it } from "vitest";
import type { PreventiveChecklistItem } from "@/modules/incidentes/types/PreventiveChecklist";
import {
  buildChecklistPayload,
  checklistRowKey,
  groupByEquipment,
  isGroupComplete,
  NOT_APPLICABLE,
} from "@/modules/incidentes/utils/checklistGroups";

const item = (
  order: number,
  ci: number | null,
  equipment: string | null = ci ? `Ducha ${ci}` : null,
): PreventiveChecklistItem => ({
  order,
  taskDefId: 10 * order,
  label: `Actividad ${order}`,
  kind: "text",
  value: null,
  isResolved: false,
  equipment,
  ci,
  notApplicable: false,
  notes: [],
});

describe("groupByEquipment", () => {
  it("agrupa por equipo en el orden en que llegan", () => {
    // El backend ordena por actividad, así que los equipos llegan intercalados
    const groups = groupByEquipment([
      item(1, 101),
      item(1, 102),
      item(2, 101),
      item(2, 102),
    ]);

    expect(groups.map((group) => group.equipment)).toEqual([
      "Ducha 101",
      "Ducha 102",
    ]);
    expect(groups[0].items.map((i) => i.order)).toEqual([1, 2]);
  });

  it("deja un único grupo si no hay equipo", () => {
    expect(groupByEquipment([item(1, null), item(2, null)])).toHaveLength(1);
  });
});

describe("isGroupComplete", () => {
  it("solo cuenta las respuestas de ese equipo", () => {
    const [ducha101, ducha102] = groupByEquipment([
      item(1, 101),
      item(1, 102),
    ]);
    const answers = { [checklistRowKey(item(1, 101))]: "ok" };

    expect(isGroupComplete(ducha101, answers)).toBe(true);
    expect(isGroupComplete(ducha102, answers)).toBe(false);
  });
});

describe("buildChecklistPayload", () => {
  const [answered, notApplicable, unchecked, noted, untouched] = [
    1, 2, 3, 4, 5,
  ].map((order) => item(order, null));
  const key = checklistRowKey;

  const payload = buildChecklistPayload(
    [answered, notApplicable, unchecked, noted, untouched],
    {
      [key(answered)]: "ok",
      [key(notApplicable)]: NOT_APPLICABLE,
      [key(unchecked)]: "",
    },
    { [key(unchecked)]: "" },
    { [key(noted)]: "  Falta repuesto  ", [key(untouched)]: "   " },
  );

  it("envía «No aplica» sin valor y la observación recortada", () => {
    expect(payload).toEqual([
      { taskDefId: 10, ci: null, value: "ok", notApplicable: false },
      { taskDefId: 20, ci: null, value: "", notApplicable: true },
      { taskDefId: 30, ci: null, value: "", notApplicable: false },
      {
        taskDefId: 40,
        ci: null,
        value: "",
        notApplicable: false,
        note: "Falta repuesto",
      },
    ]);
  });
});
