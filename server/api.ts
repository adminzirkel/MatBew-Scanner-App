/**
 * Schnittstelle des Datenservers: Pfad + Methode → Funktion, mit Rechteprüfung.
 * Wird gleich genutzt vom eigenen Programmfenster (direkt) und von anderen Arbeitsplätzen (HTTPS).
 */
import { toCsv } from '../shared/csv';
import { formatDate } from '../shared/labelLayout';
import { accessoryCount, accessoryTypesFor, kindLabel } from '../shared/materialInfo';
import {
  AUDIT_AREAS,
  MATERIAL_STATUS_LABELS,
  MOVEMENT_LABELS,
  roleAllows,
  type AccessoryQty,
  type AuditArea,
  type MovementType,
  type ReservationInput,
  type Role,
} from '../shared/types';
import {
  authenticate,
  changeOwnPassword,
  createUser,
  endSessions,
  listUsers,
  login,
  logout,
  setPassword,
  updateUser,
  userCount,
  validateUsername,
  type SessionUser,
} from './auth';
import { checkBackupFolder, PasswordRequiredError } from './backup';
import { calendarRange, calendarStatus, createEvent, deleteEvent, getEvent, restoreOccurrence, updateEvent } from './calendar';
import { audit, getSettings, saveSettings, type Ctx } from './common';
import type { Core } from './core';
import { nowIso } from './db';
import { checkMaterialImport, importMaterials } from './importer';
import { dueInspections, listInspectionRecords, parseInspectionInput, performInspection, undoInspection } from './inspections';
import {
  addLines,
  createIssue,
  dashboard,
  getIssue,
  listIssues,
  listMovements,
  listRecipients,
  openLinesFor,
  openRecipients,
  removeLine,
  renewIssue,
  renewLines,
  type RenewInput,
  returnLines,
  dueIssues,
  updateIssue,
  updateLines,
  type LineInput,
} from './issues';
import {
  changeStock,
  createMaterials,
  deleteMaterial,
  getMaterial,
  getPhoto,
  listInspections,
  listMaterials,
  lookupScan,
  markLabelsPrinted,
  materialDetail,
  parseMaterialInput,
  reissueCode,
  parseStatusValue,
  setMaterialComment,
  setMaterialStatus,
  setPhoto,
  updateMaterial,
} from './materials';
import {
  cancelReservation,
  createReservation,
  getReservation,
  issueConflicts,
  listReservations,
  reservationsDue,
  updateReservation,
} from './reservations';
import {
  deleteAccessoryType,
  deleteCategory,
  deleteField,
  deleteInspectionType,
  deleteLayout,
  deleteLocation,
  deleteVehicle,
  getMeta,
  listLayouts,
  parseSettings,
  saveAccessoryType,
  saveCategory,
  saveField,
  saveInspectionType,
  saveLayout,
  saveLocation,
  saveVehicle,
  seedDefaults,
  updateSettings,
} from './meta';
import {
  addToWorkshopOrder,
  addWorkshopDocument,
  deleteWorkshopDocument,
  getWorkshopDocument,
  getWorkshopOrder,
  listWorkshopOrders,
  listWorkshops,
  openWorkshopItem,
  parseReturnInput,
  parseSendInput,
  returnFromWorkshop,
  sendToWorkshop,
  updateWorkshopOrder,
} from './workshop';
import { cancelStocktake, closeStocktake, getStocktake, listStocktakes, scanStocktake, setStocktakeCount, startStocktake } from './stocktakes';
import { ApiError, badRequest, bool, id, int, notFound, num, obj, oneOf, optDate, optId, str } from './validate';

export interface ApiRequest {
  method: string;
  /** Pfad ohne „/api“, ggf. mit Abfrage: „/materials?search=Bohrer“. */
  path: string;
  body?: unknown;
  token?: string;
  /** Absender (IP-Adresse oder „lokal“) – für Protokoll und Schutz vor Durchprobieren. */
  client: string;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

type Access = 'public' | 'auth' | Role;

interface HandlerArgs {
  core: Core;
  user: SessionUser | null;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  token: string | undefined;
  client: string;
  ctx: Ctx;
}

interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  access: Access;
  /** Darf auch ausgeführt werden, solange das Passwort noch geändert werden muss. */
  allowPasswordChange?: boolean;
  /** Ändert nichts (z. B. Importprüfung) – kein neuer Änderungsstand. */
  readOnly?: boolean;
  handler: (a: HandlerArgs) => unknown;
}

/** Zubehör aus der Anfrage: [{ typeId, qty }]. */
function parseAccessories(value: unknown): AccessoryQty[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw badRequest('Zubehör: Liste erwartet.');
  return value.slice(0, 20).map((a) => {
    const o = obj(a);
    return { typeId: id(o.typeId, 'Zubehör'), qty: int(o.qty, 'Anzahl Zubehör', { min: 0, max: 999 }) };
  });
}

/** Zeilen einer Ausgabe aus der Anfrage: Material, Menge, Empfänger und ggf. geänderte Angaben der Liste. */
function parseLines(value: unknown): LineInput[] {
  const list = Array.isArray(value) ? value : [];
  return list.map((l) => {
    const o = obj(l);
    return {
      materialId: id(o.materialId, 'Material'),
      quantity: num(o.quantity, 'Menge', { fallback: 1, min: 0, max: 1e9 }),
      recipient: str(o.recipient, { max: 200 }),
      sheetName: o.sheetName === undefined ? undefined : str(o.sheetName, { max: 300 }),
      sheetNumber: o.sheetNumber === undefined ? undefined : str(o.sheetNumber, { max: 200 }),
      sheetDate: o.sheetDate === undefined ? undefined : optDate(o.sheetDate, 'Datum') ?? '',
      accessories: parseAccessories(o.accessories),
    };
  });
}

const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_PER_CLIENT = 30;

