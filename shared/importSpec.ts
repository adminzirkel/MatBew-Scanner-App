/**
 * CSV-Import von Material und Personen: welche Felder es gibt und wie Spaltenüberschriften
 * (aus Excel-Listen, dem MatBew-Export oder der Vorlage) automatisch zugeordnet werden.
 */
import type { FieldDef } from './types';

export type ImportKind = 'materials' | 'persons';

export interface ImportField {
  key: string;
  label: string;
  /** Überschriften, die automatisch diesem Feld zugeordnet werden (klein, ohne Sonderzeichen). */
  aliases: string[];
  required?: boolean;
  hint?: string;
  /** Beispielwert für die Vorlage. */
  example?: string;
}

/** Ein Importzeile: Feldschlüssel → Zellinhalt (Text). */
export type ImportRow = Record<string, string>;

export interface ImportRowResult {
  /** Zeilennummer in der Datei (1 = Überschrift, Daten ab 2). */
  line: number;
  status: 'ok' | 'duplicate' | 'error';
  message: string;
  /** Kurzbeschreibung für die Vorschau, z. B. „Akkuschrauber · SN 4711“. */
  title: string;
}

export interface ImportCheckResult {
  rows: ImportRowResult[];
  ok: number;
  duplicates: number;
  errors: number;
  /** Kategorien/Lagerorte, die es noch nicht gibt. */
  missingCategories: string[];
  missingLocations: string[];
}

export interface ImportResult extends ImportCheckResult {
  createdIds: number[];
  /** Vor dem Import wurde eine Sicherung angelegt. */
  backedUp?: boolean;
  createdCategories: string[];
  createdLocations: string[];
}

export const MAX_IMPORT_ROWS = 5000;

export const MATERIAL_IMPORT_FIELDS: ImportField[] = [
  {
    key: 'name',
    label: 'Bezeichnung',
    aliases: ['bezeichnung', 'name', 'material', 'artikel', 'gegenstand', 'benennung', 'artikelbezeichnung'],
    required: true,
    example: 'Akkuschrauber 18 V',
  },
  {
    key: 'kind',
    label: 'Art',
    aliases: ['art', 'materialart'],
    hint: 'Einzelstück oder Mengenartikel – leer: Mengenartikel, wenn ein Bestand ≠ 1 angegeben ist',
    example: 'Einzelstück',
  },
  { key: 'quantity', label: 'Bestand', aliases: ['bestand', 'menge', 'anzahl', 'stückzahl', 'stueckzahl', 'stk'], example: '1' },
  { key: 'unit', label: 'Einheit', aliases: ['einheit', 'me', 'mengeneinheit'], example: 'Stück' },
  { key: 'minQuantity', label: 'Mindestbestand', aliases: ['mindestbestand', 'mindestmenge', 'meldebestand'] },
  { key: 'consumable', label: 'Verbrauchsmaterial', aliases: ['verbrauchsmaterial', 'verbrauch', 'verbrauchsartikel'], hint: 'ja/nein' },
  {
    key: 'status',
    label: 'Zustand',
    aliases: ['zustand', 'status'],
    hint: 'Einsatzbereit, Defekt, In Reparatur, Ausgemustert',
    example: 'Einsatzbereit',
  },
  { key: 'category', label: 'Kategorie', aliases: ['kategorie', 'gruppe', 'warengruppe', 'materialgruppe'], example: 'Werkzeug' },
  { key: 'location', label: 'Lagerort', aliases: ['lagerort', 'lager', 'standort', 'ort', 'lagerplatz'], example: 'Hauptlager' },
  { key: 'manufacturer', label: 'Hersteller', aliases: ['hersteller', 'marke', 'fabrikat'], example: 'Muster AG' },
  { key: 'model', label: 'Modell', aliases: ['modell', 'typ', 'modelltyp', 'typbezeichnung'], example: 'AS-18' },
  { key: 'serialNumber', label: 'Seriennummer', aliases: ['seriennummer', 'seriennr', 'sn', 'serialnumber', 'fertigungsnummer'], example: 'SN-0001' },
  { key: 'inventoryNumber', label: 'Inventarnummer', aliases: ['inventarnummer', 'inventarnr', 'invnr', 'inventar'] },
  {
    key: 'purchaseDate',
    label: 'Kaufdatum',
    aliases: ['kaufdatum', 'anschaffung', 'anschaffungsdatum', 'beschaffungsdatum', 'gekauftam'],
    hint: 'TT.MM.JJJJ',
    example: '15.03.2024',
  },
  { key: 'price', label: 'Preis', aliases: ['preis', 'wert', 'anschaffungspreis', 'kosten', 'preiseur'], example: '149,90' },
  {
    key: 'inspectionDue',
    label: 'Nächste Prüfung',
    aliases: ['nächsteprüfung', 'naechstepruefung', 'prüfung', 'prüftermin', 'prüfdatum', 'wartung'],
    hint: 'TT.MM.JJJJ',
  },
  { key: 'description', label: 'Beschreibung', aliases: ['beschreibung'] },
  { key: 'notes', label: 'Notizen', aliases: ['notizen', 'notiz', 'bemerkung', 'bemerkungen', 'hinweis', 'kommentar'] },
];

