import { useQuery } from "@tanstack/react-query";
import {
  getBuildingLocations,
  getBuildings,
} from "@/modules/incidentes/services/buildingsService";
import {
  getCatalogs,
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

export const usePlan = (id: number) =>
  useQuery({
    queryKey: [...PLANNING_KEY, "plan", id],
    queryFn: () => getPlan(id),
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
