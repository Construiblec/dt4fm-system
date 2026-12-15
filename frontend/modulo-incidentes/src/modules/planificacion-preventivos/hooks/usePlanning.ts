import { useQuery } from "@tanstack/react-query";
import {
  getBuildingLocations,
  getBuildings,
} from "@/modules/incidentes/services/buildingsService";
import { listAssignees } from "@/modules/supervisor-mantenimiento/services/maintenanceSupervisionService";
import {
  getCatalogs,
  getExecution,
  getExecutions,
  getChecklist,
  getChecklists,
  getOneOffs,
  getPlan,
  getPlanTargets,
  getPlans,
  getTargetHistory,
} from "../services/planningService";

/** Todo cuelga de esta raíz: un solo `invalidate` refresca cualquier pantalla. */
export const PLANNING_KEY = ["planning"] as const;

export const useBuildings = () =>
  useQuery({
    queryKey: [...PLANNING_KEY, "buildings"],
    queryFn: getBuildings,
    staleTime: 10 * 60_000,
  });

export const usePlans = (siteId: number | null) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "plans", siteId],
    queryFn: () => getPlans(siteId as number),
    enabled: siteId !== null,
  });

export const useOneOffs = (siteId: number | null) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "one-offs", siteId],
    queryFn: () => getOneOffs(siteId as number),
    enabled: siteId !== null,
  });

export const usePlan = (id: number, enabled = true) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "plan", id],
    queryFn: () => getPlan(id),
    enabled,
  });

export const usePlanTargets = (id: number, period: number | undefined) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "plan", id, "targets", period ?? "current"],
    queryFn: () => getPlanTargets(id, period),
  });

export const useTargetHistory = (pathType: string, id: number) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "history", pathType, id],
    queryFn: () => getTargetHistory(pathType, id),
  });

export const useCatalogs = (siteId: number | null) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "catalogs", siteId],
    queryFn: () => getCatalogs(siteId as number),
    enabled: siteId !== null,
    staleTime: 5 * 60_000,
  });

export const useBuildingLocations = (siteId: number | null, enabled = true) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "locations", siteId],
    queryFn: () => getBuildingLocations(siteId as number),
    enabled: enabled && siteId !== null,
    staleTime: 5 * 60_000,
  });

export const useChecklists = () =>
  useQuery({
    queryKey: [...PLANNING_KEY, "checklists"],
    queryFn: getChecklists,
  });

export const useChecklist = (id: number | null) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "checklist", id],
    queryFn: () => getChecklist(id as number),
    enabled: id !== null,
  });

export const useExecutions = (planId: number, period: number | undefined) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "plan", planId, "executions", period],
    queryFn: () => getExecutions(planId, period as number),
    enabled: period !== undefined,
  });

/** Mientras crea preventivos, se relee sola cada 2 s. */
export const useExecution = (id: number) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "execution", id],
    queryFn: () => getExecution(id),
    refetchInterval: (query) =>
      query.state.data?.status === "running" ? 2_000 : false,
  });

/** Personas del equipo de trabajo, para elegir al responsable. */
export const useTeamMembers = (teamId: number | null | undefined) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "team", teamId],
    queryFn: async () => (await listAssignees(teamId as number)).data,
    enabled: teamId != null,
    staleTime: 5 * 60_000,
  });
