import { describe, expect, it } from "vitest";
import type { Period, PlanTarget } from "../types";
import {
  countOf,
  defaultStart,
  endsIn,
  frequencyText,
  kindLabel,
  progressText,
  scheduleText,
  targetDetail,
} from "./labels";

const period: Period = {
  index: 1,
  start: "2026-10-01",
  end: "2026-12-31",
  isCurrent: true,
  hasEnded: false,
};

const target = (over: Partial<PlanTarget>): PlanTarget => ({
  type: "asset",
  id: 1,
  code: "1",
  name: "Colector H5-1",
  floor: null,
  status: "pending",
  preventive: null,
  skip: null,
  ...over,
});

describe("labels", () => {
  it("frecuencia y calendario", () => {
    expect(frequencyText({ frequency: { every: 1, unit: "months" } })).toBe(
      "Cada mes",
    );
    expect(frequencyText({ frequency: { every: 3, unit: "months" } })).toBe(
      "Cada 3 meses",
    );
    expect(scheduleText({ periodCount: 4, endDate: "2027-06-30" })).toBe(
      "4 veces, hasta 30 jun 2027",
    );
    expect(scheduleText({ periodCount: null, endDate: null })).toBe(
      "Sin fecha de fin",
    );
  });

  it("nombra también los tipos de actividad que la app no crea", () => {
    expect(kindLabel("posneg")).toBe("Correcto / Incorrecto");
    expect(kindLabel("date")).toBe("Fecha");
    expect(kindLabel(null)).toBe("Otro tipo");
  });

  it("inicio previsto por defecto: dentro del tramo", () => {
    const now = new Date(2026, 11, 14, 10, 30);
    expect(defaultStart("2026-12-01", "2026-12-14", now)).toEqual({
      fecha: "2026-12-14",
      hora: "11:00",
    });
    expect(defaultStart("2027-01-01", "2026-12-14", now)).toEqual({
      fecha: "2027-01-01",
      hora: "08:00",
    });
  });

  it("singular y plural de lo que atiende", () => {
    expect(countOf(1, "unit")).toBe("1 unidad");
    expect(countOf(6, "common_area")).toBe("6 áreas comunales");
  });

  it("días hasta el fin del tramo", () => {
    expect(endsIn("2026-12-31", "2026-12-14")).toBe("Termina en 17 días");
    expect(endsIn("2026-12-14", "2026-12-14")).toBe("Termina hoy");
    expect(endsIn("2026-12-13", "2026-12-14")).toBeNull();
  });

  it("avance solo con lo que hay", () => {
    expect(
      progressText({
        done: 3,
        in_progress: 2,
        pending: 3,
        overdue: 0,
        not_executed: 1,
        total: 9,
      }),
    ).toBe("3 de 9 realizados · 2 en curso · 1 no ejecutados");
  });

  it("detalle según el estado", () => {
    expect(
      targetDetail(
        target({
          status: "not_executed",
          skip: {
            id: 1,
            reason: "no_access",
            notes: "Llave perdida",
            createdBy: "supervisor",
            createdAt: "2026-12-14T15:00:00Z",
          },
        }),
        period,
      ),
    ).toBe("Sin acceso: Llave perdida · supervisor");
    expect(
      targetDetail(
        target({
          status: "in_progress",
          preventive: {
            id: 9,
            number: "PM.2026.0402",
            status: "Execution",
            statusLabel: "Ejecución",
            plan: null,
            assignee: { id: 5, name: "Wilmer Palma" },
            dueDate: null,
            execEndDate: null,
          },
        }),
        period,
      ),
    ).toBe("Wilmer Palma · Ejecución");
    expect(targetDetail(target({ status: "overdue" }), period)).toBe(
      "El tramo terminó sin preventivo realizado",
    );
  });
});
