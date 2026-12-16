import { BadRequestException } from '@nestjs/common';

/**
 * Mocks de los gateways HTTP propios de cada módulo (todos hablan con
 * openMAINT directo vía OpenmaintClient, o con un tercero — Contifico,
 * Hostaway). Factories frescas por archivo, mismo criterio que
 * openmaint-core.mock.ts.
 */

// ─── CleaningTasksOpenmaintService ──────────────────────────────────────────

export const createCleaningTasksOpenmaintServiceMock = () => ({
  getCleaningTasks: jest.fn().mockResolvedValue({ data: [] }),
  createCleaningTask: jest.fn().mockResolvedValue({ data: { _id: 777 } }),
  updateCleaningTask: jest.fn().mockResolvedValue({ data: { _id: 777 } }),
  getTasksByEmployee: jest.fn().mockResolvedValue({ data: [] }),
  getTaskById: jest.fn(),
  getTaskByIdWithSession: jest.fn(),
  getCleaningActivity: jest.fn().mockResolvedValue(null),
  getUnitById: jest.fn().mockResolvedValue(null),
  updateTaskWithSession: jest.fn().mockResolvedValue({ data: { _id: 777 } }),
  getAttachments: jest.fn().mockResolvedValue({ data: [] }),
  getAttachmentsWithSession: jest.fn().mockResolvedValue({ data: [] }),
  deleteAttachment: jest.fn().mockResolvedValue(true),
  uploadAttachment: jest.fn().mockResolvedValue(true),
  getAllTasks: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
  downloadAttachment: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'image/png',
    fileName: 'mock.png',
  }),
  downloadAttachmentWithSession: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'image/png',
    fileName: 'mock.png',
  }),
  taskExistsByReservationId: jest.fn().mockResolvedValue(false),
  getUnitByIdWithSession: jest.fn().mockResolvedValue(null),
  findTasksByReservation: jest.fn().mockResolvedValue([]),
  findHostawayTasksByCheckout: jest.fn().mockResolvedValue([]),
  listUnitsWithListingOrThrow: jest.fn().mockResolvedValue([]),
  listChecklistOptions: jest.fn().mockResolvedValue([]),
  getHostawayTasks: jest.fn().mockResolvedValue({ data: [] }),
  listEmployees: jest.fn().mockResolvedValue({ data: [] }),
  listUnitsWithListing: jest.fn().mockResolvedValue({ data: [] }),
  listCleaningActivities: jest.fn().mockResolvedValue({ data: [] }),
  createCleaningActivity: jest.fn().mockResolvedValue({ data: { _id: 9100 } }),
  updateCleaningActivity: jest.fn().mockResolvedValue({ data: { _id: 9100 } }),
  uploadActivityTemplate: jest.fn().mockResolvedValue('att-1'),
  removeStaleActivityAttachments: jest.fn().mockResolvedValue(undefined),
  downloadActivityTemplate: jest.fn(),
});

export type CleaningTasksOpenmaintServiceMock = ReturnType<
  typeof createCleaningTasksOpenmaintServiceMock
>;

// ─── CleaningSupervisionsOpenmaintService ───────────────────────────────────
// Ids del lookup CleaningSupervisionStatus como en openMAINT (14/11/2026).

export const SUPERVISION_PHASE_IDS = {
  Draft: 11851473,
  InCorrection: 11851493,
  Fixed: 11851499,
  Confirmed: 11851513,
  Approved: 11851532,
  Cancelled: 11851548,
} as const;

