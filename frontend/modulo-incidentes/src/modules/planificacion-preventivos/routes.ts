import { historyPathType } from "./services/planningService";
import type { TargetType } from "./types";

export const PLANS_PATH = "/supervisor-mantenimiento/planes";

export const planPath = (id: number) => `${PLANS_PATH}/${id}`;

export const historyPath = (type: TargetType, id: number) =>
  `${PLANS_PATH}/historial/${historyPathType(type)}/${id}`;

export const CHECKLISTS_PATH = "/supervisor-mantenimiento/checklists";

export const newPlanPath = (siteId?: number | null) =>
  `${PLANS_PATH}/nuevo${siteId ? `?edificio=${siteId}` : ""}`;

export const editPlanPath = (id: number) => `${PLANS_PATH}/${id}/editar`;

export const executionPath = (id: number) => `${PLANS_PATH}/ejecuciones/${id}`;

export const ONE_OFF_PATH = `${PLANS_PATH}/puntual`;
