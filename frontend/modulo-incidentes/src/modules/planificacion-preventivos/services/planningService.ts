import axios from "axios";
import { env } from "@/config/env";
import { attachSessionRenewal } from "@/shared/auth/sessionHttp";
import { redirectToLogin } from "@/shared/auth/returnTo";
import type {
  OneOff,
  PlanDetail,
  PlanList,
  PlanTargets,
  TargetHistory,
  TargetType,
} from "../types";

const api = axios.create({
  baseURL: `${env.VITE_API_URL.replace(/\/api\/?$/, "")}/preventive-planning`,
});

attachSessionRenewal(api, "authorization");

const get = async <T>(path: string, params?: object): Promise<T> => {
  try {
    const { data } = await api.get<T>(path, {
      params,
      headers: { Authorization: localStorage.getItem("sessionId") ?? "" },
    });
    return data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      redirectToLogin();
    }
    throw error;
  }
};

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