export const createCleaningSupervisionsOpenmaintServiceMock = () => ({
  getPhaseIds: jest
    .fn()
    .mockResolvedValue(new Map(Object.entries(SUPERVISION_PHASE_IDS))),
  phaseId: jest.fn((phase: keyof typeof SUPERVISION_PHASE_IDS) =>
    Promise.resolve(SUPERVISION_PHASE_IDS[phase]),
  ),
  getSupervision: jest.fn().mockResolvedValue(null),
  findByTask: jest.fn().mockResolvedValue([]),
  findByUnit: jest.fn().mockResolvedValue([]),
  findByCorrector: jest.fn().mockResolvedValue([]),
  findRecent: jest.fn().mockResolvedValue([]),
  createSupervision: jest.fn().mockResolvedValue({ _id: 5000 }),
  updateSupervision: jest.fn().mockResolvedValue(null),
  listFindings: jest.fn().mockResolvedValue([]),
  createFinding: jest.fn().mockResolvedValue({ _id: 6000 }),
  updateFinding: jest.fn().mockResolvedValue(null),
  deleteFinding: jest.fn().mockResolvedValue(undefined),
  listFindingAttachments: jest.fn().mockResolvedValue([]),
  uploadFindingAttachment: jest
    .fn()
    .mockResolvedValue({ _id: 'att-nov-1', name: 'nov_1.jpg' }),
  deleteFindingAttachment: jest.fn().mockResolvedValue(undefined),
  downloadFindingAttachment: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'image/jpeg',
    fileName: 'nov_1.jpg',
  }),
  findTemplateCard: jest.fn().mockResolvedValue(null),
  findTasksByUnit: jest.fn().mockResolvedValue([]),
});

export type CleaningSupervisionsOpenmaintServiceMock = ReturnType<
  typeof createCleaningSupervisionsOpenmaintServiceMock
>;

// ─── PreventiveMaintenanceOpenmaintService ──────────────────────────────────
// Ojo: esta misma clase se inyecta también en MaintenanceSupervisionModule
// como provider propio (instancia separada en tiempo de ejecución real, pero
// overrideProvider() en el testing module reemplaza el token en TODO el
// árbol compilado, así que un solo mock cubre ambos módulos).

export const createPreventiveMaintenanceOpenmaintServiceMock = () => ({
  findByAssignee: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
  findAll: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
  search: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
  count: jest.fn().mockResolvedValue(0),
  findByEquipment: jest.fn().mockResolvedValue({ data: [] }),
  findById: jest.fn(),
  findWithTasklist: jest.fn(),
  advance: jest.fn().mockResolvedValue({ data: {} }),
  saveFields: jest.fn().mockResolvedValue({ data: {} }),
  findAttachments: jest.fn().mockResolvedValue({ data: [] }),
  findAttachmentImage: jest
    .fn()
    // Como antes `hasPreview: false`: el adjunto no aporta imagen.
    .mockRejectedValue(new Error('sin imagen en el mock')),
  downloadAttachment: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'application/pdf',
    fileName: 'mock.pdf',
  }),
  deleteAttachment: jest.fn().mockResolvedValue(true),
  uploadAttachment: jest.fn().mockResolvedValue(true),
  findMaintenanceConfig: jest.fn().mockResolvedValue(null),
  findManualAttachments: jest.fn().mockResolvedValue({ data: [] }),
  downloadManualAttachment: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'application/pdf',
    fileName: 'manual.pdf',
  }),
  findChecklistCard: jest.fn().mockResolvedValue({ data: [] }),
  updateChecklistCard: jest.fn().mockResolvedValue({ data: {} }),
  findTaskDefinition: jest.fn().mockResolvedValue({ data: {} }),
  findCorrectivesOf: jest.fn().mockResolvedValue([]),
  findCorrective: jest.fn().mockResolvedValue(null),
  findLookupValues: jest.fn().mockResolvedValue({
    data: [{ _id: 266683, description: 'Falta de repuesto', active: true }],
  }),
});

export type PreventiveMaintenanceOpenmaintServiceMock = ReturnType<
  typeof createPreventiveMaintenanceOpenmaintServiceMock
>;

// ─── CorrectiveMaintOpenmaintService ────────────────────────────────────────

export const createCorrectiveMaintOpenmaintServiceMock = () => ({
  findAll: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
  search: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
  count: jest.fn().mockResolvedValue(0),
  findById: jest.fn(),
  findWithTasklist: jest.fn(),
  advance: jest.fn().mockResolvedValue({ data: {} }),
  saveFields: jest.fn().mockResolvedValue({ data: {} }),
  findByAsset: jest.fn().mockResolvedValue({ data: [] }),
  findAttachments: jest.fn().mockResolvedValue({ data: [] }),
  downloadAttachment: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'application/pdf',
    fileName: 'mock.pdf',
  }),
  deleteAttachment: jest.fn().mockResolvedValue(true),
  uploadAttachment: jest.fn().mockResolvedValue(true),
});

