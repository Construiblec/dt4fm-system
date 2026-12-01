/**
 * Variables de entorno para toda la corrida E2E. Se ejecuta ANTES de que
 * cualquier módulo de la app se importe (vía `setupFiles` en jest-e2e.json),
 * así que esto es lo primero que ve `ConfigService`.
 *
 * DATABASE_URL / DATABASE_URL_DIRECT NO se tocan aquí: los pone quien lance
 * la corrida (docker-compose local, o el `services: postgres` del CI).
 *
 * Todo lo demás apaga por completo las salidas de red reales — como
 * defensa en profundidad, además de los mocks explícitos de cada suite — y
 * corta los dos disparadores que podrían ejecutar trabajo real sin que
 * ningún test lo pida: el scheduler de push (el único que arranca en
 * `true` en .env.example) y el guard del webhook IoT.
 */

// openMAINT: no hace falta que resuelva a nada real — todo pasa por mocks —
// pero ConfigService.get la debe encontrar definida para que el arranque no
// tropiece con un `undefined` en sitios que hacen `?? ''`.
process.env.OPENMAINT_URL ??=
  'http://openmaint.invalid/cmdbuild/services/rest/v3';
process.env.OPENMAINT_USERNAME ??= 'mock-admin';
process.env.OPENMAINT_PASSWORD ??= 'mock-password';
process.env.ENABLE_DOCS = 'false';

// Solo errores en la salida de las suites: los avisos de negocio que provocan
// los propios tests (credenciales rechazadas, openMAINT caído a propósito)
// tapaban los fallos reales. `=` y no `??=`: el `.env` local suele subirlo a
// `debug` para depurar.
process.env.LOG_LEVEL = 'error';

// Todos los schedulers apagados. PUSH_SCHEDULER_ENABLED en particular viene
// en "true" en .env.example — si se hereda tal cual, un run E2E lento en
// horario laboral de Guayaquil podría disparar el cron de limpieza atrasada.
process.env.HOSTAWAY_SCHEDULER_ENABLED = 'false';
process.env.MEETING_REMINDER_SCHEDULER_ENABLED = 'false';
process.env.PAYMENTS_SCHEDULER_ENABLED = 'false';
process.env.BILLING_SCHEDULER_ENABLED = 'false';
process.env.PUSH_SCHEDULER_ENABLED = 'false';
process.env.APP_SESSION_KEEPALIVE_ENABLED = 'false';

// Sin clave el registro de sesiones queda apagado y el login no escribe en
// `app_session`: las suites de auth no dependen de esa tabla. El registro se
// cubre con tests unitarios (app-sessions.service.spec.ts).
process.env.APP_SESSION_KEY = '';

// Hostaway en modo mock — HostawayService también se sustituye por un mock
// directo en cada suite, pero esto evita que onModuleInit u otro código que
// no pase por el service intente una llamada OAuth real.
process.env.HOSTAWAY_USE_MOCK = 'true';
process.env.HOSTAWAY_CLIENT_ID ??= 'mock-client-id';
process.env.HOSTAWAY_CLIENT_SECRET ??= 'mock-client-secret';

// web-push: vacías apaga PushSenderService por su cuenta
// (`push-sender.service.ts` deja `configured=false` sin VAPID_*).
process.env.VAPID_PUBLIC_KEY = '';
process.env.VAPID_PRIVATE_KEY = '';
process.env.VAPID_SUBJECT ??= 'mailto:no-reply@example.com';

// Recuperación de contraseña: necesita un secreto para no auto-desactivarse.
process.env.PASSWORD_RESET_SECRET ??= 'test-only-secret-do-not-use-in-prod';
process.env.APP_BASE_URL ??= 'http://localhost:5173';

// Portal del huésped: sin esto GuestTokenService se autodesactiva y todo lo
// que cuelga de él responde 503. `??=` porque el valor no lo verifica ningún
// test, solo tiene que existir y ser suficientemente largo.
process.env.GUEST_MAGICLINK_SECRET ??=
  'secreto-de-pruebas-suficientemente-largo';

