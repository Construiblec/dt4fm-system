import { Navigate, createBrowserRouter } from "react-router-dom";
import { LegacySupervisorTaskRedirect } from "@/app/router/LegacySupervisorTaskRedirect";
import { RequireRole } from "@/app/router/RequireRole";
import { AccountPage } from "@/modules/auth/pages/AccountPage";
import { LoginPage } from "@/modules/auth/pages/LoginPage";
import { RoleSelectPage } from "@/modules/auth/pages/RoleSelectPage";
import { ForgotPasswordPage } from "@/modules/auth/pages/ForgotPasswordPage";
import { ResetPasswordPage } from "@/modules/auth/pages/ResetPasswordPage";
import { VisitorFormPage } from "@/modules/auth/pages/VisitorFormPage";
import { NotificationsPage } from "@/modules/notificaciones/pages/NotificationsPage";
import { CleaningTaskExecutionPage } from "@/modules/incidentes/pages/CleaningTaskExecutionPage";
import { DashboardPage } from "@/modules/incidentes/pages/DashboardPage";
import { IncidentDetailPage } from "@/modules/incidentes/pages/IncidentDetailPage";
import { CorrectiveHistoryDetailPage } from "@/modules/incidentes/pages/CorrectiveHistoryDetailPage";
import { CorrectiveAssignPage } from "@/modules/supervisor-mantenimiento/pages/CorrectiveAssignPage";
import { PastPreventiveMaintenancePage } from "@/modules/incidentes/pages/PastPreventiveMaintenancePage";
import { PreventiveMaintenanceDetailPage } from "@/modules/incidentes/pages/PreventiveMaintenanceDetailPage";
import { ReportIncidentPage } from "@/modules/incidentes/pages/ReportIncidentPage";
import { MyReportsPage } from "@/modules/incidentes/pages/MyReportsPage";
import { MyReportDetailPage } from "@/modules/incidentes/pages/MyReportDetailPage";
import { SupervisorDashboardPage } from "@/modules/supervisor/pages/SupervisorDashboardPage";
import { SupervisionStartPage } from "@/modules/supervisor/pages/SupervisionStartPage";
import { SupervisionChecklistPage } from "@/modules/supervisor/pages/SupervisionChecklistPage";
import { SupervisionAssignPage } from "@/modules/supervisor/pages/SupervisionAssignPage";
import { SupervisionSummaryPage } from "@/modules/supervisor/pages/SupervisionSummaryPage";
import { CleaningCorrectionsPage } from "@/modules/supervisor/pages/CleaningCorrectionsPage";
import { AsistenteSLDashboardPage } from "@/modules/asistente-sl/pages/AsistenteSLDashboardPage";
import { AsistenteSLTaskDetailPage } from "@/modules/asistente-sl/pages/AsistenteSLTaskDetailPage";
import { MaintenanceSupervisorDashboardPage } from "@/modules/supervisor-mantenimiento/pages/MaintenanceSupervisorDashboardPage";
import { MaintenanceSupervisorDetailPage } from "@/modules/supervisor-mantenimiento/pages/MaintenanceSupervisorDetailPage";
import { MaintenanceLayout } from "@/modules/supervisor-mantenimiento/layout/MaintenanceLayout";
import { ChecklistsPage as PreventiveChecklistsPage } from "@/modules/planificacion-preventivos/pages/ChecklistsPage";
import { PlanDetailPage } from "@/modules/planificacion-preventivos/pages/PlanDetailPage";
import { PlanFormPage } from "@/modules/planificacion-preventivos/pages/PlanFormPage";
import { ExecutionPage } from "@/modules/planificacion-preventivos/pages/ExecutionPage";
import { OneOffPage } from "@/modules/planificacion-preventivos/pages/OneOffPage";
import { PlansPage } from "@/modules/planificacion-preventivos/pages/PlansPage";
import { TargetHistoryPage } from "@/modules/planificacion-preventivos/pages/TargetHistoryPage";
import { AuthorizationsListPage } from "@/modules/supervisor-cav/pages/AuthorizationsListPage";
import { AuthorizationDetailPage } from "@/modules/supervisor-cav/pages/AuthorizationDetailPage";
import { RemoteDoorsPage } from "@/modules/supervisor-cav/pages/RemoteDoorsPage";
import { LiveCamerasPage } from "@/modules/supervisor-cav/pages/LiveCamerasPage";
import { OwnerRegisterPage } from "@/modules/owners/pages/OwnerRegisterPage";
import { OwnerDashboardPage } from "@/modules/owners/pages/OwnerDashboardPage";
import { OwnerPaymentsPage } from "@/modules/owners/pages/OwnerPaymentsPage";
import { OwnerReservationsPage } from "@/modules/owners/pages/OwnerReservationsPage";
import { OwnerProfilePage } from "@/modules/owners/pages/OwnerProfilePage";
import { GuestDashboardPage } from "@/modules/guest/pages/GuestDashboardPage";
import { GuestIncidentPage } from "@/modules/guest/pages/GuestIncidentPage";
import { GuestShortLinkPage } from "@/modules/guest/pages/GuestShortLinkPage";
import { CoordinatorLayout } from "@/modules/coordinador/layout/CoordinatorLayout";
import { PendientesPage } from "@/modules/coordinador/pages/PendientesPage";
import { LimpiezasPage } from "@/modules/coordinador/pages/LimpiezasPage";
import { AsignacionPage } from "@/modules/coordinador/pages/AsignacionPage";
import { SincronizacionPage } from "@/modules/coordinador/pages/SincronizacionPage";
import { PerfilPage } from "@/modules/coordinador/pages/PerfilPage";
import { NuevaPage } from "@/modules/coordinador/pages/NuevaPage";
import {
  ChecklistEditorPage,
  ChecklistsPage,
} from "@/modules/coordinador/pages/ChecklistsPage";
import { OwnerReservationDetailPage } from "@/modules/owners/pages/reservation/OwnerReservationDetailPage";