export type CorrectiveMaintOpenmaintServiceMock = ReturnType<
  typeof createCorrectiveMaintOpenmaintServiceMock
>;

// ─── PreventivePlanningOpenmaintService ─────────────────────────────────────

export const createPreventivePlanningOpenmaintServiceMock = () => ({
  findGroups: jest.fn().mockResolvedValue([]),
  findChecklists: jest.fn().mockResolvedValue([]),
  findChecklist: jest.fn().mockResolvedValue(null),
  findActivities: jest.fn().mockResolvedValue([]),
  findPlans: jest.fn().mockResolvedValue([]),
  findPlan: jest.fn().mockResolvedValue(null),
  findGroupAssets: jest.fn().mockResolvedValue([]),
  findSpaces: jest.fn().mockResolvedValue([]),
  findTarget: jest.fn().mockResolvedValue(null),
  findPlanPreventives: jest.fn().mockResolvedValue([]),
  findBuildingAssets: jest.fn().mockResolvedValue([]),
  findSystems: jest.fn().mockResolvedValue([]),
  findSystemAssetIds: jest.fn().mockResolvedValue([]),
  createCard: jest.fn().mockResolvedValue(1),
  createPreventive: jest.fn().mockResolvedValue(1),
  updateCard: jest.fn().mockResolvedValue(undefined),
  deleteCard: jest.fn().mockResolvedValue(undefined),
});

// ─── EquipmentOpenmaintService ──────────────────────────────────────────────

export const createEquipmentOpenmaintServiceMock = () => ({
  findById: jest.fn().mockResolvedValue(null),
  search: jest.fn().mockResolvedValue([]),
  findAttachments: jest.fn().mockResolvedValue([]),
  downloadAttachment: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'application/pdf',
    fileName: 'ficha.pdf',
  }),
  findManualIdsBySubset: jest.fn().mockResolvedValue([]),
  findManualAttachments: jest.fn().mockResolvedValue([]),
  downloadManualAttachment: jest.fn().mockResolvedValue({
    data: Buffer.from('mock'),
    contentType: 'application/pdf',
    fileName: 'manual.pdf',
  }),
});

export type EquipmentOpenmaintServiceMock = ReturnType<
  typeof createEquipmentOpenmaintServiceMock
>;

// ─── IotAlarmOpenmaintService ───────────────────────────────────────────────

export const createIotAlarmOpenmaintServiceMock = () => ({
  findAssetByCode: jest.fn().mockResolvedValue({
    outcome: 'found',
    asset: { _id: 3209930, Building: 3019998 },
  }),
  createCorrective: jest.fn().mockResolvedValue({
    id: 8192982,
    number: 'CM.2026.0150',
  }),
});

export type IotAlarmOpenmaintServiceMock = ReturnType<
  typeof createIotAlarmOpenmaintServiceMock
>;

// ─── PasswordRecoveryOpenmaintService ───────────────────────────────────────

export const createPasswordRecoveryOpenmaintServiceMock = () => ({
  getServiceSessionId: jest.fn().mockResolvedValue('mock-service-session-id'),
  findUsers: jest.fn().mockResolvedValue([]),
  getUserCard: jest.fn().mockResolvedValue(null),
  getUserAccount: jest.fn().mockResolvedValue(null),
  updatePassword: jest.fn().mockResolvedValue(undefined),
});

export type PasswordRecoveryOpenmaintServiceMock = ReturnType<
  typeof createPasswordRecoveryOpenmaintServiceMock
>;

// ─── PaymentsOpenmaintRepository ────────────────────────────────────────────

