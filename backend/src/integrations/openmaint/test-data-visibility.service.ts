import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describeError } from '../../common/logging/describe-error.util';
import {
  nullCondition,
  type FilterCondition,
} from '../../common/integrations/maint-filter.util';
import { OpenmaintClient } from './openmaint.client';
import { OpenmaintService } from './openmaint.service';
import { OpenmaintServiceSession } from './openmaint.service-session';

export type TestDataSets = {
  sites: Set<number>;
  employees: Set<number>;
  teams: Set<number>;
  /** Unidades de edificios de prueba: la limpieza solo referencia `Unit`. */
  units: Set<number>;
};

const TEST_CLASSES = ['Site', 'Employee', 'Team'] as const;
const SETS_TTL_MS = 5 * 60_000;
/** Tras un fallo se reintenta pronto: podría ser transitorio. */
const FAILURE_TTL_MS = 30_000;
const IDENTITY_TTL_MS = 60_000;
const MAX_IDENTITIES = 500;
const PAGE_LIMIT = 500;
/** Más unidades ocultas que esto no caben en el filtro de CMDBuild: se filtra en memoria. */
export const MAX_UNIT_CONDITIONS = 30;

/** Códigos (`Team.Code`) de quienes se pueden asignar en cada área. */
export const AREA_TEAM_CODES = {
  cleaning: ['Limp', 'Multi'],
  maintenance: ['Mant', 'Multi'],
} as const satisfies Record<string, readonly string[]>;

export type TeamArea = keyof typeof AREA_TEAM_CODES;

/** Oculta a usuarios reales lo marcado `IsTest=true` (Site, Employee, Team); los usuarios de prueba lo ven. */
@Injectable()
export class TestDataVisibilityService {
  private readonly logger = new Logger(TestDataVisibilityService.name);
  private cache: { sets: TestDataSets; expiresAt: number } | null = null;
  private inflight: Promise<TestDataSets> | null = null;
  private warned = false;
  private unitsWarned = false;
  private fallbackLogged = false;
  private readonly identities = new Map<
    string,
    { canSee: boolean; expiresAt: number }
  >();
  private readonly identityInflight = new Map<string, Promise<boolean>>();

  constructor(
    private readonly client: OpenmaintClient,
    private readonly serviceSession: OpenmaintServiceSession,
    private readonly openmaint: OpenmaintService,
    private readonly config: ConfigService,
  ) {}

