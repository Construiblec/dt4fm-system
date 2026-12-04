import axios from "axios";
import { env } from "@/config/env";
import { attachSessionRenewal } from "@/shared/auth/sessionHttp";
import { getEmployeeId } from "@/shared/auth/session";
import type { Incident } from "@/modules/incidentes/types/Incident";
import { redirectToLogin } from "@/shared/auth/returnTo";
import { downscaleImage } from "@/shared/utils/downscaleImage";

/**
 * El usuario de openMAINT no tiene tarjeta de Employee asociada (atributo
 * `LoginUser`), así que no puede figurar como solicitante del incidente.
 */
export class MissingEmployeeError extends Error {
  constructor() {
    super(
      "Su usuario no tiene un empleado asociado en openMAINT, así que no puede reportar novedades. Solicite al administrador que vincule su usuario a una ficha de empleado.",
    );
    this.name = "MissingEmployeeError";
  }
}

const incidentsApi = axios.create({
  baseURL: env.VITE_API_URL.replace(/\/api\/?$/, ""),
});

attachSessionRenewal(incidentsApi, "authorization");

export type CreateIncidentPayload = {
  buildingId: string;
  categoryId: number;
  subcategoryId: number;
  /** Título de la tarjeta; el backend solo lo usa con la subcategoría «Otro» */
  shortDescription: string;
  /** Ubicación estructurada; se omite lo que el usuario no haya elegido */
  floorId?: number | null;
  unitId?: number | null;
  commonAreaId?: number | null;
  /** Sin prioridad la fija el supervisor al asignar */
  priority?: number;
  notes: string;
  images?: File[];
};

export type CreateIncidentResponse = {
  incidentId: number;
  attachmentsUploaded: number;
  attachmentsFailed: number;
};

type GetMyIncidentsResponse = {
  incidents: Incident[];
};

export const createIncident = async ({
  buildingId,
  categoryId,
  subcategoryId,
  shortDescription,
  floorId,
  unitId,
  commonAreaId,
  priority,
  notes,
  images = [],
}: CreateIncidentPayload): Promise<CreateIncidentResponse> => {
  const sessionId = localStorage.getItem("sessionId");
  const employeeId = getEmployeeId();

  // Sin employeeId el backend responde 400; avisar aquí evita que el usuario
  // vea un "Intente nuevamente" que nunca va a funcionar.
  if (employeeId === null) {
    throw new MissingEmployeeError();
  }

  const formData = new FormData();
  formData.append("buildingId", buildingId);
  formData.append("categoryId", String(categoryId));
  formData.append("subcategoryId", String(subcategoryId));
  if (shortDescription) formData.append("shortDescription", shortDescription);
  if (priority) formData.append("priority", String(priority));
  formData.append("notes", notes);

  // Nunca enviar cadenas vacías: el DTO las convertiría en 0 y fallaría el @Min(1)
  const optionalIds = { floorId, unitId, commonAreaId };

  Object.entries(optionalIds).forEach(([key, value]) => {
    if (typeof value === "number" && Number.isInteger(value) && value > 0) {
      formData.append(key, String(value));
    }
  });

  // Se enseñan a tamaño original: reducidas, nítidas y sin pesar megas.
  const prepared = await Promise.all(images.map(downscaleImage));
  prepared.forEach((image) => {
    formData.append("images", image);
  });

  const { data } = await incidentsApi.post<CreateIncidentResponse>(
    "/incidents",
    formData,
    {
      headers: {
        Authorization: sessionId ?? "",
        "x-employee-id": employeeId ?? "",
        "Content-Type": "multipart/form-data",
      },
    },
  );

  return data;
};

/** Con `hideClosed` el backend excluye aprobados y cancelados antes de recortar. */
export const getMyIncidents = async (
  hideClosed = false,
): Promise<Incident[]> => {
  const sessionId = localStorage.getItem("sessionId");
  const employeeId = localStorage.getItem("employeeId");

  try {
    const { data } = await incidentsApi.get<GetMyIncidentsResponse>(
      "/incidents/my",
      {
        params: hideClosed ? { hideClosed: true } : undefined,
        headers: {
          Authorization: sessionId ?? "",
          "x-employee-id": employeeId ?? "",
        },
      },
    );

    return data.incidents;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      redirectToLogin();
    }

    throw error;
  }
};

export type ReportedIncident = Incident & {
  /** Última vez que cambió el correctivo. */
  updatedAt?: string | null;
};

/** Correctivos que abrió el usuario, del más reciente al más antiguo. */
export const getReportedIncidents = async (): Promise<ReportedIncident[]> => {
  const sessionId = localStorage.getItem("sessionId");
  const employeeId = getEmployeeId();

  if (employeeId === null) {
    throw new MissingEmployeeError();
  }

  try {
    const { data } = await incidentsApi.get<{ incidents: ReportedIncident[] }>(
      "/incidents/reported",
      {
        headers: {
          Authorization: sessionId ?? "",
          "x-employee-id": employeeId,
        },
      },
    );

    return data.incidents;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      redirectToLogin();
    }

    throw error;
  }
};