export const createPaymentsOpenmaintRepositoryMock = () => ({
  getSession: jest.fn().mockResolvedValue('mock-service-session-id'),
  getConfigExpensa: jest.fn().mockResolvedValue(null),
  getTenants: jest.fn().mockResolvedValue([]),
  getTenantsEmailMap: jest.fn().mockResolvedValue(new Map()),
  getPagosDelPeriodo: jest.fn().mockResolvedValue([]),
  getPendingPayments: jest.fn().mockResolvedValue([]),
  createPaymentCard: jest
    .fn()
    .mockResolvedValue({ success: true, data: { _id: 1 } }),
});

export type PaymentsOpenmaintRepositoryMock = ReturnType<
  typeof createPaymentsOpenmaintRepositoryMock
>;

// ─── AccessIotGateway ───────────────────────────────────────────────────────
// La VPS central de accesos todavía no existe; en producción el módulo resuelve
// a AccessIotMockGateway con ACCESS_IOT_USE_MOCK. Aquí se sustituye por un
// doble de jest para poder forzar `partial`, `unreachable` y `pin_conflict`,
// que el mock en memoria solo produce en escenarios muy concretos.
//
// El catálogo por defecto cubre Inglaterra y Pradera y NO Batán ni Republica,
// que es lo que hace que un edificio sin cobertura sea un caso probable.

export const ING_BUILDING_ID = 3025058;
export const PRA_BUILDING_ID = 3019998;
export const BAT_BUILDING_ID = 3025059;

export const DEFAULT_ACCESS_BUILDINGS = [
  {
    buildingId: ING_BUILDING_ID,
    code: 'ING',
    name: 'Inglaterra',
    online: true,
    scopes: ['pedestrian', 'vehicular'],
  },
  {
    buildingId: PRA_BUILDING_ID,
    code: 'PRA',
    name: 'Pradera',
    online: true,
    scopes: ['pedestrian', 'vehicular'],
  },
];

export const DEFAULT_CAMERAS = [
  {
    cameraId: 'ING-CAM-01',
    name: 'Acceso vehicular',
    buildingId: ING_BUILDING_ID,
  },
  { cameraId: 'ING-CAM-02', name: 'Lobby', buildingId: ING_BUILDING_ID },
];

/** Los secretos llevan un marcador para comprobar que no acaban en la base. */
export const mockLiveSession = (cameraId: string, requestId: string) => ({
  requestId,
  cameraId,
  buildingId: ING_BUILDING_ID,
  whepUrl: `https://live.construiblec.cloud/v1/live/${cameraId}/whep`,
  ticket: 'TICKET-SECRETO',
  ticketExpiresAt: '2026-10-01T20:05:32.629674+00:00',
  maxDurationSeconds: 300,
  iceServers: [
    {
      urls: ['turns:turn.cloudflare.com:443?transport=tcp'],
      username: 'turn-user',
      credential: 'TURN-SECRETO',
    },
  ],
  iceTransportPolicy: 'relay',
});

export const createAccessIotGatewayMock = () => ({
  listBuildings: jest.fn().mockResolvedValue(DEFAULT_ACCESS_BUILDINGS),
  listDevices: jest.fn().mockResolvedValue([]),
  putCredential: jest.fn().mockImplementation((credentialId: string) =>
    Promise.resolve({
      credentialId,
      state: 'written',
      devices: [
        {
          deviceId: 'ING-PEATONAL-1',
          state: 'written',
          employeeNo: 'DT4TABCDEF01',
        },
      ],
    }),
  ),
  deleteCredential: jest
    .fn()
    .mockImplementation((credentialId: string) =>
      Promise.resolve({ credentialId, state: 'written', devices: [] }),
    ),
  getCredential: jest.fn().mockResolvedValue(null),
  getHealth: jest.fn().mockResolvedValue({ buildings: [] }),
  getDeviceInventory: jest
    .fn()
    .mockResolvedValue({ users: [], nextCursor: null }),
  triggerDevice: jest.fn().mockResolvedValue({ outcome: 'triggered' }),
  listCameras: jest.fn().mockResolvedValue(DEFAULT_CAMERAS),
  createLiveSession: jest
    .fn()
    .mockImplementation(
      (cameraId: string, { requestId }: { requestId: string }) =>
        Promise.resolve({
          outcome: 'issued',
          session: mockLiveSession(cameraId, requestId),
        }),
    ),
});

