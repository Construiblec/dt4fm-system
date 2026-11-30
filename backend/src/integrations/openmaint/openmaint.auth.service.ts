import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosRequestConfig, isAxiosError } from 'axios';
import { OpenmaintClient } from './openmaint.client';

/**
 * openMAINT bloquea una cuenta con 5 fallos de clave en 60 s, y cada intento
 * con la cuenta bloqueada cuenta otra vez. Más de 60 s entre intentos deja que
 * se desbloquee sola.
 */
const SERVICE_LOGIN_COOLDOWN_MS = 90_000;

/**
 * Datos de sesión que devuelven `/sessions` (POST, PUT y GET). `role` es el
 * grupo activo y `availableRoles` **todos** los grupos de la cuenta; ambos son
 * Codes de openMAINT, no Descriptions.
 */
export type OpenmaintSession = {
  _id: string;
  username: string;
  userId: number;
  /** Nombre legible del usuario; `username` es el de acceso. */
  userDescription?: string | null;
  role?: string | null;
  availableRoles?: string[] | null;
  multigroup?: boolean;
};

export type OpenmaintSessionResponse = { data?: OpenmaintSession };

@Injectable()
export class OpenmaintAuthService {
  private readonly logger = new Logger(OpenmaintAuthService.name);
  private serviceLogin: Promise<OpenmaintSessionResponse> | null = null;
  private serviceBlockedUntil = 0;

  constructor(
    private readonly client: OpenmaintClient,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Autentica contra openMAINT. `role` es opcional: sin él CMDBuild emite la
   * sesión en el grupo por defecto del usuario; con él, directamente en el
   * grupo pedido (útil para entrar ya con el rol elegido en el selector).
   *
   * La respuesta trae `availableRoles` con **todos** los grupos de la cuenta,
   * así que la lista de roles no necesita ninguna llamada extra.
   *
   * Con las credenciales del `.env` (la cuenta de servicio), los logins
   * simultáneos comparten uno solo, y tras un rechazo no se vuelve a intentar
   * en 90 s. Los logins de personas no se frenan: no se repiten solos.
   */
  async login(
    username: string,
    password: string,
    role?: string,
    config?: AxiosRequestConfig,
  ): Promise<OpenmaintSessionResponse> {
    // Por la clave y no solo el usuario: un intento fallido desde el login de
    // la app con el usuario de servicio no debe dejar sin sesión al backend.
    const isServiceAccount =
      !role &&
      username ===
        (this.configService.get<string>('OPENMAINT_USERNAME') ?? '') &&
      password === (this.configService.get<string>('OPENMAINT_PASSWORD') ?? '');

    if (!isServiceAccount) {
      return this.createSession(
        { username, password, ...(role ? { role } : {}) },
        config,
      );
    }

    if (Date.now() < this.serviceBlockedUntil) {
      throw new ServiceUnavailableException(
        `openMAINT rechazó la cuenta de servicio; no se reintenta hasta las ${this.blockedUntilText()}`,
      );
    }

    this.serviceLogin ??= this.createSession({ username, password }, config)
      .catch((error: unknown) => {
        // Cualquier respuesta, no solo 401: no se sabe con qué código contesta
        // una cuenta bloqueada. Un fallo de red no llega a openMAINT y no cuenta.
        if (isAxiosError(error) && error.response) {
          this.serviceBlockedUntil = Date.now() + SERVICE_LOGIN_COOLDOWN_MS;
          this.logger.error(
            `openMAINT rechazó el login de la cuenta de servicio (${error.response.status}): no se reintenta hasta las ${this.blockedUntilText()}; revisa OPENMAINT_PASSWORD y si la cuenta está bloqueada.`,
          );
        }
        throw error;
      })
      .finally(() => {
        this.serviceLogin = null;
      });

    return this.serviceLogin;
  }

  private async createSession(
    body: Record<string, string>,
    config?: AxiosRequestConfig,
  ): Promise<OpenmaintSessionResponse> {
    return (await this.client.post(
      '/sessions?scope=service&returnId=true',
      body,
      undefined,
      config,
    )) as OpenmaintSessionResponse;
  }

  private blockedUntilText(): string {
    return new Date(this.serviceBlockedUntil).toLocaleTimeString();
  }

  /**
   * Cambia el grupo activo de una sesión ya emitida **sin re-autenticar**: el
   * `sessionId` se conserva y openMAINT le recalcula los privilegios reales.
   *
   * Esto es lo que hace que cambiar de rol en la app no sea cosmético. Si en su
   * lugar solo cambiáramos la etiqueta en el cliente, openMAINT seguiría
   * aplicando los permisos del grupo original y las vistas del rol nuevo
   * saldrían vacías o con 403.
   */
  async setSessionRole(
    sessionId: string,
    role: string,
  ): Promise<OpenmaintSessionResponse> {
    return (await this.client.put(
      `/sessions/${sessionId}`,
      { role },
      sessionId,
    )) as OpenmaintSessionResponse;
  }

  /**
   * Estado de una sesión viva: `username`, `userId`, `userDescription`, el rol
   * activo y `availableRoles`. Sirve para validar un cambio de rol contra los
   * grupos reales del usuario sin necesidad de sesión de servicio.
   *
   * Va contra `/sessions/current` y no `/sessions/{id}`: el cliente registra
   * la URL de cada petición, y así el id solo viaja en la cabecera.
   */
  async getSession(sessionId: string): Promise<OpenmaintSessionResponse> {
    return (await this.client.get(
      '/sessions/current',
      sessionId,
    )) as OpenmaintSessionResponse;
  }

  /**
   * Reinicia el contador de inactividad de la sesión (una hora en esta
   * instancia). Es lo mismo que hace la interfaz web de openMAINT para no
   * echar a quien la tiene abierta.
   */
  async keepAlive(sessionId: string): Promise<void> {
    await this.client.post('/sessions/current/keepalive', {}, sessionId);
  }

  /** Cierra la sesión. Sobre una que ya no existe, openMAINT responde 401. */
  async logout(sessionId: string): Promise<void> {
    await this.client.delete('/sessions/current', sessionId);
  }
}
