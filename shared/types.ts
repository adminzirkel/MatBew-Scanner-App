import type { HolidayRegion } from './holidays';
import type { RepeatRule } from './recurrence';

/**
 * Datentypen, die Datenserver und Oberfläche gemeinsam nutzen (Antworten der Schnittstelle).
 * Zeitpunkte sind ISO-Zeichenketten in UTC, Kalenderdaten „JJJJ-MM-TT“.
 */

export type Role = 'admin' | 'staff' | 'viewer';

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  staff: 'Lager (Ausgabe & Pflege)',
  viewer: 'Nur lesen',
};

/** Rangfolge der Rollen: höhere Rollen dürfen alles, was niedrigere dürfen. */
export const ROLE_RANK: Record<Role, number> = { viewer: 1, staff: 2, admin: 3 };

export function roleAllows(role: Role | undefined | null, needed: Role): boolean {
  return role ? ROLE_RANK[role] >= ROLE_RANK[needed] : false;
}

export interface User {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  active: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export type MaterialKind = 'single' | 'bulk';
/**
 * Vom Nutzer gesetzter Zustand. „Ausgegeben (MAL)“ und „Leihe“ ergeben sich aus den offenen
 * Ausgaben bzw. Leihen. (Bis Version 0.2 gab es zusätzlich „Defekt“, jetzt Instandsetzung.)
 */
export type MaterialStatus = 'active' | 'repair' | 'retired';

export const MATERIAL_STATUS_LABELS: Record<MaterialStatus, string> = {
  active: 'Verfügbar',
  repair: 'Instandsetzung',
  retired: 'Ausgemustert',
};

export const MATERIAL_KIND_LABELS: Record<MaterialKind, string> = {
  single: 'Einzelstück',
  bulk: 'Mengenartikel',
};

export interface Material {
  id: number;
  /** Laufende Materialnummer, z. B. „M-00042“ – wird nie wiederverwendet. */
  number: string;
  /** Aktueller QR-Code (ohne Präfix), einmalig und nie wiederholt. */
  code: string;
  name: string;
  kind: MaterialKind;
  /** Bestand (Einzelstück: immer 1). */
  quantity: number;
  unit: string;
  /** Verbrauchsmaterial: Ausgabe mindert den Bestand dauerhaft, keine Rückgabe. */
  consumable: boolean;
  minQuantity: number | null;
  categoryId: number | null;
  locationId: number | null;
  /** Zugeordnetes Fahrzeug (z. B. eingebautes Funkgerät). */
  vehicleId: number | null;
  manufacturer: string;
  model: string;
  serialNumber: string;
  /** Versorgungsnummer (VersNr). Steht auf der Ausgabeliste, wenn keine Seriennummer hinterlegt ist. */
  supplyNumber: string;
  /** Nächster fälliger Prüftermin über alle Prüfungen des Materials (nur lesen). */
  inspectionDue: string | null;
  /**
   * Zubehör am Gerät je Zubehörart der Kategorie (Schlüssel = Zubehörart-ID), z. B. 3 FSP.
   * Fehlt ein Eintrag, gilt die Standardanzahl der Zubehörart (`accessoryCount`).
   */
  accessories: Record<string, number>;
  description: string;
  /** Kommentar, z. B. Beschreibung eines Mangels (nicht auf dem Etikett). */
  notes: string;
  status: MaterialStatus;
  custom: Record<string, string>;
  hasPhoto: boolean;
  /** Derzeit ausgegebene Menge (offene Ausgaben und Leihen, ohne Verbrauch). */
  issuedQty: number;
  /** Davon verliehen (offene Leihen). */
  loanedQty: number;
  /** Nächste offene Vormerkung (früheste zuerst). Das Material bleibt bis zur Ausgabe verfügbar. */
  reservation: MaterialReservation | null;
  /** Vorgemerkte Menge über alle offenen Vormerkungen. */
  reservedQty: number;
  /**
   * Die Kennung ist nicht eindeutig: keine Seriennummer und die Versorgungsnummer hat noch ein
   * anderes Material ohne Seriennummer. Dann steht zusätzlich die Materialnummer dabei.
   */
  identShared: boolean;
  labelPrintedAt: string | null;
  /** Zuletzt bei einer Inventur vorgefunden. */
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type MaterialInput = Omit<
  Material,
  | 'id'
  | 'number'
  | 'code'
  | 'hasPhoto'
  | 'issuedQty'
  | 'loanedQty'
  | 'reservation'
  | 'reservedQty'
  | 'identShared'
  | 'labelPrintedAt'
  | 'lastSeenAt'
  | 'createdAt'
  | 'updatedAt'
  | 'inspectionDue'
> & {
  /** Prüfungen des Materials; fehlt die Angabe, gelten beim Anlegen die Vorgaben der Kategorie. */
  inspections?: MaterialInspectionInput[];
};

export interface Vehicle {
  id: number;
  name: string;
  note: string;
}

export type IntervalUnit = 'weeks' | 'months';

/** Prüfart mit Frist, z. B. „Sichtprüfung“ alle 6 Monate. */
export interface InspectionType {
  id: number;
  name: string;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  /** Kategorien, deren neues Material diese Prüfung automatisch bekommt. */
  categoryIds: number[];
}

/** Prüfung an einem Material. */
export interface MaterialInspection {
  id: number;
  typeId: number;
  name: string;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  lastDone: string | null;
  nextDue: string | null;
}

export type InspectionResult = 'passed' | 'failed';

export const INSPECTION_RESULT_LABELS: Record<InspectionResult, string> = {
  passed: 'Bestanden',
  failed: 'Nicht bestanden',
};

/** Eintrag im Prüfprotokoll. */
export interface InspectionRecord {
  id: number;
  materialId: number | null;
  materialNumber: string;
  materialIdent: string;
  materialName: string;
  typeId: number | null;
  typeName: string;
  doneOn: string;
  result: InspectionResult;
  /** Nächste Prüfung nach dieser (bei „nicht bestanden“ unverändert). */
  nextDue: string | null;
  note: string;
  userName: string;
  at: string;
  /** Letzte Prüfung dieser Art am Gerät – nur sie kann zurückgenommen werden. */
  canUndo: boolean;
}

/** Fällige (oder noch nie durchgeführte) Prüfung an einem Material. */
export interface DueInspection {
  materialId: number;
  materialNumber: string;
  materialIdent: string;
  materialName: string;
  categoryId: number | null;
  vehicleId: number | null;
  locationId: number | null;
  status: MaterialStatus;
  issued: boolean;
  typeId: number;
  typeName: string;
  intervalValue: number;
  intervalUnit: IntervalUnit;
  lastDone: string | null;
  nextDue: string | null;
}

export interface InspectionScanResult {
  record: InspectionRecord;
  /** Am selben Tag schon geprüft: nichts geändert. */
  duplicate: boolean;
  /** Die Prüfart war am Gerät noch nicht eingetragen. */
  added: boolean;
  material: Material;
}

export interface MaterialInspectionInput {
  typeId: number;
  lastDone: string | null;
  /** Leer: wird aus „zuletzt geprüft“ und der Frist berechnet. */
  nextDue: string | null;
}

/** Zubehör, das zu jedem Material einer Kategorie gehört, z. B. Frequenzspeicher (FSP) am Funkgerät. */
export interface AccessoryType {
  id: number;
  categoryId: number;
  name: string;
  /** Kürzel auf der Ausgabeliste, z. B. „FSP“. */
  short: string;
  /** Anzahl je Gerät, wenn am Material nichts anderes eingetragen ist. */
  defaultQty: number;
}

export interface Category {
  id: number;
  name: string;
  color: string;
}

export interface Location {
  id: number;
  name: string;
  note: string;
}

export type FieldType = 'text' | 'number' | 'date' | 'select' | 'checkbox';

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Text',
  number: 'Zahl',
  date: 'Datum',
  select: 'Auswahlliste',
  checkbox: 'Ja/Nein',
};

/** Zusatzfeld, das Administratoren für alle Materialien anlegen können. */
export interface FieldDef {
  id: number;
  /** Platzhalter-Name für Etiketten, z. B. „farbe“ → {farbe}. */
  key: string;
  label: string;
  type: FieldType;
  options: string[];
  sort: number;
}

export interface IssueLine {
  id: number;
  issueId: number;
  materialId: number;
  materialNumber: string;
  materialName: string;
  serialNumber: string;
  unit: string;
  quantity: number;
  returnedQty: number;
  consumed: boolean;
  returnedAt: string | null;
  returnNote: string;
  /** Empfänger dieser Zeile (Dienstgrad, Name), frei eingetragen. */
  recipient: string;
  /** Angaben auf der Ausgabeliste: vorbelegt, aber frei änderbar. */
  sheetName: string;
  /** Spalte „Versorgungsnummer“: Seriennummer, sonst Versorgungsnummer. */
  sheetNumber: string;
  /** Datum der Ausgabe auf der Liste (JJJJ-MM-TT, leer = von Hand). */
  sheetDate: string;
  /** Mengenartikel (Menge änderbar); Einzelstücke haben immer Menge 1. */
  bulk: boolean;
  /** Mit ausgegebenes Zubehör, z. B. 2 FSP. */
  accessories: LineAccessory[];
  /** Neu unterschrieben: Zeile wurde in diese Ausgabeliste übernommen. */
  transferredTo: number | null;
  transferredNumber: string;
}

/** Zubehör auf einer Zeile der Ausgabeliste (Name und Kürzel zum Zeitpunkt der Ausgabe). */
export interface LineAccessory {
  typeId: number;
  short: string;
  name: string;
  qty: number;
  /** Davon zurückgegeben. */
  returned: number;
}

/** Zubehör bei Ausgabe oder Rücknahme: Zubehörart und Anzahl. */
export interface AccessoryQty {
  typeId: number;
  qty: number;
}

/** Art einer Ausgabe: mit Materialausgabeliste (MAL, Frist zum neu Unterschreiben) oder als Leihe (Rückgabedatum). */
export type IssueKind = 'issue' | 'loan';

export const ISSUE_KIND_LABELS: Record<IssueKind, string> = {
  issue: 'Ausgabe (MAL)',
  loan: 'Leihe',
};

export interface Issue {
  id: number;
  number: string;
  kind: IssueKind;
  /** Einheit/Teileinheit (Kopf der Ausgabeliste). */
  unitName: string;
  /** Alle Empfänger der Liste, durch Komma getrennt (für Übersichten und Suche). */
  recipients: string;
  issuedAt: string;
  issuedBy: string;
  dueAt: string | null;
  purpose: string;
  note: string;
  signedAt: string | null;
  closedAt: string | null;
  /** Neu unterschrieben: Vorgängerliste. */
  renewedFrom: number | null;
  renewedFromNumber: string;
  /** Alle Vorgängerlisten (mehrere, wenn Listen zusammengefasst wurden); nur in der Einzelansicht. */
  renewedFromAll: { id: number; number: string }[];
  lines: IssueLine[];
}

/** Ausgabeliste oder Leihe, deren Frist bald abläuft oder abgelaufen ist. */
export interface DueIssue {
  id: number;
  number: string;
  kind: IssueKind;
  recipients: string;
  unitName: string;
  dueAt: string;
  openLines: number;
  overdue: boolean;
}

/**
 * Vormerkung: Ausgabe oder Leihe für einen späteren Tag. Das Material bleibt bis zur Ausgabe im Bestand
 * und verfügbar, wird aber als vorgemerkt angezeigt. Am Tag wird daraus die Ausgabeliste bzw. Leihe.
 */
export type ReservationStatus = 'open' | 'issued' | 'cancelled';

export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, string> = {
  open: 'Vorgemerkt',
  issued: 'Ausgegeben',
  cancelled: 'Storniert',
};

export interface ReservationLine {
  id: number;
  /** null, wenn das Material inzwischen gelöscht wurde. */
  materialId: number | null;
  materialName: string;
  /** Kennung beim Vormerken (Seriennummer, sonst Versorgungsnummer). */
  materialIdent: string;
  unit: string;
  quantity: number;
  recipient: string;
  /** Bezeichnung und Versorgungsnummer für die Ausgabeliste. */
  sheetName: string;
  sheetNumber: string;
  accessories: AccessoryQty[];
}

export interface Reservation {
  id: number;
  /** z. B. „VM-2026-0001“ */
  number: string;
  kind: IssueKind;
  /** Geplanter Ausgabetag. */
  plannedDate: string;
  /** Leihe: Rückgabe bis (Pflicht); Ausgabe: voraussichtlich zurück (optional). */
  returnDate: string | null;
  unitName: string;
  purpose: string;
  note: string;
  /** Alle Empfänger, durch Komma getrennt. */
  recipients: string;
  status: ReservationStatus;
  /** Daraus entstandene Ausgabe bzw. Leihe. */
  issueId: number | null;
  issueNumber: string;
  lines: ReservationLine[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  closedAt: string | null;
  closedBy: string;
}

export interface ReservationLineInput {
  materialId: number;
  quantity: number;
  recipient: string;
  sheetName?: string;
  sheetNumber?: string;
  accessories?: AccessoryQty[];
}

export interface ReservationInput {
  kind: IssueKind;
  plannedDate: string;
  returnDate: string | null;
  unitName: string;
  purpose: string;
  note: string;
  lines: ReservationLineInput[];
}

/** Hinweis am Material: nächste offene Vormerkung. */
export interface MaterialReservation {
  id: number;
  number: string;
  kind: IssueKind;
  plannedDate: string;
  returnDate: string | null;
  recipient: string;
  quantity: number;
}

/** Vorgemerktes Material, das bei einer Ausgabe betroffen wäre. */
export interface ReservationConflict {
  reservationId: number;
  number: string;
  kind: IssueKind;
  plannedDate: string;
  returnDate: string | null;
  recipient: string;
  materialId: number;
  materialIdent: string;
  materialName: string;
  quantity: number;
}

/** Offene Ausgabeposition mit Angaben zur Ausgabe – für Übersichten. */
export interface OpenLine extends IssueLine {
  issueNumber: string;
  issueKind: IssueKind;
  issuedAt: string;
  dueAt: string | null;
}

/** Empfänger mit offenem Material (frei eingetragener Text, keine Personenverwaltung). */
export interface OpenRecipient {
  recipient: string;
  /** Offene Zeilen. */
  lines: number;
  /** Listen und Leihen, auf denen er steht. */
  issues: number;
  /** Davon mit abgelaufener Frist. */
  overdue: number;
}

export type MovementType = 'create' | 'issue' | 'loan' | 'return' | 'consume' | 'receive' | 'adjust' | 'status' | 'code' | 'inspection' | 'renew' | 'workshop';

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  create: 'Angelegt',
  issue: 'Ausgabe',
  loan: 'Leihe',
  return: 'Rücknahme',
  consume: 'Verbrauch',
  receive: 'Zugang',
  adjust: 'Bestandskorrektur',
  status: 'Zustand geändert',
  code: 'Neuer QR-Code',
  inspection: 'Prüfung',
  renew: 'Neu unterschrieben',
  workshop: 'Werkstatt',
};

export interface Movement {
  id: number;
  at: string;
  type: MovementType;
  materialId: number | null;
  materialNumber: string;
  /** Kennung des Materials: Seriennummer, sonst Versorgungsnummer, sonst Materialnummer. */
  materialIdent: string;
  materialName: string;
  quantity: number;
  /** Empfänger bei Ausgabe und Rücknahme. */
  recipient: string;
  issueId: number | null;
  issueNumber: string;
  userName: string;
  note: string;
}

export interface CodeHistoryEntry {
  code: string;
  createdAt: string;
  retiredAt: string | null;
}

export interface MaterialDetail {
  material: Material;
  inspections: MaterialInspection[];
  openLines: OpenLine[];
  movements: Movement[];
  codes: CodeHistoryEntry[];
}

// ---------------------------------------------------------------------------
// Etiketten
// ---------------------------------------------------------------------------

export type TextAlign = 'left' | 'center' | 'right';

interface ElementBase {
  id: string;
  /** Position und Größe in Millimetern (links oben). */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextElement extends ElementBase {
  type: 'text';
  /** Text mit Platzhaltern wie {nummer} oder {bezeichnung}. */
  text: string;
  /** Schriftgröße in Punkt. */
  fontSize: number;
  bold: boolean;
  italic: boolean;
  align: TextAlign;
  color: string;
  /** Zu langen Text verkleinern statt abschneiden. */
  shrink: boolean;
  mono: boolean;
}

export interface QrElement extends ElementBase {
  type: 'qr';
}

export interface ImageElement extends ElementBase {
  type: 'image';
  /** 'logo' = Logo aus den Einstellungen, 'photo' = Materialfoto, sonst Bild als data:-URL. */
  source: 'logo' | 'photo' | 'custom';
  src: string;
}

export interface BoxElement extends ElementBase {
  type: 'box';
  borderWidth: number;
  borderColor: string;
  fill: string;
  radius: number;
}

export type LabelElement = TextElement | QrElement | ImageElement | BoxElement;

export interface LabelLayout {
  id: number;
  name: string;
  widthMm: number;
  heightMm: number;
  elements: LabelElement[];
  isDefault: boolean;
  updatedAt: string;
}

export type LabelLayoutInput = Omit<LabelLayout, 'id' | 'updatedAt'>;

// ---------------------------------------------------------------------------
// Einstellungen, Übersicht, Server
// ---------------------------------------------------------------------------

/** Ausgabeliste nach Vordruck (Bw-2522/V-02.04). */
export interface IssueSheetSettings {
  title: string;
  /** Vorgabe für „Einheit/Teileinheit“, je Liste änderbar. */
  unitName: string;
  /** Formularnummer unten links, z. B. „Bw-2522/V-02.04“. */
  formCode: string;
}

export interface AppSettings {
  orgName: string;
  /** Logo als data:-URL (PNG/JPEG/SVG), für Etiketten und Ausgabeliste. */
  orgLogo: string | null;
  numberPrefix: string;
  numberDigits: number;
  issuePrefix: string;
  /** Präfix für Leihen, z. B. „L-“. */
  loanPrefix: string;
  defaultLoanDays: number | null;
  /** Frist der Materialausgabeliste in Wochen (danach neu unterschreiben). */
  issueDueWeeks: number;
  /** Erinnerung so viele Tage vor Ablauf der Frist. */
  dueReminderDays: number;
  /** Automatisch abmelden nach so vielen Minuten ohne Bedienung (0 = nie). */
  autoLogoutMinutes: number;
  issueSheet: IssueSheetSettings;
  /** Feiertage im Kalender: '' = keine, 'DE' = bundesweit, sonst Kürzel des Bundeslands. */
  holidayRegion: HolidayRegion;
}

export interface Meta {
  categories: Category[];
  locations: Location[];
  vehicles: Vehicle[];
  inspectionTypes: InspectionType[];
  accessoryTypes: AccessoryType[];
  fields: FieldDef[];
  settings: AppSettings;
  labelLayouts: LabelLayout[];
}

export interface DashboardData {
  totals: {
    materials: number;
    available: number;
    /** Ausgegeben mit Materialausgabeliste. */
    issued: number;
    /** Verliehen (Leihe). */
    loaned: number;
    /** Ausgegeben oder verliehen (Material mit offener Zeile). */
    out: number;
    overdue: number;
    /** Listen, deren Frist in den nächsten Tagen abläuft (noch nicht überfällig). */
    dueSoon: number;
    unavailable: number;
    inspectionDue: number;
    lowStock: number;
    openIssues: number;
    /** Material mit offener Vormerkung. */
    reserved: number;
  };
  openLines: OpenLine[];
  /** Listen und Leihen mit ablaufender oder abgelaufener Frist (fälligste zuerst). */
  due: DueIssue[];
  attention: Material[];
}

export type ScanLookup =
  | { kind: 'material'; material: Material; via: 'code' | 'old-code' | 'number' | 'serial' | 'supply' }
  | { kind: 'unknown'; raw: string };

/** Bereiche des Änderungsprotokolls (Filter), je Bereich die Einträge mit diesen `entity`-Werten. */
export const AUDIT_AREAS = {
  issue: { label: 'Ausgabe, Leihe und Vormerkung', entities: ['issue', 'reservation'] },
  material: { label: 'Material und Prüfungen', entities: ['material'] },
  workshop: { label: 'Werkstatt', entities: ['workshop'] },
  stocktake: { label: 'Inventur', entities: ['stocktake'] },
  calendar: { label: 'Kalender', entities: ['calendar'] },
  master: {
    label: 'Stammdaten und Einstellungen',
    entities: ['category', 'location', 'vehicle', 'inspection-type', 'accessory-type', 'field', 'label-layout', 'settings'],
  },
  user: { label: 'Benutzer und Anmeldung', entities: ['user'] },
  backup: { label: 'Datensicherung', entities: ['backup', 'server'] },
} as const;

export type AuditArea = keyof typeof AUDIT_AREAS;

/** Bereich eines Protokolleintrags. */
export function auditArea(entity: string): AuditArea | null {
  for (const [key, area] of Object.entries(AUDIT_AREAS)) if ((area.entities as readonly string[]).includes(entity)) return key as AuditArea;
  return null;
}

export interface AuditEntry {
  id: number;
  at: string;
  userName: string;
  action: string;
  entity: string;
  entityId: string;
  summary: string;
  client: string;
}

export interface BackupSettings {
  /** Automatische Sicherung alle … Stunden (0 = aus). */
  intervalHours: number;
  /** Die neuesten … Sicherungen je Ordner aufbewahren. */
  keep: number;
  /** Zusätzlich von den letzten … Wochen jeweils die letzte Sicherung der Woche. */
  keepWeekly: number;
  /** Zusätzlich von den letzten … Monaten jeweils die letzte Sicherung des Monats. */
  keepMonthly: number;
  folder: string;
  /** Zweiter Speicherort auf einem Laufwerk dieses Rechners (z. B. externe Festplatte), optional. */
  secondFolder: string;
  /** Sicherungen werden verschlüsselt (Sicherungspasswort gesetzt). */
  encrypted: boolean;
}

export interface BackupFile {
  name: string;
  folder: string;
  size: number;
  createdAt: string;
  encrypted: boolean;
}

/** Verschlüsselung eines Laufwerks (BitLocker), soweit Windows sie mitteilt. */
export type DriveEncryption = 'on' | 'off' | 'suspended' | 'unknown';

export interface BackupFolderState {
  path: string;
  role: 'main' | 'second';
  /** Ordner gerade erreichbar und beschreibbar (externe Festplatte angeschlossen)? */
  reachable: boolean;
  /** Letzte erfolgreiche Sicherung in diesen Ordner. */
  lastBackupAt: string | null;
  /** Freier Platz auf dem Laufwerk (nur wenn erreichbar). */
  freeBytes: number | null;
  /** Laufwerksbuchstabe, z. B. „E:“ (Windows), sonst Wurzel. */
  drive: string;
  encryption: DriveEncryption;
}

/** Hinweis zum Zustand von Datensicherung und Datenschutz (Startseite, Kopfleiste). */
export interface StatusIssue {
  id: string;
  level: 'warn' | 'error';
  title: string;
  detail: string;
  /** Darf ein Administrator den Hinweis ausblenden (z. B. BitLocker auf Windows Home nicht verfügbar)? */
  dismissible: boolean;
}

export interface BackupStatus {
  settings: BackupSettings;
  lastBackupAt: string | null;
  lastError: string | null;
  files: BackupFile[];
  dataDir: string;
  databaseSize: number;
  folders: BackupFolderState[];
  /** Verschlüsselung des Laufwerks mit dem Datenordner. */
  dataDrive: { drive: string; encryption: DriveEncryption };
  issues: StatusIssue[];
  /** Ausgeblendete Hinweise (IDs). */
  dismissed: string[];
}

/** Angaben zum Datenspeicher (liegt ausschließlich auf diesem Rechner). */
export interface ServerInfo {
  appVersion: string;
  dataDir: string;
}

export interface LoginResult {
  token: string;
  user: User;
}

export interface ApiErrorBody {
  error: string;
}

// ---------------------------------------------------------------------------
// Inventur
// ---------------------------------------------------------------------------

export type StocktakeStatus = 'open' | 'closed' | 'cancelled';

export const STOCKTAKE_STATUS_LABELS: Record<StocktakeStatus, string> = { open: 'Läuft', closed: 'Abgeschlossen', cancelled: 'Abgebrochen' };

/**
 * Ergebnis je Material:
 * open – noch nicht erfasst (nur während der Inventur), found – vorgefunden, missing – fehlt,
 * uncounted – Mengenartikel nicht gezählt, issued – ausgegeben (nicht im Lager erwartet),
 * issued-found – laut MatBew ausgegeben, aber im Lager vorgefunden, counted – Menge stimmt,
 * difference – Menge weicht ab, wrong-location – gehört zu einem anderen Lagerort,
 * retired – ausgemustert, aber vorgefunden.
 */
export type StocktakeItemState =
  | 'open'
  | 'found'
  | 'missing'
  | 'uncounted'
  | 'issued'
  | 'issued-found'
  | 'counted'
  | 'difference'
  | 'wrong-location'
  | 'retired';

export const STOCKTAKE_STATE_LABELS: Record<StocktakeItemState, string> = {
  open: 'Noch offen',
  found: 'Vorgefunden',
  missing: 'Fehlt',
  uncounted: 'Nicht gezählt',
  issued: 'Ausgegeben',
  'issued-found': 'Ausgegeben, aber vorgefunden',
  counted: 'Menge stimmt',
  difference: 'Mengenabweichung',
  'wrong-location': 'Falscher Lagerort',
  retired: 'Ausgemustert, aber vorgefunden',
};

export interface StocktakeItem {
  id: number;
  materialId: number | null;
  number: string;
  /** Seriennummer, sonst Versorgungsnummer (sonst interne Nummer). */
  ident: string;
  name: string;
  kind: MaterialKind;
  unit: string;
  /** Gehört zum Umfang der Inventur (Lagerort beim Start bzw. beim Erfassen). */
  inScope: boolean;
  /** Im Lager erwartete Menge (Bestand minus ausgegeben). */
  expectedQty: number;
  issuedQty: number;
  /** An wen ausgegeben (Namen, durch Komma getrennt). */
  issuedTo: string;
  /** Lagerort laut MatBew. */
  locationName: string;
  status: MaterialStatus;
  /** Gezählte bzw. vorgefundene Menge – null: noch nicht erfasst. */
  countedQty: number | null;
  scannedAt: string | null;
  scannedBy: string;
  state: StocktakeItemState;
}

export type StocktakeSummary = Record<StocktakeItemState, number>;

export interface Stocktake {
  id: number;
  number: string;
  locationId: number | null;
  /** Leer: alle Lagerorte. */
  locationName: string;
  status: StocktakeStatus;
  note: string;
  /** Zusammenfassung des Abschlusses (übernommene Mengen, Lagerorte). */
  result: string;
  startedAt: string;
  startedBy: string;
  closedAt: string | null;
  closedBy: string;
  summary: StocktakeSummary;
}

export interface StocktakeDetail {
  stocktake: Stocktake;
  items: StocktakeItem[];
}

export interface StocktakeScanResult {
  result: 'found' | 'again' | 'count' | 'issued' | 'wrong-location' | 'retired';
  message: string;
  item: StocktakeItem;
}

// ---------------------------------------------------------------------------
// Werkstatt
// ---------------------------------------------------------------------------

/** Ergebnis bei der Rückkehr aus der Werkstatt. */
export type WorkshopOutcome = 'repaired' | 'retired' | 'other';

export const WORKSHOP_OUTCOME_LABELS: Record<WorkshopOutcome, string> = {
  repaired: 'Instand gesetzt',
  retired: 'Nicht instandsetzbar (ausgemustert)',
  other: 'Zustand anders geändert',
};

export interface WorkshopItem {
  id: number;
  orderId: number;
  orderNumber: string;
  materialId: number | null;
  materialNumber: string;
  materialIdent: string;
  materialName: string;
  /** Mangel bei der Abgabe. */
  defect: string;
  returnedAt: string | null;
  returnedBy: string;
  outcome: WorkshopOutcome | null;
  returnNote: string;
}

export type WorkshopDocumentKind = 'handover' | 'return';

export const WORKSHOP_DOCUMENT_LABELS: Record<WorkshopDocumentKind, string> = {
  handover: 'Übergabebeleg',
  return: 'Rückgabe / Bericht',
};

/** Beleg zu einem Werkstattauftrag (ohne Inhalt; der kommt über /workshop/documents/:id). */
export interface WorkshopDocument {
  id: number;
  orderId: number;
  kind: WorkshopDocumentKind;
  fileName: string;
  mime: string;
  size: number;
  createdAt: string;
  createdBy: string;
}

export interface WorkshopOrder {
  id: number;
  /** z. B. W-2026-0001 */
  number: string;
  /** Werkstatt (frei eingetragen, frühere als Vorschlag). */
  workshop: string;
  /** Auftragsnummer der Werkstatt. */
  orderNumber: string;
  note: string;
  sentAt: string;
  sentBy: string;
  closedAt: string | null;
  items: WorkshopItem[];
  documents: WorkshopDocument[];
}

export interface WorkshopDocumentInput {
  fileName: string;
  /** data:-URL (PDF, JPEG, PNG oder WebP). */
  data: string;
  kind?: WorkshopDocumentKind;
}

// ---------------------------------------------------------------------------
// Kalender
// ---------------------------------------------------------------------------

/** Verknüpfung eines Termins mit einer Aufgabe: „Jetzt prüfen“ bzw. „Inventur beginnen“. */
export type CalendarLink =
  | { type: 'inspection'; typeId: number; vehicleId: number | null; categoryId: number | null }
  | { type: 'stocktake'; locationId: number | null };

/** Einzelner Termin einer Reihe, der abgesagt oder geändert wurde. */
export interface CalendarException {
  /** Ursprünglicher Tag des Termins in der Reihe. */
  occurrence: string;
  cancelled: boolean;
  /** Geändert: Tag des Termins (null = wie in der Reihe). */
  date: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  title: string | null;
  location: string | null;
  note: string | null;
}

export interface CalendarEventInput {
  title: string;
  /** Erster Tag (bei Reihen: erster Termin). */
  date: string;
  /** Letzter Tag bei mehrtägigen Terminen, sonst null. */
  endDate: string | null;
  /** „HH:MM“, null = ganztägig. */
  startTime: string | null;
  endTime: string | null;
  location: string;
  note: string;
  color: string;
  repeat: RepeatRule | null;
  /** Erinnerung so viele Tage vorher (0 = am selben Tag), null = keine. */
  reminderDays: number | null;
  link: CalendarLink | null;
}

export interface CalendarEvent extends CalendarEventInput {
  id: number;
  exceptions: CalendarException[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

/** Ein Termin, wie er im Kalender steht (bei Reihen: ein einzelner Termin). */
export interface CalendarOccurrence {
  eventId: number;
  /** Ursprünglicher Tag in der Reihe (Schlüssel für „nur diesen Termin“). */
  occurrence: string;
  date: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  title: string;
  location: string;
  note: string;
  color: string;
  recurring: boolean;
  /** Einzeln geändert (verschoben oder anderer Text). */
  changed: boolean;
  repeatText: string;
  reminderDays: number | null;
  link: CalendarLink | null;
}

/** Fristen eines Tages, zusammengefasst. */
export interface CalendarDueIssue {
  id: number;
  number: string;
  kind: IssueKind;
  recipients: string;
  openLines: number;
}

export interface CalendarDueInspections {
  typeId: number;
  typeName: string;
  count: number;
}

/** Vormerkung im Kalender (am geplanten Ausgabetag). */
export interface CalendarReservation {
  id: number;
  number: string;
  kind: IssueKind;
  recipients: string;
  purpose: string;
  /** Anzahl Zeilen (Geräte bzw. Positionen). */
  lines: number;
  plannedDate: string;
  returnDate: string | null;
}

export interface CalendarDay {
  date: string;
  holidays: string[];
  events: CalendarOccurrence[];
  issues: CalendarDueIssue[];
  inspections: CalendarDueInspections[];
  /** Offene Vormerkungen mit diesem Ausgabetag. */
  reservations: CalendarReservation[];
}

export interface CalendarRange {
  from: string;
  to: string;
  today: string;
  days: CalendarDay[];
  /** Überfällig (Frist vor heute) – erscheint am heutigen Tag. */
  overdue: {
    issues: (CalendarDueIssue & { dueAt: string })[];
    inspections: (CalendarDueInspections & { never: number })[];
    /** Vormerkungen, deren Ausgabetag vorbei ist, die aber nicht ausgegeben wurden. */
    reservations: CalendarReservation[];
  };
}

/** Offene Vormerkungen für Kopfleiste und Menü. */
export interface ReservationsDue {
  overdue: CalendarReservation[];
  today: CalendarReservation[];
  tomorrow: CalendarReservation[];
}

/** Termine für Kopfleiste und Startseite. */
export interface CalendarStatus {
  today: CalendarOccurrence[];
  /** Kommende Termine, an die heute erinnert wird. */
  reminders: CalendarOccurrence[];
}

export type CalendarEditScope = 'this' | 'following' | 'all';
