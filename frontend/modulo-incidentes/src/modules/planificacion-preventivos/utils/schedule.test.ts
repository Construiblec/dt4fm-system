import { describe, expect, it } from "vitest";
import { fromInterval, fromOccurrences } from "./schedule";

describe("schedule", () => {
  it("4 veces en un año son tramos de 3 meses", () => {
    expect(fromOccurrences("2026-07-01", "2027-06-30", 4)).toEqual({
      every: 3,
      unit: "months",
      firstDueDate: "2026-09-30",
      endDate: "2027-06-30",
    });
  });

  it("si los meses no se dividen exacto, pasa a días", () => {
    expect(fromOccurrences("2026-12-01", "2026-12-31", 2)).toEqual({
      every: 15,
      unit: "days",
      firstDueDate: "2026-12-15",
      endDate: "2026-12-31",
    });
  });

  it("rechaza rangos imposibles", () => {
    expect(() => fromOccurrences("2026-12-10", "2026-12-01", 1)).toThrow(
      "El rango de fechas no es válido",
    );
    expect(() => fromOccurrences("2026-12-01", "2026-12-03", 5)).toThrow(
      "No caben tantas veces",
    );
  });

  it("sin fin: el primer tramo dura un intervalo desde el inicio", () => {
    expect(fromInterval("2026-09-01", 1, "months").firstDueDate).toBe(
      "2026-09-30",
    );
    expect(fromInterval("2026-12-14", 2, "weeks").firstDueDate).toBe(
      "2026-12-27",
    );
  });
});
