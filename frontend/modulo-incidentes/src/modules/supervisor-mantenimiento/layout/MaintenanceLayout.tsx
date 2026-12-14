import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import {
  Bell,
  CalendarRange,
  ChevronsUpDown,
  ClipboardList,
  ListChecks,
  LogOut,
  Menu,
  UserRound,
} from "lucide-react";
import { useLogout } from "@/modules/auth/hooks/useLogout";
import { Button, FOCUS } from "@/modules/coordinador/components/ui";
import { cx } from "@/modules/coordinador/components/uiUtils";
import { FloatingReportButton } from "@/modules/incidentes/components/FloatingReportButton";
import logo from "@/shared/assets/images/logo.svg";
import { EnableNotificationsBanner } from "@/shared/components/EnableNotificationsBanner";
import { InstallAppBanner } from "@/shared/components/InstallAppBanner";
import { RoleSwitchSheet } from "@/shared/components/RoleSwitchSheet";
import {
  getRoleLabel,
  getRoleView,
  getSelectableRoles,
} from "@/shared/constants/rolePalette";
import { useInstallPrompt } from "@/shared/hooks/useInstallPrompt";
import { useNotificationPrompt } from "@/shared/hooks/useNotificationPrompt";
import { formatEmployeeName } from "@/shared/utils/nameUtils";
import { useNotificationsStore } from "@/store/notificationsStore";
import { useSessionStore } from "@/store/sessionStore";

/**
 * Armazón de escritorio del supervisor de mantenimiento, como el de la
 * coordinación. Sustituye a la cabecera y la barra inferior de móvil: trae la
 * campana, la cuenta, el cambio de rol y los avisos de instalar y de activar
 * notificaciones.
 */

const HOME = "/supervisor-mantenimiento";
const PLANS = "/supervisor-mantenimiento/planes";
const CHECKLISTS = "/supervisor-mantenimiento/checklists";

const NAV = [
  {
    to: HOME,
    label: "Correctivos y preventivos",
    icon: ClipboardList,
    active: (path: string) => path === HOME,
  },
  {
    to: PLANS,
    label: "Planes preventivos",
    icon: CalendarRange,
    active: (path: string) => path.startsWith(PLANS),
  },
  {
    to: CHECKLISTS,
    label: "Checklists",
    icon: ListChecks,
    active: (path: string) => path.startsWith(CHECKLISTS),
  },
];

/** Alto de cada aviso fijo de arriba (instalar, notificaciones). */
const BAR_PX = 56;

const navClass = (active: boolean) =>
  cx(
    "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold transition",
    FOCUS,
    active
      ? "bg-brand/10 text-brand"
      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
  );

const Sidebar = ({ onNavigate }: { onNavigate?: () => void }) => {
  const { pathname } = useLocation();
  const logout = useLogout();
  const username = useSessionStore((s) => s.username);
  const role = useSessionStore((s) => s.role);
  const roleLabels = useSessionStore((s) => s.roleLabels);
  const availableRoles = useSessionStore((s) => s.availableRoles);
  const unread = useNotificationsStore((s) => s.unread);
  const [roleSheetOpen, setRoleSheetOpen] = useState(false);
  const canSwitch = getSelectableRoles(availableRoles).length > 1;
  const view = getRoleView(role);

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center gap-3 px-5 pb-4 pt-5">
        <img
          src={logo}
          alt="Construiblec"
          className="h-11 w-11 shrink-0 rounded-xl bg-white object-contain p-1 shadow-sm"
        />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-slate-500">
            Construiblec
          </p>
          <p className="truncate text-sm font-semibold leading-tight text-slate-900">
            Bienvenido, {formatEmployeeName(username)}
          </p>
        </div>
      </div>

      <div className="px-5">
        {canSwitch ? (
          <button
            type="button"
            onClick={() => setRoleSheetOpen(true)}
            className={cx(
              "inline-flex items-center gap-2 rounded-full py-1.5 pl-2.5 pr-3",
              view.soft,
              FOCUS,
            )}
          >
            <span className={cx("h-2 w-2 rounded-full", view.dot)} />
            <span className={cx("text-xs font-bold", view.text)}>
              {getRoleLabel(role, roleLabels)}
            </span>
            <ChevronsUpDown
              className={cx("h-4 w-4", view.text)}
              aria-hidden="true"
            />
          </button>
        ) : (
          <span
            className={cx(
              "inline-flex items-center gap-2 rounded-full py-1.5 pl-2.5 pr-3",
              view.soft,
            )}
          >
            <span className={cx("h-2 w-2 rounded-full", view.dot)} />
            <span className={cx("text-xs font-bold", view.text)}>
              {getRoleLabel(role, roleLabels)}
            </span>
          </span>
        )}
      </div>

      <nav className="mt-4 flex-1 space-y-1 px-3" aria-label="Secciones">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = item.active(pathname);
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={navClass(active)}
            >
              <Icon
                className={cx(
                  "h-5 w-5",
                  active ? "text-brand" : "text-slate-400",
                )}
                aria-hidden="true"
              />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-1 border-t border-slate-100 px-3 py-3">
        <Link
          to="/notificaciones"
          onClick={onNavigate}
          className={navClass(false)}
        >
          <Bell className="h-5 w-5 text-slate-400" aria-hidden="true" />
          <span className="flex-1">Notificaciones</span>
          {unread > 0 ? (
            <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold tabular-nums text-white">
              {unread}
            </span>
          ) : null}
        </Link>
        <Link to="/cuenta" onClick={onNavigate} className={navClass(false)}>
          <UserRound className="h-5 w-5 text-slate-400" aria-hidden="true" />
          Cuenta
        </Link>
        <div className="px-1 pt-2">
          <Button
            size="sm"
            variant="ghost"
            icon={LogOut}
            onClick={() => void logout()}
          >
            Cerrar sesión
          </Button>
        </div>
      </div>

      <RoleSwitchSheet
        open={roleSheetOpen}
        onClose={() => setRoleSheetOpen(false)}
      />
    </div>
  );
};

