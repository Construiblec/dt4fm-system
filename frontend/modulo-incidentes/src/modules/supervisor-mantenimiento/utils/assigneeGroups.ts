import type { Assignee } from "@/modules/supervisor-mantenimiento/types/SupervisedMaintenance";

export type AssigneeGroup = {
  key: string;
  label: string;
  employees: Assignee[];
};

const NO_TEAM_LABEL = "Sin equipo";

const byName = (a: Assignee, b: Assignee) =>
  a.name.localeCompare(b.name, "es") || a.id - b.id;

/** Empleados asignables (sin proveedores ni `excludeIds`), agrupados por equipo; «Sin equipo» al final. */
export const groupAssignees = (
  employees: Assignee[],
  excludeIds: ReadonlyArray<number | null | undefined> = [],
): AssigneeGroup[] => {
  const groups = new Map<string, AssigneeGroup>();

  employees
    .filter((e) => !e.isSupplier && !excludeIds.includes(e.id))
    .forEach((employee) => {
      const key = employee.team ? String(employee.team.id) : "none";
      const group = groups.get(key) ?? {
        key,
        label: employee.team?.name ?? NO_TEAM_LABEL,
        employees: [],
      };
      group.employees.push(employee);
      groups.set(key, group);
    });

  return [...groups.values()]
    .map((group) => ({ ...group, employees: group.employees.sort(byName) }))
    .sort((a, b) => {
      if (a.key === "none" || b.key === "none") {
        return a.key === "none" ? 1 : -1;
      }
      return a.label.localeCompare(b.label, "es");
    });
};

/** Equipos presentes en las fichas, ordenados por nombre. */
export const teamsOf = (employees: Assignee[]) => {
  const byId = new Map<number, string>();
  employees.forEach((e) => {
    if (e.team) byId.set(e.team.id, e.team.name);
  });
  return [...byId.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
};