// Entrega del enlace del portal. `webhook` para que el factory elija ese canal,
// pero el canal real se sustituye en test-app.ts por un doble: ninguna suite
// debe salir a la red. La URL es ficticia a propósito.
process.env.GUEST_LINK_CHANNEL = 'webhook';
process.env.GUEST_LINK_WEBHOOK_URL = 'https://webhook.invalid/pruebas';
process.env.GUEST_LINK_WEBHOOK_SECRET = '';
// Sin espera entre reintentos: las suites encadenan un fallo y una
// actualización en el mismo segundo.
process.env.GUEST_LINK_RETRY_COOLDOWN_MINUTES = '0';

// Aviso del PIN por Hostaway: encendido, con HostawayService doblado en test-app.ts.
process.env.GUEST_PIN_NOTICE_ENABLED = 'true';
process.env.GUEST_PIN_NOTICE_RETRY_COOLDOWN_MINUTES = '0';
// El .env local puede apuntar al webhook de pruebas: el e2e siempre prueba Hostaway.
process.env.GUEST_PIN_NOTICE_CHANNEL = 'hostaway';

// Solicitante de las incidencias del portal; ningún test depende del valor.
process.env.OPENMAINT_GUEST_REQUESTER_ID ??= '8191306';

// Solicitante de los correctivos creados por la API de integraciones; `=` para que el `.env` local no decida.
process.env.OPENMAINT_INTEGRATIONS_REQUESTER_ID = '8191400';

// Webhook IoT: secreto fijo y conocido por los tests.
//
// `=` y no `??=` a propósito: las suites mandan este literal en la cabecera
// `x-iot-secret`, así que si el entorno trajera otro valor (p. ej. el real
// del `.env` filtrado al proceso), el guard rechazaría con 401 y los tests
// del camino feliz fallarían sin motivo aparente. Los que dependen de un
// valor LITERAL se fijan; los demás pueden quedarse en `??=`.
process.env.IOT_WEBHOOK_SECRET = 'test-iot-secret';
process.env.OPENMAINT_IOT_REQUESTER_ID ??= '8191305';
process.env.OPENMAINT_IOT_FALLBACK_SITE_ID ??= '3019998';
// Reintentos a 1: por defecto son 3 con backoff `attempt * 500ms`, que
// añadiría ~1.5s a cada test de la ruta de fallo de openMAINT.
process.env.IOT_CREATE_MAX_ATTEMPTS = '1';

// API de integraciones, con `=` por el mismo motivo: la suite manda estas claves. Un
// cliente por bloque de pruebas: el cupo (60/min) es por cliente y en memoria.
process.env.INTEGRATIONS_READ_API_KEYS = [
  'listado:e2e-clave-listado-0123456789abcdefghij',
  'ficha:e2e-clave-ficha-0123456789abcdefghijkl',
  'archivos:e2e-clave-archivos-0123456789abcdefghi',
  'varios:e2e-clave-varios-0123456789abcdefghijk',
  'cupo:e2e-clave-cupo-0123456789abcdefghijklm',
  'apoyo:e2e-clave-apoyo-0123456789abcdefghijkl',
  'correctivos:e2e-clave-correctivos-0123456789abcdefg',
  'preventivos:e2e-clave-preventivos-0123456789abcdefg',
  'tecnicos:e2e-clave-tecnicos-0123456789abcdefghijk',
  'mantenimiento:e2e-clave-mantenimiento-0123456789abcd',
  'eventos:e2e-clave-eventos-0123456789abcdefghijk',
].join(',');

// Las obsoletas vacías: si el .env local las trae, el respaldo las usaría con la nueva vacía.
process.env.CLEANINGS_API_KEYS = '';
process.env.CLEANINGS_WRITE_API_KEYS = '';

// Escritura: cupo de 20/min por cliente, así que uno por bloque.
process.env.INTEGRATIONS_WRITE_API_KEYS = [
  'acceso',
  'campos',
  'valores',
  'lotes',
  'motivos',
  'cambios',
  'referencias',
  'cancelar',
  'planes',
  'cache',
  'avisos',
  'avisos-diez',
  'cupo',
  'otro',
  'prev-acceso',
  'prev-campos',
  'prev-estados',
  'prev-cancelar',
  'prev-lotes',
  'prev-fallos',
  'cm-acceso',
  'cm-despacho',
  'cm-campos',
  'cm-reprogramar',
  'cm-estados',
  'cm-cancelar',
  'cm-lotes',
  'cm-fallos',
  'crear-lim',
  'crear-lim-clave',
  'crear-lim-otro',
  'crear-cm',
  'crear-cm-clave',
]
  .map((client) => `${client}:e2e-escritura-${client}-0123456789abcdefghij`)
  .join(',');