export type AccessIotGatewayMock = ReturnType<
  typeof createAccessIotGatewayMock
>;

// ─── UnitResolverService ────────────────────────────────────────────────────
// Vive en integrations/openmaint pero inyecta OpenmaintClient directo, así que
// sin este doble caería en el trap.

export const createUnitResolverServiceMock = () => ({
  byListingId: jest.fn().mockResolvedValue(null),
  forget: jest.fn(),
});

export type UnitResolverServiceMock = ReturnType<
  typeof createUnitResolverServiceMock
>;

// ─── Canal de entrega del enlace del portal ───────────────────────────────────
// Sustituye al canal real (webhook) para que ninguna suite salga a la red. Por
// defecto "entrega" con éxito; una suite lo cambia para probar el fallo.

export const createGuestLinkChannelMock = () => ({
  name: 'webhook',
  send: jest.fn().mockResolvedValue({
    success: true,
    target: 'https://webhook.invalid/pruebas',
    httpStatus: 200,
  }),
});

export type GuestLinkChannelMock = ReturnType<
  typeof createGuestLinkChannelMock
>;

// ─── MaintCategoryCatalogService ──────────────────────────────────────────────
// Catálogo fijo: Limpieza, Mantenimiento y Otros (solo «Otro»).

export const MAINT_CATEGORIES = [
  {
    id: 2,
    code: 'LIM',
    name: 'Limpieza',
    subcategories: [
      { id: 21, name: 'Manchas', isOther: false },
      { id: 29, name: 'Otro', isOther: true },
    ],
  },
  {
    id: 1,
    code: 'MNT',
    name: 'Mantenimiento',
    subcategories: [
      { id: 11, name: 'Sistema de agua caliente', isOther: false },
      { id: 19, name: 'Otro', isOther: true },
    ],
  },
  {
    id: 3,
    code: 'OTR',
    name: 'Otros',
    subcategories: [{ id: 39, name: 'Otro', isOther: true }],
  },
];

export const createMaintCategoryCatalogMock = () => ({
  list: jest.fn().mockResolvedValue(MAINT_CATEGORIES),
  resolve: jest.fn((categoryId: number, subcategoryId: number) => {
    const category = MAINT_CATEGORIES.find((c) => c.id === categoryId);
    const subcategory = category?.subcategories.find(
      (s) => s.id === subcategoryId,
    );
    if (!category || !subcategory) {
      // Mismo error que el servicio real.
      return Promise.reject(
        new BadRequestException(
          'La subcategoría no pertenece a la categoría elegida',
        ),
      );
    }
    return Promise.resolve({ category, subcategory });
  }),
});

/** Sin datos de prueba marcados: no oculta nada; las suites lo ajustan si hace falta. */
export const createTestDataVisibilityMock = () => ({
  getSets: jest.fn().mockResolvedValue({
    sites: new Set<number>(),
    employees: new Set<number>(),
    teams: new Set<number>(),
    units: new Set<number>(),
  }),
  canSeeTestData: jest.fn().mockResolvedValue(false),
  hiddenSiteIds: jest.fn().mockResolvedValue([]),
  siteExclusionConditions: jest.fn().mockResolvedValue([]),
  unitExclusionConditions: jest.fn().mockResolvedValue([]),
  isHiddenSite: jest.fn().mockResolvedValue(false),
  isHiddenUnit: jest.fn().mockResolvedValue(false),
  isHiddenEmployee: jest.fn().mockResolvedValue(false),
  isHiddenTeam: jest.fn().mockResolvedValue(false),
  isHiddenPerson: jest.fn().mockResolvedValue(false),
  filterByArea: jest
    .fn<Promise<any[]>, [any[], string?, boolean?, unknown?]>()
    .mockImplementation((people) => Promise.resolve(people)),
  filterCards: jest
    .fn<Promise<any[]>, [any[], boolean?, unknown?]>()
    .mockImplementation((cards) => Promise.resolve(cards)),
});
