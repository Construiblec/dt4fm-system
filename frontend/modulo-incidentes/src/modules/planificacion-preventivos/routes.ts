import { historyPathType } from "./services/planningService";
import type { TargetType } from "./types";

export const PLANS_PATH = "/supervisor-mantenimiento/planes";

export const planPath = (id: number) => `${PLANS_PATH}/${id}`;

export const historyPath = (type: TargetType, id: number) =>
  `${PLANS_PATH}/historial/${historyPathType(type)}/${id}`;
