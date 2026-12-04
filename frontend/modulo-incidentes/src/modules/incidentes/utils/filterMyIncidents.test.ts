import { describe, expect, it } from "vitest";
import { filterMyIncidents } from "@/modules/incidentes/utils/filterMyIncidents";
import { isCorrectiveClosed } from "@/modules/incidentes/constants/correctiveStatus";
import type { Incident } from "@/modules/incidentes/types/Incident";

const make = (id: number, statusCode: string | null, priority = "Alta") =>
  ({ id, statusCode, priority }) as unknown as Incident;

const incidents = [
  make(1, "Execution"),
  make(2, "Accounting"),
  make(3, "Completed"),
  make(4, "Canceled", "Baja"),
  make(5, "Assigned"),
];

const base = { priority: "ALL", status: "ALL" as const };

describe("filterMyIncidents", () => {
  it("oculta aprobados y cancelados por defecto, pero no «Por aprobar»", () => {
    const ids = filterMyIncidents(incidents, {
      ...base,
      showCompleted: false,
    }).map((i) => i.id);
    expect(ids).toEqual([1, 2, 5]);
  });

  it("los muestra al activar el toggle", () => {
    expect(
      filterMyIncidents(incidents, { ...base, showCompleted: true }),
    ).toHaveLength(5);
  });

  it("combina con prioridad y estado", () => {
    const out = filterMyIncidents(incidents, {
      priority: "Baja",
      status: "Otros",
      showCompleted: true,
    });
    expect(out.map((i) => i.id)).toEqual([4]);
  });

  it("detecta los estados cerrados desde la paleta", () => {
    expect(isCorrectiveClosed("Completed")).toBe(true);
    expect(isCorrectiveClosed("Canceled")).toBe(true);
    expect(isCorrectiveClosed("Accounting")).toBe(false);
    expect(isCorrectiveClosed("Execution")).toBe(false);
    expect(isCorrectiveClosed(null)).toBe(false);
  });
});