export const router = createBrowserRouter([
  { path: "/", element: <LoginPage /> },
  { path: "/login", element: <LoginPage /> },
  // Solo aparece si la cuenta tiene más de una vista disponible.
  { path: "/seleccionar-rol", element: <RoleSelectPage /> },
  { path: "/forgot-password", element: <ForgotPasswordPage /> },
  { path: "/reset-password", element: <ResetPasswordPage /> },
  { path: "/dashboard", element: <DashboardPage /> },
  { path: "/cuenta", element: <AccountPage /> },
  { path: "/notificaciones", element: <NotificationsPage /> },
  {
    path: "/cleaning-tasks/:id/execute",
    element: <CleaningTaskExecutionPage />,
  },
  // Correcciones del operario: el backend solo deja entrar a su Corrector.
  { path: "/cleaning-corrections/:id", element: <CleaningCorrectionsPage /> },
  { path: "/visitor-form", element: <VisitorFormPage /> },
  { path: "/report-incident", element: <ReportIncidentPage /> },
  { path: "/incidents/:id", element: <IncidentDetailPage /> },
  {
    path: "/corrective-maintenance/historial/:id",
    element: <CorrectiveHistoryDetailPage />,
  },
  {
    path: "/preventive-maintenance/:id",
    element: <PreventiveMaintenanceDetailPage />,
  },
  {
    path: "/preventive-maintenance/historial/:id",
    element: <PastPreventiveMaintenancePage />,
  },
  { path: "/reportar-incidente", element: <ReportIncidentPage /> },
  // Lo que reportó cada usuario; el backend filtra por su empleado.
  { path: "/mis-reportes", element: <MyReportsPage /> },
  { path: "/mis-reportes/:id", element: <MyReportDetailPage /> },
  {
    path: "/supervisor",
    element: (
      <RequireRole roles={["SupervisorLimpieza", "SuperUser"]}>
        <SupervisorDashboardPage />
      </RequireRole>
    ),
  },
  // Ficha retirada: los avisos viejos que la apuntan llevan a la de AsistenteSL.
  { path: "/supervisor/tasks/:id", element: <LegacySupervisorTaskRedirect /> },
  // ── Supervisión posterior de limpieza ──────────────────────────────────────
  // Solo SupervisorLimpieza: AsistenteSL y SuperUser no tienen este panel.
  ...[
    { path: "/supervision/tarea/:taskId", element: <SupervisionStartPage /> },
    { path: "/supervision/:id/checklist", element: <SupervisionChecklistPage /> },
    { path: "/supervision/:id/asignar", element: <SupervisionAssignPage /> },
    { path: "/supervision/:id", element: <SupervisionSummaryPage /> },
  ].map(({ path, element }) => ({
    path,
    element: (
      <RequireRole roles={["SupervisorLimpieza"]}>{element}</RequireRole>
    ),
  })),
  // ── Asistente de Supervisión de Limpiezas ─────────────────────────────────
  {
    path: "/asistente-sl",
    element: (
      <RequireRole roles={["AsistenteSL", "SuperUser"]}>
        <AsistenteSLDashboardPage />
      </RequireRole>
    ),
  },
  {
    path: "/asistente-sl/tasks/:id",
    element: (
      <RequireRole roles={["AsistenteSL", "SuperUser"]}>
        <AsistenteSLTaskDetailPage />
      </RequireRole>
    ),
  },
  // ── Coordinador de limpiezas ──────────────────────────────────────────────
  // Vista de escritorio con su propio layout (menú lateral); la ficha de una
  // limpieza se abre como panel con `?limpieza=ID`.
  {
    path: "/coordinador",
    element: (
      <RequireRole roles={["Coordinador", "SuperUser"]}>
        <CoordinatorLayout />
      </RequireRole>
    ),
    children: [
      // Sin panel del día: la pantalla principal es Limpiezas.
      { index: true, element: <Navigate to="limpiezas" replace /> },
      { path: "pendientes", element: <PendientesPage /> },
      { path: "limpiezas", element: <LimpiezasPage /> },
      { path: "agenda", element: <LimpiezasPage /> },
      { path: "asignacion", element: <AsignacionPage /> },
      { path: "sincronizacion", element: <SincronizacionPage /> },
      { path: "nueva", element: <NuevaPage /> },
      { path: "checklists", element: <ChecklistsPage /> },
      { path: "checklists/nuevo", element: <ChecklistEditorPage /> },
      { path: "checklists/:id", element: <ChecklistEditorPage /> },
      { path: "perfil", element: <PerfilPage /> },
    ],
  },
  // ── Supervisión de mantenimiento ──────────────────────────────────────────
  // Panel y planificación: escritorio, como la coordinación. El detalle y la
  // asignación siguen en la columna de móvil.
  {
    element: (
      <RequireRole roles={["SupervisorMantenimiento", "SuperUser"]}>
        <MaintenanceLayout />
      </RequireRole>
    ),
    children: [
      {
        path: "/supervisor-mantenimiento",
        element: <MaintenanceSupervisorDashboardPage />,
      },
      { path: "/supervisor-mantenimiento/planes", element: <PlansPage /> },
      {
        path: "/supervisor-mantenimiento/planes/nuevo",
        element: <PlanFormPage />,
      },
      {
        path: "/supervisor-mantenimiento/planes/puntual",
        element: <OneOffPage />,
      },
      {
        path: "/supervisor-mantenimiento/planes/ejecuciones/:id",
        element: <ExecutionPage />,
      },
      {
        path: "/supervisor-mantenimiento/planes/:id/editar",
        element: <PlanFormPage />,
      },
      {
        path: "/supervisor-mantenimiento/checklists",
        element: <PreventiveChecklistsPage />,
      },
      {
        path: "/supervisor-mantenimiento/planes/:id",
        element: <PlanDetailPage />,
      },
      {
        path: "/supervisor-mantenimiento/planes/historial/:type/:id",
        element: <TargetHistoryPage />,
      },
    ],
  },
  {
    path: "/supervisor-mantenimiento/corrective/:id/asignar",
    element: (
      <RequireRole roles={["SupervisorMantenimiento", "SuperUser"]}>
        <CorrectiveAssignPage />
      </RequireRole>
    ),
  },
  {
    path: "/supervisor-mantenimiento/:kind/:id",
    element: (
      <RequireRole roles={["SupervisorMantenimiento", "SuperUser"]}>
        <MaintenanceSupervisorDetailPage />
      </RequireRole>
    ),
  },
  // ── Supervisor CAV (Accesos) ────────────────────────────────────────────────
  // Autorizaciones, Puertas (apertura remota) y Cámaras (video en vivo);
  // Disuasión y Eventos quedan fuera de este alcance.
  {
    path: "/supervisor-cav/autorizaciones",
    element: (
      <RequireRole roles={["SupervisorCAV", "SuperUser"]}>
        <AuthorizationsListPage />
      </RequireRole>
    ),
  },
  {
    path: "/supervisor-cav/autorizaciones/:id",
    element: (
      <RequireRole roles={["SupervisorCAV", "SuperUser"]}>
        <AuthorizationDetailPage />
      </RequireRole>
    ),
  },
  {
    path: "/supervisor-cav/puertas",
    element: (
      <RequireRole roles={["SupervisorCAV", "SuperUser"]}>
        <RemoteDoorsPage />
      </RequireRole>
    ),
  },
  {
    path: "/supervisor-cav/camaras",
    element: (
      <RequireRole roles={["SupervisorCAV", "SuperUser"]}>
        <LiveCamerasPage />
      </RequireRole>
    ),
  },
  // ── Propietarios ──────────────────────────────────────────────────────────
  // El login de residentes se unificó en /login; queda la redirección para los
  // enlaces antiguos y el acceso directo al alta.
  { path: "/owner/auth", element: <Navigate to="/login" replace /> },
  { path: "/owner/register", element: <OwnerRegisterPage /> },
  {
    path: "/owner/dashboard",
    element: (
      <RequireRole roles={["Propietarios", "SuperUser"]}>
        <OwnerDashboardPage />
      </RequireRole>
    ),
  },
  {
    path: "/owner/payments",
    element: (
      <RequireRole roles={["Propietarios", "SuperUser"]}>
        <OwnerPaymentsPage />
      </RequireRole>
    ),
  },
  {
    path: "/owner/reservations",
    element: (
      <RequireRole roles={["Propietarios", "SuperUser"]}>
        <OwnerReservationsPage />
      </RequireRole>
    ),
  },
  {
    path: "/owner/reservations/:areaId",
    element: (
      <RequireRole roles={["Propietarios", "SuperUser"]}>
        <OwnerReservationDetailPage />
      </RequireRole>
    ),
  },
  {
    path: "/owner/profile",
    element: (
      <RequireRole roles={["Propietarios", "SuperUser"]}>
        <OwnerProfilePage />
      </RequireRole>
    ),
  },
  // Sin `RequireRole`: el huésped no tiene cuenta en openMAINT. Su única
  // credencial es el token firmado del enlace, y quien lo valida es el backend.
  { path: "/guest/dashboard", element: <GuestDashboardPage /> },
  { path: "/guest/incidencia", element: <GuestIncidentPage /> },
  { path: "/g/:code", element: <GuestShortLinkPage /> },
]);
