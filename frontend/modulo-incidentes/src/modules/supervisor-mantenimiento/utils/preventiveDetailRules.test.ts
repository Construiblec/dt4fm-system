import { describe, expect, it } from "vitest";
import {
  getPreventiveActions,
  getPreventiveNotice,
} from "./preventiveDetailRules";

const base = {
  statusCode: "Planning",
  isClosed: false,
  assignee: null,
  suspensionReason: null,
};

describe("getPreventiveActions", () => {
  it("en planificación solo permite asignar", () => {
    expect(getPreventiveActions(base)).toEqual({
      canAssign: true,
      canReassign: false,
      canResume: false,
      canPlanStart: false,
    });
  });

  it("asignado permite fijar el inicio y reasignar", () => {
    const actions = getPreventiveActions({
      ...base,
      statusCode: "Acceptance",
      assignee: { name: "Juan" },
    });
    expect(actions).toMatchObject({ canPlanStart: true, canReassign: true });
  });

  it("suspendido permite reanudar", () => {
    expect(
      getPreventiveActions({ ...base, statusCode: "Suspension" }).canResume,
    ).toBe(true);
  });

  it("cerrado no admite acciones", () => {
    expect(
      getPreventiveActions({
        ...base,
        statusCode: "Completed",
        isClosed: true,
        assignee: { name: "Juan" },
      }),
    ).toEqual({
      canAssign: false,
      canReassign: false,
      canResume: false,
      canPlanStart: false,
    });
  });
});

describe("getPreventiveNotice", () => {
  it("avisa en planificación y no en ejecución", () => {
    expect(getPreventiveNotice(base)?.title).toBe(
      "Falta asignar este mantenimiento",
    );
    expect(
      getPreventiveNotice({ ...base, statusCode: "Execution" }),
    ).toBeNull();
  });

  it("suspendido explica el motivo y quién retoma", () => {
    expect(
      getPreventiveNotice({
        ...base,
        statusCode: "Suspension",
        assignee: { name: "Juan Pérez" },
        suspensionReason: "Falta de repuestos",
      })?.message,
    ).toBe(
      "Motivo: Falta de repuestos. Al reanudarlo vuelve a ejecución y Juan Pérez sigue donde lo dejó.",
    );
  });
});