  /** Conjuntos de ids de prueba, cacheados 5 min; la petición en vuelo se comparte. */
  getSets(): Promise<TestDataSets> {
    if (this.cache && this.cache.expiresAt > Date.now()) {
      return Promise.resolve(this.cache.sets);
    }
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** `true` si el `Employee` del usuario de la sesión está marcado de prueba. */
  async canSeeTestData(sessionId?: string): Promise<boolean> {
    if (!sessionId?.trim()) return false;

    const cached = this.identities.get(sessionId);
    if (cached && cached.expiresAt > Date.now()) return cached.canSee;

    let pending = this.identityInflight.get(sessionId);
    if (!pending) {
      pending = this.resolveIdentity(sessionId).finally(() =>
        this.identityInflight.delete(sessionId),
      );
      this.identityInflight.set(sessionId, pending);
    }
    return pending;
  }

  private async resolveIdentity(sessionId: string): Promise<boolean> {
    try {
      const { employees } = await this.getSets();
      let canSee = false;
      if (employees.size > 0) {
        const session = await this.openmaint.getSession(sessionId);
        if (session?.userId) {
          const serviceId = await this.serviceSession.get();
          const employeeId = await this.openmaint.resolveEmployeeId(
            session.userId,
            serviceId,
          );
          canSee = employeeId !== null && employees.has(employeeId);
        }
      }
      this.remember(sessionId, canSee);
      return canSee;
    } catch (error) {
      // Sin cachear: el siguiente intento vuelve a resolver.
      this.logger.warn(
        `No se pudo resolver la identidad de prueba: ${describeError(error)}`,
      );
      return false;
    }
  }

  private remember(sessionId: string, canSee: boolean) {
    const now = Date.now();
    if (this.identities.size >= MAX_IDENTITIES) {
      for (const [key, entry] of this.identities) {
        if (entry.expiresAt <= now) this.identities.delete(key);
      }
      if (this.identities.size >= MAX_IDENTITIES) this.identities.clear();
    }
    this.identities.set(sessionId, {
      canSee,
      expiresAt: now + IDENTITY_TTL_MS,
    });
  }

  /** Ids de edificios a ocultar; vacío si el usuario ve los datos de prueba. */
  async hiddenSiteIds(includeTestData: boolean): Promise<number[]> {
    if (includeTestData) return [];
    return [...(await this.getSets()).sites];
  }

  /**
   * Por edificio de prueba: `isnull OR notequal`, para no perder registros sin
   * valor. Van como condiciones del `and` exterior (nunca un `and` dentro de `or`).
   */
  async siteExclusionConditions(
    attribute = 'Site',
    includeTestData = false,
  ): Promise<FilterCondition[]> {
    return this.excluding(attribute, await this.hiddenSiteIds(includeTestData));
  }

  /**
   * Como `siteExclusionConditions`, pero por unidad. Con más de
   * `MAX_UNIT_CONDITIONS` unidades devuelve vacío: hay que filtrar en memoria.
   */
  async unitExclusionConditions(
    attribute = 'Unit',
    includeTestData = false,
  ): Promise<FilterCondition[]> {
    if (includeTestData) return [];
    const { units } = await this.getSets();
    if (units.size > MAX_UNIT_CONDITIONS) {
      if (!this.unitsWarned) {
        this.unitsWarned = true;
        this.logger.warn(
          `Hay ${units.size} unidades de prueba (más de ${MAX_UNIT_CONDITIONS}): ` +
            'se filtran en memoria y meta.total puede incluirlas.',
        );
      }
      return [];
    }
    return this.excluding(attribute, [...units]);
  }

  private excluding(attribute: string, ids: number[]): FilterCondition[] {
    return ids.map((id) => ({
      or: [
        nullCondition(attribute, true),
        {
          simple: { attribute, operator: 'notequal', value: [String(id)] },
        },
      ],
    }));
  }

  async isHiddenUnit(id: number | null | undefined): Promise<boolean> {
    return id != null && (await this.getSets()).units.has(id);
  }

  async isHiddenSite(id: number | null | undefined): Promise<boolean> {
    return id != null && (await this.getSets()).sites.has(id);
  }

  async isHiddenEmployee(id: number | null | undefined): Promise<boolean> {
    return id != null && (await this.getSets()).employees.has(id);
  }

  async isHiddenTeam(id: number | null | undefined): Promise<boolean> {
    return id != null && (await this.getSets()).teams.has(id);
  }

  /** Empleado de prueba o de un equipo de prueba. */
  async isHiddenPerson(person: {
    id: number;
    teamId?: number | null;
  }): Promise<boolean> {
    const { employees, teams } = await this.getSets();
    return (
      employees.has(person.id) ||
      (person.teamId != null && teams.has(person.teamId))
    );
  }

  /**
   * Candidatos a asignar en un área. Los de prueba salen en todas, sin importar
   * el equipo, pero solo para usuarios de prueba.
   */
  async filterByArea<T>(
    people: T[],
    area: TeamArea,
    includeTestData: boolean,
    pick: (person: T) => {
      id: number;
      teamId?: number | null;
      teamCode?: string | null;
    },
  ): Promise<T[]> {
    const { employees, teams } = await this.getSets();
    const codes: readonly string[] = AREA_TEAM_CODES[area];
    return people.filter((person) => {
      const { id, teamId, teamCode } = pick(person);
      if (employees.has(id) || (teamId != null && teams.has(teamId))) {
        return includeTestData;
      }
      return codes.includes(teamCode?.trim() ?? '');
    });
  }

  /** Quita de la lista los elementos cuyo id (o ids) estén ocultos. */
  async filterCards<T>(
    cards: T[],
    includeTestData: boolean,
    pick: (card: T) => {
      siteId?: number | null;
      unitId?: number | null;
      employeeId?: number | null;
      teamId?: number | null;
    },
  ): Promise<T[]> {
    if (includeTestData) return cards;
    const { sites, units, employees, teams } = await this.getSets();
    return cards.filter((card) => {
      const { siteId, unitId, employeeId, teamId } = pick(card);
      return !(
        (siteId != null && sites.has(siteId)) ||
        (unitId != null && units.has(unitId)) ||
        (employeeId != null && employees.has(employeeId)) ||
        (teamId != null && teams.has(teamId))
      );
    });
  }

  /** Un fallo conserva lo último leído (o vacío si nunca hubo datos) y reintenta a los 30 s. */
  private async load(): Promise<TestDataSets> {
    const previous = this.cache?.sets;
    const sets: TestDataSets = {
      sites: previous?.sites ?? new Set(),
      employees: previous?.employees ?? new Set(),
      teams: previous?.teams ?? new Set(),
      units: previous?.units ?? new Set(),
    };
    let failed = false;
    const fail = (source: string, error: unknown) => {
      failed = true;
      this.warnOnce(source, error);
    };

    try {
      const sessionId = await this.serviceSession.get();
      const [sites, employees, teams] = await Promise.all(
        TEST_CLASSES.map((cls) =>
          this.readIds(cls, sessionId).catch((error: unknown) => {
            fail(cls, error);
            return null;
          }),
        ),
      );
      if (employees) sets.employees = employees;
      if (teams) sets.teams = teams;
      if (sites) {
        sets.sites = sites;
        sets.units = await this.readUnitsOfSites(
          this.withFallback(sets.sites),
          sessionId,
        ).catch((error: unknown) => {
          fail('Unit', error);
          return sets.units;
        });
      }
    } catch (error) {
      fail('sesión de servicio', error);
    }

    // El edificio de alarmas IoT sin edificio propio se oculta aunque falle IsTest.
    sets.sites = this.withFallback(sets.sites);
    if (!failed) this.warned = false;

    this.cache = {
      sets,
      expiresAt: Date.now() + (failed ? FAILURE_TTL_MS : SETS_TTL_MS),
    };
    return sets;
  }

  private withFallback(sites: Set<number>): Set<number> {
    const fallback = Number(
      this.config.get<string>('OPENMAINT_IOT_FALLBACK_SITE_ID'),
    );
    if (!Number.isInteger(fallback) || fallback <= 0) return sites;
    if (!this.fallbackLogged) {
      this.fallbackLogged = true;
      this.logger.log(
        `El edificio ${fallback} (OPENMAINT_IOT_FALLBACK_SITE_ID) se oculta como edificio de prueba`,
      );
    }
    return new Set([...sites, fallback]);
  }

  private readIds(cls: string, sessionId: string): Promise<Set<number>> {
    return this.pageIds(cls, sessionId, {
      attribute: {
        simple: { attribute: 'IsTest', operator: 'equal', value: ['true'] },
      },
    });
  }

  private async readUnitsOfSites(
    sites: Set<number>,
    sessionId: string,
  ): Promise<Set<number>> {
    if (sites.size === 0) return new Set();
    const conditions = [...sites].map((id) => ({
      simple: { attribute: 'Building', operator: 'equal', value: [String(id)] },
    }));
    return this.pageIds('Unit', sessionId, {
      attribute: conditions.length === 1 ? conditions[0] : { or: conditions },
    });
  }

  private async pageIds(
    cls: string,
    sessionId: string,
    filter: object,
  ): Promise<Set<number>> {
    const ids = new Set<number>();

    for (let start = 0; ; start += PAGE_LIMIT) {
      const response = (await this.client.get(
        `/classes/${cls}/cards?limit=${PAGE_LIMIT}&start=${start}&filter=${encodeURIComponent(JSON.stringify(filter))}`,
        sessionId,
      )) as { data?: { _id: number }[] };
      const rows = response?.data ?? [];
      rows.forEach((row) => ids.add(Number(row._id)));
      if (rows.length < PAGE_LIMIT) break;
    }

    return ids;
  }

  private warnOnce(source: string, error: unknown) {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      `No se pudo leer IsTest en ${source}; se conserva lo último leído (o nada). ` +
        `¿Existe el atributo? ${describeError(error)}`,
    );
  }
}
