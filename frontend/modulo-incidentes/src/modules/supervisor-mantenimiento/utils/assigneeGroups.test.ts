import { describe, expect, it } from "vitest";
import type { Assignee } from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";
import { groupAssignees, teamsOf } from "./assigneeGroups";

const person = (
  id: number,
  name: string,
  team: number | null,
  isSupplier = false,
): Assignee => ({
  id,
  name,
  isSupplier,
  team: team === null ? null : { id: team, name: `Equipo ${team}` },
});

const EMPLOYEES = [
  person(1, "Zoe", 20),
  person(2, "Ana", 20),
  person(3, "Luis", 10),
  person(4, "Sin grupo", null),
  person(5, "Proveedor", 10, true),
];

describe("groupAssignees", () => {
  it("agrupa por equipo, ordena y deja «Sin equipo» al final", () => {
    const groups = groupAssignees(EMPLOYEES);
    expect(groups.map((g) => g.label)).toEqual([
      "Equipo 10",
      "Equipo 20",
      "Sin equipo",
    ]);
    expect(groups[1].employees.map((e) => e.name)).toEqual(["Ana", "Zoe"]);
  });

  it("excluye proveedores y los ids indicados", () => {
    const ids = groupAssignees(EMPLOYEES, [1, null])
      .flatMap((g) => g.employees)
      .map((e) => e.id);
    expect(ids.sort()).toEqual([2, 3, 4]);
  });

  it("sin empleados no hay grupos", () => {
    expect(groupAssignees([])).toEqual([]);
  });
});

describe("teamsOf", () => {
  it("devuelve equipos únicos ordenados", () => {
    expect(teamsOf(EMPLOYEES)).toEqual([
      { id: 10, name: "Equipo 10" },
      { id: 20, name: "Equipo 20" },
    ]);
  });
});
