import axios from "axios";
import { env } from "@/config/env";
import { attachSessionRenewal } from "@/shared/auth/sessionHttp";
import { redirectToLogin } from "@/shared/auth/returnTo";
import type {
  Catalogs,
  ChecklistDetail,
  Execution,
  ExecutionDetail,
  ExecutionInput,
  OneOffInput,
  SkipInput,
  ChecklistInput,
  ChecklistSummary,
  OneOff,
  PlanDetail,
  PlanInput,
  PlanList,
  PlanTargets,
  TargetHistory,
  PlanUpdate,
  TargetType,
} from "../types";

const api = axios.create({
  baseURL: `${env.VITE_API_URL.replace(/\/api\/?$/, "")}/preventive-planning`,
});

attachSessionRenewal(api, "authorization");

const request = async <T>(
  method: "get" | "post" | "put" | "delete",
  path: string,
  { params, data }: { params?: object; data?: unknown } = {},
): Promise<T> => {
  try {
    const response = await api.request<T>({
      method,
      url: path,
      params,
      data,
      headers: { Authorization: localStorage.getItem("sessionId") ?? "" },
    });
    return response.data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      redirectToLogin();
    }
    throw error;
  }
};

const get = <T>(path: string, params?: object) =>
  request<T>("get", path, { params });

/** En la ruta del historial, el área común se escribe con guion. */
const PATH_TYPE: Record<TargetType, string> = {
  asset: "asset",
  unit: "unit",
  common_area: "common-area",
};

export const historyPathType = (type: TargetType) => PATH_TYPE[type];

export const getPlans = (siteId: number) => get<PlanList>("/plans", { siteId });

export const getPlan = async (id: number) =>
  (await get<{ data: PlanDetail }>(`/plans/${id}`)).data;

export const getPlanTargets = async (id: number, period?: number) =>
  (await get<{ data: PlanTargets }>(`/plans/${id}/targets`, { period })).data;

export const getOneOffs = async (siteId: number) =>
  (await get<{ data: OneOff[] }>("/one-offs", { siteId })).data;

export const getTargetHistory = async (pathType: string, id: number) =>
  (await get<{ data: TargetHistory }>(`/targets/${pathType}/${id}/history`))
    .data;

export const getCatalogs = async (siteId: number) =>
  (await get<{ data: Catalogs }>("/catalogs", { siteId })).data;

export const getChecklists = async () =>
  (await get<{ data: ChecklistSummary[] }>("/checklists")).data;

export const getChecklist = async (id: number) =>
  (await get<{ data: ChecklistDetail }>(`/checklists/${id}`)).data;

export const createChecklist = async (data: ChecklistInput) =>
  (await request<{ data: ChecklistDetail }>("post", "/checklists", { data }))
    .data;

export const updateChecklist = async (id: number, data: ChecklistInput) =>
  (
    await request<{ data: ChecklistDetail }>("put", `/checklists/${id}`, {
      data,
    })
  ).data;

export const createPlan = async (data: PlanInput) =>
  (await request<{ data: PlanDetail }>("post", "/plans", { data })).data;

export const updatePlan = async (id: number, data: PlanUpdate) =>
  (await request<{ data: PlanDetail }>("put", `/plans/${id}`, { data })).data;

export const getExecutions = async (planId: number, period: number) =>
  (await get<{ data: Execution[] }>(`/plans/${planId}/executions`, { period }))
    .data;

export const getExecution = async (id: number) =>
  (await get<{ data: ExecutionDetail }>(`/executions/${id}`)).data;

export const startExecution = async (planId: number, data: ExecutionInput) =>
  (
    await request<{ data: ExecutionDetail }>(
      "post",
      `/plans/${planId}/executions`,
      { data },
    )
  ).data;

export const retryExecution = async (id: number) =>
  (await request<{ data: ExecutionDetail }>("post", `/executions/${id}/retry`))
    .data;

export const cancelExecutionItem = async (
  id: number,
  itemId: number,
  reason: string,
) =>
  (
    await request<{ data: ExecutionDetail }>(
      "post",
      `/executions/${id}/items/${itemId}/cancel`,
      { data: { reason } },
    )
  ).data;

export const markNotExecuted = (planId: number, data: SkipInput) =>
  request<unknown>("post", `/plans/${planId}/skips`, { data });

export const undoNotExecuted = (planId: number, skipId: number) =>
  request<unknown>("delete", `/plans/${planId}/skips/${skipId}`);

export const createOneOff = async (data: OneOffInput) =>
  (
    await request<{ data: { planId: number; executionId: number } }>(
      "post",
      "/one-offs",
      { data },
    )
  ).data;