export function createRouter(core: Core): (req: ApiRequest) => Promise<ApiResponse> {
  const routes: Route[] = [];
  const add = (method: string, path: string, access: Access, handler: Route['handler'], extra: Partial<Route> = {}) => {
    const keys: string[] = [];
    const pattern = new RegExp(
      `^${path.replace(/:([a-zA-Z]+)/g, (_m, key: string) => {
        keys.push(key);
        return '([^/]+)';
      })}$`,
    );
    routes.push({ method, pattern, keys, access, handler, ...extra });
  };
  const db = () => core.db;

  // ---------------------------------------------------------------- öffentlich
  add('GET', '/hello', 'public', () => ({
    app: 'MatBew',
    version: core.appVersion,
    needsSetup: userCount(db()) === 0,
  }));

  add('POST', '/setup', 'public', async ({ body, client, ctx }) => {
    if (userCount(db()) > 0) throw new ApiError(409, 'Die Einrichtung wurde bereits abgeschlossen.');
    const b = obj(body);
    const admin = obj(b.admin);
    const username = validateUsername(admin.username);
    const displayName = str(admin.displayName, { max: 100 }) || username;
    await createUser(db(), { username, displayName, role: 'admin', password: String(admin.password ?? '') });
    const settings = parseSettings({ orgName: b.orgName }, getSettings(db()));
    saveSettings(db(), settings);
    seedDefaults(db());
    audit({ ...ctx, userName: username }, 'setup', 'server', '', 'Ersteinrichtung abgeschlossen');
    core.bump();
    // Gleich eine erste Sicherung anlegen
    try {
      core.backupNow('einrichtung');
    } catch {
      // Fehler erscheint als Hinweis
    }
    return login(db(), username, String(admin.password), client);
  });

  add('POST', '/auth/login', 'public', async ({ body, client, ctx }) => {
    const b = obj(body);
    const now = Date.now();
    const failures = core.loginFailures.get(client);
    if (failures && now - failures.since < LOGIN_WINDOW_MS && failures.count >= LOGIN_MAX_PER_CLIENT) {
      throw new ApiError(429, 'Zu viele Anmeldeversuche von diesem Rechner. Bitte später erneut versuchen.');
    }
    const username = str(b.username, { required: 'Benutzername', max: 40 });
    try {
      const result = await login(db(), username, String(b.password ?? ''), client);
      core.loginFailures.delete(client);
      audit({ ...ctx, userName: result.user.username }, 'login', 'user', result.user.id, 'Angemeldet');
      return result;
    } catch (err) {
      const f = failures && now - failures.since < LOGIN_WINDOW_MS ? failures : { count: 0, since: now };
      f.count += 1;
      core.loginFailures.set(client, f);
      audit({ ...ctx, userName: username }, 'login-failed', 'user', '', `Anmeldung fehlgeschlagen: ${(err as Error).message}`);
      throw err;
    }
  });

  // ---------------------------------------------------------------- Anmeldung
  add(
    'GET',
    '/auth/me',
    'auth',
    ({ user }) => {
      const u = listUsers(db()).find((x) => x.id === user!.id);
      return { user: u };
    },
    { allowPasswordChange: true },
  );
  add(
    'POST',
    '/auth/logout',
    'auth',
    ({ token, ctx }) => {
      if (token) logout(db(), token);
      audit(ctx, 'logout', 'user', '', 'Abgemeldet');
      return { ok: true };
    },
    { allowPasswordChange: true },
  );
  add(
    'POST',
    '/auth/password',
    'auth',
    async ({ user, body, token, ctx }) => {
      const b = obj(body);
      await changeOwnPassword(db(), user!.id, String(b.oldPassword ?? ''), String(b.newPassword ?? ''), token!);
      audit(ctx, 'password', 'user', user!.id, 'Eigenes Passwort geändert');
      return { ok: true };
    },
    { allowPasswordChange: true },
  );

  // ---------------------------------------------------------------- Übersicht
  add('GET', '/meta', 'viewer', () => getMeta(db()));
  add('GET', '/dashboard', 'viewer', () => dashboard(db()));
  add('GET', '/scan', 'viewer', ({ query }) => lookupScan(db(), str(query.get('code'), { required: 'Code', max: 500, trim: false })));

  // ---------------------------------------------------------------- Material
  add('GET', '/materials', 'viewer', ({ query }) =>
    listMaterials(db(), {
      search: str(query.get('search'), { max: 200 }),
      status: str(query.get('status'), { max: 20 }),
      categoryId: optId(query.get('category')),
      locationId: optId(query.get('location')),
      vehicleId: optId(query.get('vehicle')),
      ids: (query.get('ids') ?? '')
        .split(',')
        .map((x) => optId(x))
        .filter((x): x is number => x !== null)
        .slice(0, 5000),
    }),
  );
  add('POST', '/materials', 'staff', ({ body, ctx }) => {
    const b = obj(body);
    const count = int(b.count, 'Anzahl', { fallback: 1, min: 1, max: 500 });
    return createMaterials(ctx, parseMaterialInput(db(), b.material ?? b), count);
  });
  add('GET', '/materials/:id', 'viewer', ({ params }) => materialDetail(db(), id(params.id)));
  add('PUT', '/materials/:id', 'staff', ({ params, body, ctx }) => updateMaterial(ctx, id(params.id), parseMaterialInput(db(), body)));
  add('DELETE', '/materials/:id', 'admin', ({ params, ctx }) => {
    deleteMaterial(ctx, id(params.id));
    return { ok: true };
  });
  add('POST', '/materials/:id/status', 'staff', ({ params, body, ctx }) => {
    const b = obj(body);
    return setMaterialStatus(
      ctx,
      id(params.id),
      parseStatusValue(b.status),
      str(b.note, { max: 500 }),
      b.comment === undefined ? undefined : str(b.comment, { max: 4000 }),
    );
  });
  add('PUT', '/materials/:id/comment', 'staff', ({ params, body, ctx }) =>
    setMaterialComment(ctx, id(params.id), str(obj(body).comment, { max: 4000 })),
  );
  add('POST', '/materials/:id/stock', 'staff', ({ params, body, ctx }) => {
    const b = obj(body);
    return changeStock(ctx, id(params.id), oneOf(b.mode, ['receive', 'count'] as const, 'Art'), num(b.quantity, 'Menge', { min: 0, max: 1e9 }), str(b.note, { max: 500 }));
  });
  add('POST', '/materials/:id/inspections/:typeId/done', 'staff', ({ params, body, ctx }) => {
    performInspection(ctx, id(params.id), id(params.typeId), parseInspectionInput(body));
    return listInspections(db(), id(params.id));
  });
  // Werkstatt: Abgabe mit Übergabebeleg, Rückkehr per Scan
  add('GET', '/workshop/orders', 'viewer', ({ query }) =>
    listWorkshopOrders(db(), {
      status: query.get('status') ? oneOf(query.get('status'), ['open', 'closed', 'all'] as const, 'Status') : 'all',
      search: str(query.get('search'), { max: 200 }),
      materialId: optId(query.get('materialId')),
    }),
  );
  add('GET', '/workshop/orders/:id', 'viewer', ({ params }) => getWorkshopOrder(db(), id(params.id)));
  add('POST', '/workshop/orders', 'staff', ({ body, ctx }) => sendToWorkshop(ctx, parseSendInput(body)));
  add('PUT', '/workshop/orders/:id', 'staff', ({ params, body, ctx }) => updateWorkshopOrder(ctx, id(params.id), body));
  add('POST', '/workshop/orders/:id/items', 'staff', ({ params, body, ctx }) => addToWorkshopOrder(ctx, id(params.id), parseSendInput(body).items));
  add('POST', '/workshop/orders/:id/documents', 'staff', ({ params, body, ctx }) => addWorkshopDocument(ctx, id(params.id), body));
  add('GET', '/workshop/documents/:id', 'viewer', ({ params }) => getWorkshopDocument(db(), id(params.id)));
  add('DELETE', '/workshop/documents/:id', 'staff', ({ params, ctx }) => {
    deleteWorkshopDocument(ctx, id(params.id));
    return { ok: true };
  });
  add('POST', '/workshop/returns', 'staff', ({ body, ctx }) => returnFromWorkshop(ctx, parseReturnInput(body)));
  add('GET', '/workshop/open-item', 'viewer', ({ query }) => {
    const item = openWorkshopItem(db(), id(query.get('materialId'), 'Material'));
    if (!item) throw notFound('Dieses Gerät ist nicht in der Werkstatt.');
    return item;
  });
  add('GET', '/workshop/workshops', 'viewer', () => listWorkshops(db()));

  // Kalender: Termine anlegen und ändern dürfen nur Administratoren
  add('GET', '/calendar', 'viewer', ({ query }) =>
    calendarRange(db(), str(query.get('from'), { required: 'Beginn', max: 10 }), str(query.get('to'), { required: 'Ende', max: 10 })),
  );
  add('GET', '/calendar/events/:id', 'viewer', ({ params }) => getEvent(db(), id(params.id)));
  add('POST', '/calendar/events', 'admin', ({ body, ctx }) => createEvent(ctx, body));
  add('PUT', '/calendar/events/:id', 'admin', ({ params, body, ctx }) => updateEvent(ctx, id(params.id), body));
  add('DELETE', '/calendar/events/:id', 'admin', ({ params, query, ctx }) => {
    deleteEvent(ctx, id(params.id), query.get('scope') ?? undefined, query.get('occurrence') ?? undefined);
    return { ok: true };
  });
  add('POST', '/calendar/events/:id/restore', 'admin', ({ params, body, ctx }) => restoreOccurrence(ctx, id(params.id), obj(body).occurrence));

  // Prüfungen: fällig, per Scan durchführen, Prüfprotokoll
  const inspectionFilter = (query: URLSearchParams) => ({
    typeId: optId(query.get('typeId')),
    vehicleId: optId(query.get('vehicleId')),
    categoryId: optId(query.get('categoryId')),
    locationId: optId(query.get('locationId')),
  });
  add('GET', '/inspections/due', 'viewer', ({ query }) =>
    dueInspections(db(), { ...inspectionFilter(query), until: optDate(query.get('until'), 'Stichtag') }),
  );
  add('POST', '/inspections', 'staff', ({ body, ctx }) => {
    const b = obj(body);
    return performInspection(ctx, id(b.materialId, 'Material'), id(b.typeId, 'Prüfart'), parseInspectionInput(body));
  });
  add('GET', '/inspections/records', 'viewer', ({ query }) =>
    listInspectionRecords(db(), {
      ...inspectionFilter(query),
      materialId: optId(query.get('materialId')),
      from: optDate(query.get('from'), 'Von'),
      to: optDate(query.get('to'), 'Bis'),
      result: query.get('result') ? oneOf(query.get('result'), ['passed', 'failed'] as const, 'Ergebnis') : null,
    }),
  );
  add('DELETE', '/inspections/records/:id', 'staff', ({ params, ctx }) => {
    undoInspection(ctx, id(params.id));
    return { ok: true };
  });
  add('POST', '/materials/:id/new-code', 'staff', ({ params, ctx }) => reissueCode(ctx, id(params.id)));
  add('GET', '/materials/:id/photo', 'viewer', ({ params }) => ({ data: getPhoto(db(), id(params.id)) }));
  add('PUT', '/materials/:id/photo', 'staff', ({ params, body, ctx }) => {
    setPhoto(ctx, id(params.id), obj(body).data);
    return getMaterial(db(), id(params.id));
  });
  add('POST', '/labels/printed', 'staff', ({ body, ctx }) => {
    const ids = Array.isArray(obj(body).ids) ? (obj(body).ids as unknown[]).map((x) => optId(x)).filter((x): x is number => x !== null) : [];
    markLabelsPrinted(ctx, ids.slice(0, 5000));
    return { ok: true };
  });
  add('POST', '/labels/photos', 'viewer', ({ body }) => {
    const ids = Array.isArray(obj(body).ids) ? (obj(body).ids as unknown[]).map((x) => optId(x)).filter((x): x is number => x !== null) : [];
    const out: Record<number, string> = {};
    for (const mid of ids.slice(0, 500)) {
      const p = getPhoto(db(), mid);
      if (p) out[mid] = p;
    }
    return out;
  });

  // ---------------------------------------------------------------- Ausgabe / Rücknahme
  add('GET', '/issues', 'viewer', ({ query }) =>
    listIssues(db(), {
      status: oneOf(query.get('status'), ['open', 'closed', 'all'] as const, 'Status', 'all'),
      kind: query.get('kind') ? oneOf(query.get('kind'), ['issue', 'loan'] as const, 'Art') : undefined,
      search: str(query.get('search'), { max: 200 }),
      overdue: bool(query.get('overdue')),
      due: bool(query.get('due')),
      limit: int(query.get('limit'), 'Anzahl', { fallback: 500, min: 1, max: 5000 }),
    }),
  );
  add('GET', '/issues/:id', 'viewer', ({ params }) => getIssue(db(), id(params.id)));
  add('POST', '/issues', 'staff', ({ body, ctx }) => {
    const b = obj(body);
    return createIssue(ctx, {
      kind: oneOf(b.kind, ['issue', 'loan'] as const, 'Art', 'issue'),
      unitName: str(b.unitName, { max: 200 }),
      dueAt: optDate(b.dueAt, 'Rückgabe bis'),
      purpose: str(b.purpose, { max: 300 }),
      note: str(b.note, { max: 2000 }),
      lines: parseLines(b.lines),
      reservationId: optId(b.reservationId),
      ignoreReservations: bool(b.ignoreReservations),
    });
  });
  add('PUT', '/issues/:id', 'staff', ({ params, body, ctx }) => {
    const b = obj(body);
    return updateIssue(ctx, id(params.id), {
      unitName: b.unitName === undefined ? undefined : str(b.unitName, { max: 200 }),
      dueAt: b.dueAt === undefined ? undefined : optDate(b.dueAt, 'Rückgabe bis'),
      purpose: b.purpose === undefined ? undefined : str(b.purpose, { max: 300 }),
      note: b.note === undefined ? undefined : str(b.note, { max: 2000 }),
      signed: b.signed === undefined ? undefined : bool(b.signed),
      recipient: b.recipient === undefined ? undefined : str(b.recipient, { max: 200 }),
    });
  });
  // Ausgabeliste korrigieren: mehrere Zeilen auf einmal (Herunterziehen, markierte Zeilen)
  add('PUT', '/issues/:id/lines', 'staff', ({ params, body, ctx }) => {
    const list = Array.isArray(obj(body).lines) ? (obj(body).lines as unknown[]) : [];
    if (list.length > 500) throw badRequest('Zu viele Zeilen (höchstens 500).');
    return updateLines(
      ctx,
      id(params.id),
      list.map((l) => {
        const o = obj(l);
        const text = (v: unknown, max: number) => (v === undefined ? undefined : str(v, { max }));
        return {
          id: id(o.id, 'Zeile'),
          recipient: text(o.recipient, 200),
          sheetName: text(o.sheetName, 300),
          sheetNumber: text(o.sheetNumber, 200),
          sheetDate: o.sheetDate === undefined ? undefined : optDate(o.sheetDate, 'Datum') ?? '',
          quantity: o.quantity === undefined ? undefined : num(o.quantity, 'Menge', { min: 0, max: 1e9 }),
          accessories: parseAccessories(o.accessories),
        };
      }),
    );
  });
  // Neu unterschreiben: gewählte offene Zeilen in eine neue Ausgabeliste übernehmen
  const renewInput = (body: unknown): RenewInput => {
    const b = obj(body);
    return {
      lineIds: Array.isArray(b.lineIds) ? b.lineIds.slice(0, 1000).map((x) => id(x, 'Zeile')) : [],
      issueIds: Array.isArray(b.issueIds) ? b.issueIds.slice(0, 100).map((x) => id(x, 'Liste')) : undefined,
      dueAt: b.dueAt === undefined ? undefined : optDate(b.dueAt, 'Frist'),
      unitName: b.unitName === undefined ? undefined : str(b.unitName, { max: 200 }),
      purpose: b.purpose === undefined ? undefined : str(b.purpose, { max: 300 }),
      note: b.note === undefined ? undefined : str(b.note, { max: 2000 }),
    };
  };
  add('POST', '/issues/:id/renew', 'staff', ({ params, body, ctx }) => renewIssue(ctx, id(params.id), renewInput(body)));
  // Mehrere Listen zu einer neuen Liste zusammenfassen
  add('POST', '/issues/renew', 'staff', ({ body, ctx }) => renewLines(ctx, renewInput(body)));
  add('POST', '/issues/:id/lines', 'staff', ({ params, body, ctx }) =>
    addLines(ctx, id(params.id), parseLines(obj(body).lines), bool(obj(body).ignoreReservations)),
  );
  add('DELETE', '/issues/:id/lines/:line', 'staff', ({ params, ctx }) => removeLine(ctx, id(params.id), id(params.line)));
  add('GET', '/recipients', 'viewer', () => listRecipients(db()));
  add('POST', '/returns', 'staff', ({ body, ctx }) => {
    const items = Array.isArray(obj(body).items) ? (obj(body).items as unknown[]) : [];
    return returnLines(
      ctx,
      items.slice(0, 500).map((i) => {
        const o = obj(i);
        return {
          lineId: id(o.lineId, 'Position'),
          quantity: o.quantity === undefined || o.quantity === null || o.quantity === '' ? null : num(o.quantity, 'Menge', { min: 0 }),
          note: str(o.note, { max: 1000 }),
          defect: bool(o.defect),
          accessories: parseAccessories(o.accessories),
        };
      }),
    );
  });
  add('GET', '/open-lines', 'viewer', ({ query }) =>
    openLinesFor(db(), { search: str(query.get('search'), { max: 200 }), recipient: str(query.get('recipient'), { max: 300 }) }),
  );
  add('GET', '/recipients/open', 'viewer', () => openRecipients(db()));

  // ---------------------------------------------------------------- Vormerkungen
  const reservationInput = (body: unknown): ReservationInput => {
    const b = obj(body);
    const plannedDate = optDate(b.plannedDate, 'Ausgabetag');
    if (!plannedDate) throw badRequest('Bitte den Ausgabetag angeben.');
    return {
      kind: oneOf(b.kind, ['issue', 'loan'] as const, 'Art', 'issue'),
      plannedDate,
      returnDate: optDate(b.returnDate, 'Rückgabe'),
      unitName: str(b.unitName, { max: 200 }),
      purpose: str(b.purpose, { max: 300 }),
      note: str(b.note, { max: 2000 }),
      lines: parseLines(b.lines).map(({ sheetDate: _date, ...line }) => line),
    };
  };
  add('GET', '/reservations', 'viewer', ({ query }) =>
    listReservations(db(), {
      status: oneOf(query.get('status'), ['open', 'issued', 'cancelled', 'all'] as const, 'Status', 'open'),
      search: str(query.get('search'), { max: 200 }),
      materialId: optId(query.get('material')),
      limit: int(query.get('limit'), 'Anzahl', { fallback: 500, min: 1, max: 5000 }),
    }),
  );
  add('GET', '/reservations/:id', 'viewer', ({ params }) => getReservation(db(), id(params.id)));
  add('POST', '/reservations', 'staff', ({ body, ctx }) => createReservation(ctx, reservationInput(body)));
  add('PUT', '/reservations/:id', 'staff', ({ params, body, ctx }) => updateReservation(ctx, id(params.id), reservationInput(body)));
  add('POST', '/reservations/:id/cancel', 'staff', ({ params, body, ctx }) => cancelReservation(ctx, id(params.id), str(obj(body).reason, { max: 500 })));
  // Vor dem Buchen: Ist Material davon vorgemerkt? (nur lesen)
  add(
    'POST',
    '/reservations/conflicts',
    'viewer',
    ({ body }) => {
      const b = obj(body);
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 1000).map((i) => {
        const o = obj(i);
        return { materialId: id(o.materialId, 'Material'), quantity: num(o.quantity, 'Menge', { fallback: 1, min: 0, max: 1e9 }) };
      });
      return issueConflicts(db(), items, optDate(b.dueAt, 'Frist'), optId(b.reservationId));
    },
    { readOnly: true },
  );
  add('GET', '/movements', 'viewer', ({ query }) =>
    listMovements(db(), {
      from: query.get('from') || null,
      to: query.get('to') || null,
      types: (query.get('types') ?? '').split(',').filter((t): t is MovementType => t in MOVEMENT_LABELS),
      search: str(query.get('search'), { max: 200 }),
      materialId: optId(query.get('material')),
      limit: int(query.get('limit'), 'Anzahl', { fallback: 1000, min: 1, max: 50000 }),
    }),
  );

  // ---------------------------------------------------------------- Inventur
  add('GET', '/stocktakes', 'viewer', ({ query }) => listStocktakes(db(), { includeCancelled: bool(query.get('all')) }));
  add('POST', '/stocktakes', 'staff', ({ body, ctx }) => {
    const b = obj(body);
    return startStocktake(ctx, optId(b.locationId), str(b.note, { max: 1000 }));
  });
  add('GET', '/stocktakes/:id', 'viewer', ({ params }) => getStocktake(db(), id(params.id)));
  add('POST', '/stocktakes/:id/scan', 'staff', ({ params, body, ctx }) => {
    const b = obj(body);
    const materialId = optId(b.materialId);
    return scanStocktake(ctx, id(params.id), materialId ? { materialId } : { code: str(b.code, { required: 'Code', max: 500, trim: false }) });
  });
  add('PUT', '/stocktakes/:id/items/:item', 'staff', ({ params, body, ctx }) => {
    const b = obj(body);
    const counted = b.countedQty === null || b.countedQty === undefined || b.countedQty === '' ? null : num(b.countedQty, 'Menge', { min: 0, max: 1e9 });
    return setStocktakeCount(ctx, id(params.id), id(params.item), counted);
  });
  add('POST', '/stocktakes/:id/close', 'staff', ({ params, body, ctx }) => {
    const b = obj(body);
    return closeStocktake(ctx, id(params.id), {
      applyQuantities: b.applyQuantities === undefined ? true : bool(b.applyQuantities),
      applyLocations: b.applyLocations === undefined ? true : bool(b.applyLocations),
      note: str(b.note, { max: 1000 }),
    });
  });
  add('POST', '/stocktakes/:id/cancel', 'staff', ({ params, ctx }) => cancelStocktake(ctx, id(params.id)));

  // ---------------------------------------------------------------- CSV-Import
  // Kategorien und Lagerorte neu anlegen dürfen nur Administratoren (wie in den Stammdaten).
  const importArgs = (body: unknown, user: SessionUser | null) => {
    const b = obj(body);
    return { rows: b.rows, createMissing: bool(b.createMissing) && !!user && roleAllows(user.role, 'admin') };
  };
  add('POST', '/import/materials/check', 'staff', ({ body, user }) => {
    const a = importArgs(body, user);
    return checkMaterialImport(db(), a.rows, a.createMissing);
  }, { readOnly: true });
  // Vor dem Import wird gesichert, damit sich ein versehentlicher Import zurückspielen lässt.
  const backupBeforeImport = (): boolean => {
    try {
      return core.backupNow('vor-import').length > 0;
    } catch {
      // Fehlgeschlagene Sicherung erscheint als Hinweis auf der Startseite – Import trotzdem möglich
      return false;
    }
  };
  add('POST', '/import/materials', 'staff', ({ body, user, ctx }) => {
    const a = importArgs(body, user);
    const backedUp = checkMaterialImport(db(), a.rows, a.createMissing).ok > 0 && backupBeforeImport();
    return { ...importMaterials(ctx, a.rows, a.createMissing), backedUp };
  });

  // ---------------------------------------------------------------- Export
  add('GET', '/export/materials', 'viewer', () => {
    const meta = getMeta(db());
    const cat = new Map(meta.categories.map((c) => [c.id, c.name]));
    const loc = new Map(meta.locations.map((l) => [l.id, l.name]));
    const veh = new Map(meta.vehicles.map((v) => [v.id, v.name]));
    const rows = listMaterials(db(), { status: 'all' });
    const header = [
      'Nummer',
      'Bezeichnung',
      'Art',
      'Bestand',
      'Einheit',
      'Ausgegeben',
      'Zustand',
      'Kategorie',
      'Lagerort',
      'Fahrzeug',
      'Hersteller',
      'Modell',
      'Seriennummer',
      'Versorgungsnummer',
      'Zubehör',
      'Nächste Prüfung',
      'Beschreibung',
      'Kommentar',
      ...meta.fields.map((f) => f.label),
      'QR-Code',
    ];
    return {
      filename: `MatBew-Material_${nowIso().slice(0, 10)}.csv`,
      content: toCsv(
        header,
        rows.map((m) => [
          m.number,
          m.name,
          kindLabel(m),
          m.quantity,
          m.unit,
          m.issuedQty,
          MATERIAL_STATUS_LABELS[m.status],
          m.categoryId ? cat.get(m.categoryId) ?? '' : '',
          m.locationId ? loc.get(m.locationId) ?? '' : '',
          m.vehicleId ? veh.get(m.vehicleId) ?? '' : '',
          m.manufacturer,
          m.model,
          m.serialNumber,
          m.supplyNumber,
          accessoryTypesFor(meta.accessoryTypes, m.categoryId)
            .map((t) => `${accessoryCount(m, t)} ${t.short}`)
            .join(', '),
          formatDate(m.inspectionDue),
          m.description,
          m.notes,
          ...meta.fields.map((f) => m.custom[f.key] ?? ''),
          m.code,
        ]),
      ),
    };
  });
  add('GET', '/export/movements', 'viewer', ({ query }) => {
    const rows = listMovements(db(), { from: query.get('from') || null, to: query.get('to') || null, limit: 50000 });
    return {
      filename: `MatBew-Bewegungen_${nowIso().slice(0, 10)}.csv`,
      content: toCsv(
        ['Zeitpunkt', 'Art', 'Kennung (SN/VersNr)', 'Bezeichnung', 'Menge', 'Empfänger', 'Ausgabe', 'Bearbeiter', 'Bemerkung'],
        rows.map((r) => [
          new Date(r.at).toLocaleString('de-DE'),
          MOVEMENT_LABELS[r.type],
          r.materialIdent,
          r.materialName,
          r.quantity,
          r.recipient,
          r.issueNumber,
          r.userName,
          r.note,
        ]),
      ),
    };
  });

  // ---------------------------------------------------------------- Stammdaten (Admin)
  add('PUT', '/settings', 'admin', ({ body, ctx }) => updateSettings(ctx, body));
  add('POST', '/categories', 'admin', ({ body, ctx }) => saveCategory(ctx, null, body));
  add('PUT', '/categories/:id', 'admin', ({ params, body, ctx }) => saveCategory(ctx, id(params.id), body));
  add('DELETE', '/categories/:id', 'admin', ({ params, ctx }) => (deleteCategory(ctx, id(params.id)), { ok: true }));
  add('POST', '/locations', 'admin', ({ body, ctx }) => saveLocation(ctx, null, body));
  add('PUT', '/locations/:id', 'admin', ({ params, body, ctx }) => saveLocation(ctx, id(params.id), body));
  add('DELETE', '/locations/:id', 'admin', ({ params, ctx }) => (deleteLocation(ctx, id(params.id)), { ok: true }));
  add('POST', '/vehicles', 'admin', ({ body, ctx }) => saveVehicle(ctx, null, body));
  add('PUT', '/vehicles/:id', 'admin', ({ params, body, ctx }) => saveVehicle(ctx, id(params.id), body));
  add('DELETE', '/vehicles/:id', 'admin', ({ params, ctx }) => (deleteVehicle(ctx, id(params.id)), { ok: true }));
  add('POST', '/inspection-types', 'admin', ({ body, ctx }) => saveInspectionType(ctx, null, body));
  add('PUT', '/inspection-types/:id', 'admin', ({ params, body, ctx }) => saveInspectionType(ctx, id(params.id), body));
  add('DELETE', '/inspection-types/:id', 'admin', ({ params, ctx }) => (deleteInspectionType(ctx, id(params.id)), { ok: true }));
  add('POST', '/accessory-types', 'admin', ({ body, ctx }) => saveAccessoryType(ctx, null, body));
  add('PUT', '/accessory-types/:id', 'admin', ({ params, body, ctx }) => saveAccessoryType(ctx, id(params.id), body));
  add('DELETE', '/accessory-types/:id', 'admin', ({ params, ctx }) => (deleteAccessoryType(ctx, id(params.id)), { ok: true }));
  add('POST', '/fields', 'admin', ({ body, ctx }) => saveField(ctx, null, body));
  add('PUT', '/fields/:id', 'admin', ({ params, body, ctx }) => saveField(ctx, id(params.id), body));
  add('DELETE', '/fields/:id', 'admin', ({ params, ctx }) => (deleteField(ctx, id(params.id)), { ok: true }));
  add('GET', '/label-layouts', 'viewer', () => listLayouts(db()));
  add('POST', '/label-layouts', 'staff', ({ body, ctx }) => saveLayout(ctx, null, body));
  add('PUT', '/label-layouts/:id', 'staff', ({ params, body, ctx }) => saveLayout(ctx, id(params.id), body));
  add('DELETE', '/label-layouts/:id', 'admin', ({ params, ctx }) => (deleteLayout(ctx, id(params.id)), { ok: true }));

  // ---------------------------------------------------------------- Benutzer (Admin)
  add('GET', '/users', 'admin', () => listUsers(db()));
  add('POST', '/users', 'admin', async ({ body, ctx }) => {
    const b = obj(body);
    const user = await createUser(db(), {
      username: validateUsername(b.username),
      displayName: str(b.displayName, { max: 100 }) || String(b.username),
      role: oneOf(b.role, ['admin', 'staff', 'viewer'] as const, 'Rolle'),
      password: String(b.password ?? ''),
      mustChangePassword: b.mustChangePassword === undefined ? true : bool(b.mustChangePassword),
    });
    audit(ctx, 'create', 'user', user.id, `Benutzer „${user.username}“ (${user.role}) angelegt`);
    return user;
  });
  add('PUT', '/users/:id', 'admin', ({ params, body, ctx, user }) => {
    const b = obj(body);
    const uid = id(params.id);
    if (uid === user!.id && (b.active === false || (b.role && b.role !== 'admin'))) {
      throw badRequest('Das eigene Konto kann nicht deaktiviert oder herabgestuft werden.');
    }
    const updated = updateUser(db(), uid, {
      displayName: b.displayName === undefined ? undefined : str(b.displayName, { required: 'Name', max: 100 }),
      role: b.role === undefined ? undefined : oneOf(b.role, ['admin', 'staff', 'viewer'] as const, 'Rolle'),
      active: b.active === undefined ? undefined : bool(b.active),
    });
    audit(ctx, 'update', 'user', uid, `Benutzer „${updated.username}“ geändert (${updated.role}${updated.active ? '' : ', deaktiviert'})`);
    return updated;
  });
  add('POST', '/users/:id/password', 'admin', async ({ params, body, ctx }) => {
    const uid = id(params.id);
    const b = obj(body);
    await setPassword(db(), uid, String(b.password ?? ''), b.mustChange === undefined ? true : bool(b.mustChange));
    endSessions(db(), uid);
    audit(ctx, 'password-reset', 'user', uid, 'Passwort zurückgesetzt');
    return { ok: true };
  });
  add('GET', '/audit', 'admin', ({ query }) => {
    const search = str(query.get('search'), { max: 200 });
    const limit = int(query.get('limit'), 'Anzahl', { fallback: 500, min: 1, max: 10000 });
    const areaKey = query.get('area') ?? '';
    const from = optDate(query.get('from'), 'Von');
    const to = optDate(query.get('to'), 'Bis');
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (search) {
      const p = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(`(summary LIKE ? ESCAPE '\\' OR user_name LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\')`);
      args.push(p, p, p);
    }
    if (areaKey) {
      if (!Object.prototype.hasOwnProperty.call(AUDIT_AREAS, areaKey)) throw badRequest('Bereich unbekannt.');
      const entities = AUDIT_AREAS[areaKey as AuditArea].entities;
      where.push(`entity IN (${entities.map(() => '?').join(',')})`);
      args.push(...entities);
    }
    // Tage in Ortszeit, gespeichert wird in UTC
    if (from) {
      where.push('at >= ?');
      args.push(new Date(`${from}T00:00:00`).toISOString());
    }
    if (to) {
      const end = new Date(`${to}T00:00:00`);
      end.setDate(end.getDate() + 1);
      where.push('at < ?');
      args.push(end.toISOString());
    }
    return (
      db()
        .prepare(
          `SELECT id, at, user_name, action, entity, entity_id, summary, client FROM audit_log
           ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
           ORDER BY id DESC LIMIT ?`,
        )
        .all(...args, limit) as {
        id: number;
        at: string;
        user_name: string;
        action: string;
        entity: string;
        entity_id: string;
        summary: string;
        client: string;
      }[]
    ).map((r) => ({
      id: r.id,
      at: r.at,
      userName: r.user_name,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      summary: r.summary,
      client: r.client,
    }));
  });

  // ---------------------------------------------------------------- Datenspeicher & Sicherung (Admin)
  add('GET', '/server', 'admin', () => core.serverInfo());
  add('GET', '/backups', 'admin', () => core.backupStatus());
  // Hinweise zu Datensicherung und Datenschutz – für alle sichtbar (Startseite, Kopfleiste)
  add(
    'GET',
    '/status',
    'auth',
    () => {
      const due = dueIssues(db());
      return {
        issues: core.issues(),
        due: { soon: due.filter((d) => !d.overdue).length, overdue: due.filter((d) => d.overdue).length },
        calendar: calendarStatus(db()),
        reservations: reservationsDue(db()),
      };
    },
    { allowPasswordChange: true },
  );
  add('POST', '/status/dismiss', 'admin', ({ body, ctx }) => {
    const b = obj(body);
    const issueId = str(b.id, { required: 'Hinweis', max: 100 });
    const issue = core.issues({ includeDismissed: true }).find((i) => i.id === issueId);
    if (issue && !issue.dismissible) throw badRequest('Dieser Hinweis kann nicht ausgeblendet werden.');
    const dismissed = b.dismissed !== false;
    core.setDismissed(issueId, dismissed);
    audit(ctx, 'update', 'backup', '', `Hinweis „${issue?.title ?? issueId}“ ${dismissed ? 'ausgeblendet' : 'wieder eingeblendet'}`);
    return { issues: core.issues() };
  });
  add('POST', '/backups', 'admin', ({ ctx }) => {
    try {
      const files = core.backupNow('manuell');
      audit(ctx, 'backup', 'server', '', `Sicherung erstellt (${files.map((f) => f.folder).join(', ')})`);
      return core.backupStatus();
    } catch (err) {
      throw new ApiError(500, `Sicherung fehlgeschlagen: ${(err as Error).message}`);
    }
  });
  add('PUT', '/backups/settings', 'admin', ({ body, ctx }) => {
    const b = obj(body);
    const folder = b.folder === undefined ? undefined : str(b.folder, { required: 'Sicherungsordner', max: 500 });
    const secondFolder = b.secondFolder === undefined ? undefined : str(b.secondFolder, { max: 500 });
    try {
      if (folder !== undefined) checkBackupFolder(folder, 'Sicherungsordner');
      if (secondFolder) checkBackupFolder(secondFolder, 'Zweiter Speicherort');
    } catch (err) {
      throw badRequest((err as Error).message);
    }
    if (secondFolder && !core.config.backupKey) {
      throw badRequest('Für einen zweiten Speicherort bitte zuerst ein Sicherungspasswort festlegen – sonst wären die Daten bei Verlust der Festplatte lesbar.');
    }
    core.updateBackupSettings({
      ...(b.intervalHours === undefined ? {} : { intervalHours: int(b.intervalHours, 'Intervall', { min: 0, max: 24 * 30 }) }),
      ...(b.keep === undefined ? {} : { keep: int(b.keep, 'Anzahl', { min: 1, max: 1000 }) }),
      ...(b.keepWeekly === undefined ? {} : { keepWeekly: int(b.keepWeekly, 'Wochen', { min: 0, max: 520 }) }),
      ...(b.keepMonthly === undefined ? {} : { keepMonthly: int(b.keepMonthly, 'Monate', { min: 0, max: 240 }) }),
      ...(folder === undefined ? {} : { folder }),
      ...(secondFolder === undefined ? {} : { secondFolder }),
    });
    audit(ctx, 'update', 'backup', '', 'Sicherungseinstellungen geändert');
    return core.backupStatus();
  });
  add('POST', '/backups/password', 'admin', ({ body, ctx }) => {
    const b = obj(body);
    const password = b.password ? String(b.password) : null;
    if (password && password.length < 10) throw badRequest('Das Sicherungspasswort muss mindestens 10 Zeichen lang sein.');
    if (!password && core.config.backup.secondFolder.trim()) {
      throw badRequest('Solange ein zweiter Speicherort eingestellt ist, bleiben die Sicherungen verschlüsselt. Bitte zuerst den zweiten Speicherort entfernen.');
    }
    core.setBackupPassword(password);
    audit(ctx, 'update', 'backup', '', password ? 'Sicherungspasswort gesetzt (Sicherungen werden verschlüsselt)' : 'Sicherungsverschlüsselung ausgeschaltet');
    return core.backupStatus();
  });
  add('POST', '/backups/restore', 'admin', ({ body, ctx }) => {
    const b = obj(body);
    const password = b.password ? String(b.password) : null;
    try {
      const result =
        typeof b.picked === 'string' && b.picked
          ? core.restoreFromPicked(b.picked, password)
          : typeof b.data === 'string' && b.data
            ? core.restore(Buffer.from(b.data, 'base64'), password)
            : core.restoreFromFolder(str(b.name, { required: 'Sicherung', max: 200 }), password);
      // nach dem Einspielen ist eine neue Datenbankverbindung offen
      audit({ ...ctx, db: core.db }, 'restore', 'server', '', `Sicherung vom ${new Date(result.createdAt).toLocaleString('de-DE')} eingespielt`);
      return { ok: true, ...result };
    } catch (err) {
      if (err instanceof PasswordRequiredError) throw new ApiError(422, err.message);
      if (err instanceof ApiError) throw err;
      throw new ApiError(500, `Wiederherstellung fehlgeschlagen: ${(err as Error).message}`);
    }
  });

  // ---------------------------------------------------------------- Ausführen
  return async (req: ApiRequest): Promise<ApiResponse> => {
    try {
      const url = new URL(req.path, 'http://matbew.local');
      const method = req.method.toUpperCase();
      let matched: { route: Route; params: Record<string, string> } | null = null;
      let pathExists = false;
      for (const route of routes) {
        const m = route.pattern.exec(url.pathname);
        if (!m) continue;
        pathExists = true;
        if (route.method !== method) continue;
        const params: Record<string, string> = {};
        route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1] ?? '')));
        matched = { route, params };
        break;
      }
      if (!matched) return { status: pathExists ? 405 : 404, body: { error: pathExists ? 'Methode nicht erlaubt.' : 'Nicht gefunden.' } };
      const { route, params } = matched;

      let user: (SessionUser & { mustChangePassword: boolean }) | null = null;
      if (route.access !== 'public') {
        user = authenticate(core.db, req.token);
        if (!user) return { status: 401, body: { error: 'Bitte anmelden.' } };
        if (user.mustChangePassword && !route.allowPasswordChange) {
          return { status: 403, body: { error: 'Bitte zuerst ein neues Passwort festlegen.' } };
        }
        if (route.access !== 'auth' && !roleAllows(user.role, route.access)) {
          return { status: 403, body: { error: 'Dafür fehlt die Berechtigung.' } };
        }
      }
      const ctx: Ctx = { db: core.db, highWater: core.highWater, userName: user?.displayName ?? '', client: req.client };
      const result = await route.handler({ core, user, params, query: url.searchParams, body: req.body, token: req.token, client: req.client, ctx });
      if (method !== 'GET' && !route.readOnly) core.bump();
      return { status: 200, body: result ?? { ok: true } };
    } catch (err) {
      if (err instanceof ApiError) return { status: err.status, body: { error: err.message } };
      const message = (err as Error)?.message ?? String(err);
      if (/UNIQUE constraint failed/.test(message)) return { status: 409, body: { error: 'Eintrag bereits vorhanden.' } };
      if (/FOREIGN KEY constraint failed/.test(message)) return { status: 409, body: { error: 'Eintrag wird noch verwendet.' } };
      return { status: 500, body: { error: `Interner Fehler: ${message}` } };
    }
  };
}