export const PERSON_IMPORT_FIELDS: ImportField[] = [
  { key: 'rank', label: 'Dienstgrad', aliases: ['dienstgrad', 'titel', 'anrede'] },
  { key: 'firstName', label: 'Vorname', aliases: ['vorname', 'firstname'], example: 'Max' },
  {
    key: 'lastName',
    label: 'Nachname',
    aliases: ['nachname', 'name', 'familienname', 'lastname'],
    required: true,
    hint: '„Nachname, Vorname“ in einer Spalte wird aufgeteilt',
    example: 'Mustermann',
  },
  {
    key: 'unit',
    label: 'Einheit/Abteilung',
    aliases: ['einheitabteilung', 'einheit', 'abteilung', 'bereich', 'firma', 'organisation'],
    example: 'Logistik',
  },
  { key: 'personnelNo', label: 'Personalnummer', aliases: ['personalnummer', 'personalnr', 'persnr', 'mitarbeiternummer'], example: 'P-1001' },
  { key: 'phone', label: 'Telefon', aliases: ['telefon', 'tel', 'telefonnummer', 'mobil', 'handy'] },
  { key: 'email', label: 'E-Mail', aliases: ['email', 'mail', 'emailadresse'] },
  { key: 'badge', label: 'Ausweisnummer', aliases: ['ausweisnummer', 'ausweis', 'ausweisnr', 'kartennummer', 'karte'] },
  { key: 'note', label: 'Notiz', aliases: ['notiz', 'notizen', 'bemerkung', 'bemerkungen'] },
];

/** Spalten des MatBew-Exports, die beim Import bewusst nicht übernommen werden. */
export const IGNORED_IMPORT_HEADERS = ['nummer', 'qrcode', 'ausgegeben', 'offeneteile'];

export function importFields(kind: ImportKind, customFields: FieldDef[] = []): ImportField[] {
  if (kind === 'persons') return PERSON_IMPORT_FIELDS;
  return [
    ...MATERIAL_IMPORT_FIELDS,
    ...customFields.map((f) => ({ key: `custom.${f.key}`, label: f.label, aliases: [normalizeHeader(f.label), normalizeHeader(f.key)] })),
  ];
}

export function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9äöü]/g, '');
}

/** Spalten automatisch zuordnen: Index der Spalte → Feldschlüssel ('' = nicht importieren). */
export function suggestMapping(headers: string[], fields: ImportField[]): string[] {
  const used = new Set<string>();
  return headers.map((h) => {
    const n = normalizeHeader(h);
    if (!n || IGNORED_IMPORT_HEADERS.includes(n)) return '';
    const field = fields.find((f) => !used.has(f.key) && (f.aliases.map(normalizeHeader).includes(n) || normalizeHeader(f.label) === n));
    if (!field) return '';
    used.add(field.key);
    return field.key;
  });
}