export const MaintenanceLayout = () => {
  const [navOpen, setNavOpen] = useState(false);
  const { pathname } = useLocation();
  const refreshUnread = useNotificationsStore((s) => s.refreshUnread);

  // Como la campana del móvil: el contador se refresca al entrar.
  useEffect(() => {
    void refreshUnread();
  }, [refreshUnread]);

  useEffect(() => {
    if (!navOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  // Los mismos avisos que en el móvil (ver `AppLayout`): instalar primero.
  const install = useInstallPrompt();
  const notifications = useNotificationPrompt();
  const showInstall = install.mode !== "hidden";
  const showNotifications =
    notifications.mode !== "hidden" &&
    (notifications.mode === "error" ||
      notifications.mode === "expired" ||
      !showInstall);
  const top = ((showInstall ? 1 : 0) + (showNotifications ? 1 : 0)) * BAR_PX;

  return (
    <div
      className="min-h-screen bg-gray-100 text-slate-900"
      style={{ paddingTop: top }}
    >
      {showInstall ? (
        <InstallAppBanner
          mode={install.mode}
          offsetTop={false}
          onInstall={() => void install.install()}
          onDismiss={install.dismiss}
        />
      ) : null}
      {showNotifications ? (
        <EnableNotificationsBanner
          mode={notifications.mode}
          error={notifications.error}
          stackIndex={showInstall ? 1 : 0}
          onEnable={() => void notifications.enable()}
          onDismiss={notifications.dismiss}
        />
      ) : null}

      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:shadow"
      >
        Ir al contenido
      </a>

      <div
        className="fixed bottom-0 left-0 z-30 hidden w-64 border-r border-slate-200 lg:block"
        style={{ top }}
      >
        <Sidebar />
      </div>

      {navOpen ? (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menú"
        >
          <button
            type="button"
            aria-label="Cerrar menú"
            className="absolute inset-0 bg-slate-950/40"
            onClick={() => setNavOpen(false)}
          />
          <div className="relative h-full w-72 max-w-[85vw] shadow-2xl">
            <Sidebar onNavigate={() => setNavOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="lg:pl-64">
        <header
          className="sticky z-20 border-b border-slate-200 bg-gray-100/90 backdrop-blur lg:hidden"
          style={{ top }}
        >
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <button
              type="button"
              aria-label="Abrir menú"
              onClick={() => setNavOpen(true)}
              className={cx(
                "rounded-lg p-2 text-slate-600 hover:bg-white",
                FOCUS,
              )}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <p className="truncate text-sm font-semibold text-slate-900">
              Mantenimiento
            </p>
          </div>
        </header>

        <main
          id="contenido"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] space-y-6 px-4 pb-24 pt-6 outline-none sm:px-6 lg:px-8"
        >
          <Outlet key={pathname} />
        </main>
      </div>

      <FloatingReportButton corner />
    </div>
  );
};
