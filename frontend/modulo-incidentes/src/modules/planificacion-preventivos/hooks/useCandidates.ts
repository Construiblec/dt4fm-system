import { useMemo } from "react";
import type { TargetType } from "../types";
import { useBuildingLocations, useCatalogs } from "./usePlanning";

export type Candidate = {
  id: number;
  name: string;
  sub: string | null;
  inGroup: boolean;
};

/**
 * Lo que se puede elegir: los equipos del mismo tipo que los del grupo (todos
 * comparten el checklist) o las unidades o áreas comunes del edificio.
 */
export const useCandidates = ({
  siteId,
  kind,
  groupId,
}: {
  siteId: number | null;
  kind: TargetType;
  groupId: number | null;
}) => {
  const catalogs = useCatalogs(siteId);
  const locations = useBuildingLocations(siteId, kind !== "asset");

  const candidates = useMemo<Candidate[]>(() => {
    if (kind === "asset") {
      const assets = catalogs.data?.assets ?? [];
      const classes = new Set(
        assets.filter((a) => a.groupId === groupId).map((a) => a.className),
      );
      return assets
        .filter((a) => classes.has(a.className))
        .map((a) => ({
          id: a.id,
          name: a.name,
          sub: a.groupId === groupId ? null : "Fuera del grupo",
          inGroup: a.groupId === groupId,
        }))
        .sort((a, b) => Number(b.inGroup) - Number(a.inGroup));
    }
    const wanted = kind === "unit" ? "Unit" : "CommonArea";
    const data = locations.data;
    if (!data) return [];
    return [
      ...data.floors.flatMap((floor) =>
        floor.areas.map((area) => ({ area, floor: floor.label })),
      ),
      ...data.unassignedAreas.map((area) => ({ area, floor: null })),
    ]
      .filter(({ area }) => area.kind === wanted)
      .map(({ area, floor }) => ({
        id: area.id,
        name: area.label,
        sub: floor,
        inGroup: true,
      }));
  }, [kind, groupId, catalogs.data, locations.data]);

  const systems = (catalogs.data?.systems ?? [])
    .map((system) => ({
      ...system,
      ids: system.assetIds.filter((id) => candidates.some((c) => c.id === id)),
    }))
    .filter((system) => kind === "asset" && system.ids.length > 0);

  return {
    catalogs,
    candidates,
    systems,
    loading: kind === "asset" ? !catalogs.data : !locations.data,
    spaceGroup: catalogs.data?.spaceGroups.find((g) => g.targetType === kind),
    defaults: candidates.filter((c) => c.inGroup).map((c) => c.id),
  };
};