// `=` para que el `.env` local no decida a quién se puede asignar.
process.env.OPENMAINT_CLEANING_TEAM_ID = '2397132';
process.env.HOSTAWAY_SYNC_DAYS = '2';
// Equipos de mantenimiento (dos, para probar la unión); `=` para que el `.env` local no decida.
process.env.OPENMAINT_MAINTENANCE_TEAM_IDS = '501,502';
// Vacía por defecto: cada prueba pone la acción de vuelta a asignación que necesite.
process.env.OPENMAINT_CM_BACK_TO_ASSIGNMENT_ACTION_ID = '';

// Correo: no debería llegar a usarse (MailerService va mockeado en todas las
// suites salvo la propia de notifications, que mockea el proveedor por
// debajo), pero se define por si algo lo lee al arrancar.
process.env.MAIL_PROVIDER ??= 'smtp';
process.env.SMTP_HOST ??= 'smtp.invalid';
process.env.SMTP_PORT ??= '2525';
process.env.SMTP_USER ??= 'mock-user';
process.env.SMTP_PASSWORD ??= 'mock-password';
process.env.HISTORIAL_EMAIL_ENABLED = 'false';
// `=` y no `??=`: el .env de desarrollo la define para no escribirle a nadie
// real, y heredada cambiaría los destinatarios que la suite de notifications
// comprueba en el proveedor mockeado.
process.env.MAIL_REDIRECT_TO = '';

process.env.CALENDAR_TIMEZONE ??= 'America/Guayaquil';
process.env.PORT ??= '0';

// Control de accesos. Las claves son literales fijos y no `??=`: las suites
// cifran y descifran con ellas, y heredar otro valor del entorno haría fallar
// el camino feliz sin motivo aparente. El scheduler apagado, como el resto.
process.env.ACCESS_PIN_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.ACCESS_PIN_FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');
process.env.ACCESS_IOT_USE_MOCK = 'true';
process.env.ACCESS_IOT_URL ??= 'http://accesos.invalid';
process.env.ACCESS_IOT_TOKEN ??= 'mock-client-id:mock-client-secret';
process.env.ACCESS_SCHEDULER_ENABLED = 'false';
// Contrato anterior por defecto, aunque el `.env` local active el piloto; cada suite lo enciende si lo prueba.
process.env.ACCESS_SCOPED_SITES = '';
process.env.ACCESS_ALLOW_PIN_REVEAL = 'false';
process.env.ACCESS_REMOTE_OPEN_ENABLED = 'true';
process.env.LIVE_VIDEO_ENABLED = 'true';
// Tiempos de la barrera ficticios: en producción salen de medirlos en sitio.
process.env.ACCESS_VEHICULAR_GATE_TIMINGS = JSON.stringify({
  3025058: { closeWindowSeconds: 40, autoCloseSeconds: 90 },
  3019998: { closeWindowSeconds: 40, autoCloseSeconds: 90 },
});
process.env.HOSTAWAY_WEBHOOK_USER = 'test-hostaway';
process.env.HOSTAWAY_WEBHOOK_SECRET = 'test-hostaway-secret';

// Ventana de vigencia del huésped, con `=` literal y no `??=`: ConfigModule
// carga el .env del desarrollador, así que sin fijarlos aquí la suite pasaba a
// depender de la configuración local de quien la ejecuta. Los márgenes van en 3
// a propósito, para que la aritmética de lead/grace quede realmente probada.
process.env.ACCESS_CHECKIN_HOUR = '15';
process.env.ACCESS_CHECKOUT_HOUR = '11';
process.env.ACCESS_GUEST_LEAD_HOURS = '3';
process.env.ACCESS_GUEST_GRACE_HOURS = '3';
