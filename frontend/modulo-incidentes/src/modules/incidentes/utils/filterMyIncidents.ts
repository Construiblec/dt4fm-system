import { isCorrectiveClosed } from "@/modules/incidentes/constants/correctiveStatus";
import type { MaintenanceStatusFilter } from "@/modules/incidentes/components/MaintenanceFilters";
import type { Incident } from "@/modules/incidentes/types/Incident";

type Filters = {
  priority: string;
  status: MaintenanceStatusFilter;
  /** Con `false` se ocultan los aprobados y cancelados. */
  showCompleted: boolean;
};

export const filterMyIncidents = (
  incidents: Incident[],
  { priority, status, showCompleted }: Filters,
): Incident[] =>
  incidents.filter((incident) => {
    if (!showCompleted && isCorrectiveClosed(incident.statusCode)) return false;
    const matchPriority = priority === "ALL" || incident.priority === priority;
    const matchStatus =
      status === "ALL" ||
      (status === "Execution" && incident.statusCode === "Execution") ||
      (status === "Otros" && incident.statusCode !== "Execution");
    return matchPriority && matchStatus;
  });
