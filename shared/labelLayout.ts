/**
 * Etikettenlayouts: Vorlagen, Platzhalter und Hilfsfunktionen (ohne DOM).
 * Alle Maße in Millimetern, Schriftgrößen in Punkt.
 */
import type {
  AccessoryType,
  AppSettings,
  BoxElement,
  Category,
  FieldDef,
  ImageElement,
  LabelElement,
  LabelLayoutInput,
  Location,
  Material,
  QrElement,
  TextElement,
  Vehicle,
} from './types';
import { accessoryCount, accessoryTypesFor, materialIdentFull } from './materialInfo';
import { formatCode } from './qrCode';

/** Kleinste sinnvolle Kantenlänge eines QR-Codes (darunter lesen viele Scanner nicht mehr sicher). */
export const MIN_QR_MM = 10;
export const MAX_LABEL_MM = 300;

export interface Placeholder {
  key: string;
  label: string;
}

export const STANDARD_PLACEHOLDERS: Placeholder[] = [
  { key: 'kennung', label: 'Seriennummer, sonst Versorgungsnummer' },
  { key: 'bezeichnung', label: 'Bezeichnung' },
  { key: 'kategorie', label: 'Kategorie' },
  { key: 'lagerort', label: 'Lagerort' },
  { key: 'fahrzeug', label: 'Fahrzeug' },
  { key: 'hersteller', label: 'Hersteller' },
  { key: 'modell', label: 'Modell/Typ' },
  { key: 'seriennummer', label: 'Seriennummer' },
  { key: 'versorgungsnummer', label: 'Versorgungsnummer' },
  { key: 'beschreibung', label: 'Beschreibung' },
  { key: 'menge', label: 'Bestand' },
  { key: 'einheit', label: 'Einheit' },
  { key: 'pruefung', label: 'Nächste Prüfung' },
  { key: 'zubehoer', label: 'Zubehör (z. B. 3 FSP)' },
  { key: 'code', label: 'QR-Code (Text)' },
  { key: 'nummer', label: 'Materialnummer (intern)' },
  { key: 'organisation', label: 'Organisation' },
  { key: 'datum', label: 'Druckdatum' },
];

export const RESERVED_KEYS = new Set(STANDARD_PLACEHOLDERS.map((p) => p.key));

/** Platzhalter-Name aus einer Feldbezeichnung: „Farbe/Größe“ → „farbe_groesse“. */
export function slugKey(label: string): string {
  const base = label
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  return base || 'feld';
}

export function placeholdersFor(fields: FieldDef[]): Placeholder[] {
  return [...STANDARD_PLACEHOLDERS, ...fields.map((f) => ({ key: f.key, label: f.label }))];
}

/** Datum „JJJJ-MM-TT“ → „TT.MM.JJJJ“. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

export function formatQuantity(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toLocaleString('de-DE', { maximumFractionDigits: 3 });
}

export interface LabelContext {
  categories: Category[];
  locations: Location[];
  vehicles?: Vehicle[];
  accessoryTypes?: AccessoryType[];
  fields: FieldDef[];
  settings: Pick<AppSettings, 'orgName'>;
  today?: string;
}

/** Werte für alle Platzhalter eines Materials. */
export function labelValues(material: Material, ctx: LabelContext): Record<string, string> {
  const today = ctx.today ?? new Date().toISOString().slice(0, 10);
  const values: Record<string, string> = {
    kennung: materialIdentFull(material),
    nummer: material.number,
    bezeichnung: material.name,
    kategorie: ctx.categories.find((c) => c.id === material.categoryId)?.name ?? '',
    lagerort: ctx.locations.find((l) => l.id === material.locationId)?.name ?? '',
    fahrzeug: ctx.vehicles?.find((v) => v.id === material.vehicleId)?.name ?? '',
    hersteller: material.manufacturer,
    modell: material.model,
    seriennummer: material.serialNumber,
    versorgungsnummer: material.supplyNumber,
    // frühere Bezeichnung, damit bestehende Etiketten weiter funktionieren
    inventarnummer: material.supplyNumber,
    beschreibung: material.description,
    menge: material.kind === 'bulk' ? formatQuantity(material.quantity) : '',
    einheit: material.kind === 'bulk' ? material.unit : '',
    pruefung: formatDate(material.inspectionDue),
    zubehoer: accessoryTypesFor(ctx.accessoryTypes ?? [], material.categoryId)
      .map((t) => ({ t, n: accessoryCount(material, t) }))
      .filter(({ n }) => n > 0)
      .map(({ t, n }) => `${n} ${t.short}`)
      .join(', '),
    // Kaufdatum gibt es nicht mehr; ältere Etiketten zeigen eine leere Zeile statt des Platzhalters
    kaufdatum: '',
    code: formatCode(material.code),
    organisation: ctx.settings.orgName,
    datum: formatDate(today),
  };
  for (const f of ctx.fields) {
    const raw = material.custom[f.key] ?? '';
    values[f.key] = f.type === 'date' ? formatDate(raw) : f.type === 'checkbox' ? (raw === '1' ? 'Ja' : raw ? 'Nein' : '') : raw;
  }
  return values;
}

/**
 * Platzhalter ersetzen. Zeilen, die nur aus leeren Platzhaltern (und Trennzeichen) bestehen,
 * fallen weg – so bleibt z. B. „SN: {seriennummer}“ ohne Seriennummer nicht als „SN:“ stehen,
 * wenn die Zeile nur den Platzhalter enthält.
 */
export function fillTemplate(text: string, values: Record<string, string>): string {
  return text
    .split('\n')
    .map((line) => {
      let hadPlaceholder = false;
      let allEmpty = true;
      const filled = line.replace(/\{([a-z0-9_]+)\}/g, (match, key: string) => {
        if (!(key in values)) return match;
        hadPlaceholder = true;
        const v = values[key] ?? '';
        if (v) allEmpty = false;
        return v;
      });
      if (hadPlaceholder && allEmpty && filled.replace(/[\s:;,.\-–|/·]/g, '') === '') return null;
      return filled;
    })
    .filter((l): l is string => l !== null)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Elemente
// ---------------------------------------------------------------------------

let idCounter = 0;
export function newElementId(): string {
  idCounter += 1;
  return `e${Date.now().toString(36)}${idCounter.toString(36)}`;
}

export function textElement(partial: Partial<TextElement> & Pick<TextElement, 'x' | 'y' | 'w' | 'h' | 'text'>): TextElement {
  return {
    id: newElementId(),
    type: 'text',
    fontSize: 8,
    bold: false,
    italic: false,
    align: 'left',
    color: '#000000',
    shrink: true,
    mono: false,
    ...partial,
  };
}

export function qrElement(x: number, y: number, size: number): QrElement {
  return { id: newElementId(), type: 'qr', x, y, w: size, h: size };
}

export function imageElement(partial: Partial<ImageElement> & Pick<ImageElement, 'x' | 'y' | 'w' | 'h'>): ImageElement {
  return { id: newElementId(), type: 'image', source: 'logo', src: '', ...partial };
}

export function boxElement(partial: Partial<BoxElement> & Pick<BoxElement, 'x' | 'y' | 'w' | 'h'>): BoxElement {
  return { id: newElementId(), type: 'box', borderWidth: 0.3, borderColor: '#000000', fill: 'transparent', radius: 0, ...partial };
}

/** Element innerhalb des Etiketts halten und Mindestgrößen einhalten. */
export function clampElement<T extends LabelElement>(el: T, widthMm: number, heightMm: number): T {
  const minSize = el.type === 'qr' ? Math.min(MIN_QR_MM, widthMm, heightMm) : 1;
  let w = Math.max(minSize, Math.min(el.w, widthMm));
  let h = Math.max(el.type === 'box' ? 0.2 : minSize, Math.min(el.h, heightMm));
  if (el.type === 'qr') {
    const s = Math.min(w, h, widthMm, heightMm);
    w = s;
    h = s;
  }
  const x = Math.max(0, Math.min(el.x, widthMm - w));
  const y = Math.max(0, Math.min(el.y, heightMm - h));
  return { ...el, x: round(x), y: round(y), w: round(w), h: round(h) };
}

export function round(n: number, step = 0.1): number {
  const v = Number((Math.round(n / step) * step).toFixed(2));
  return v === 0 ? 0 : v; // keine „-0“
}

// ---------------------------------------------------------------------------
// Vorlagen
// ---------------------------------------------------------------------------

export interface LabelPreset {
  id: string;
  name: string;
  description: string;
  create: () => Omit<LabelLayoutInput, 'isDefault'>;
}

export const LABEL_PRESETS: LabelPreset[] = [
  {
    id: 'standard-50x25',
    name: 'Standard 50 × 25 mm',
    description: 'QR-Code links, Seriennummer (sonst Versorgungsnummer) und Bezeichnung rechts',
    create: () => ({
      name: 'Standard 50 × 25 mm',
      widthMm: 50,
      heightMm: 25,
      elements: [
        qrElement(2, 2.5, 20),
        textElement({ x: 24, y: 2.5, w: 24, h: 6, text: '{kennung}', fontSize: 11, bold: true }),
        textElement({ x: 24, y: 9, w: 24, h: 8, text: '{bezeichnung}', fontSize: 7 }),
        textElement({ x: 24, y: 17.5, w: 24, h: 5, text: '{organisation}', fontSize: 5.5, color: '#444444' }),
      ],
    }),
  },
  {
    id: 'brother-62x29',
    name: 'Etikettendrucker 62 × 29 mm',
    description: 'Passend für 62-mm-Endlosrollen (z. B. Brother QL)',
    create: () => ({
      name: 'Etikettendrucker 62 × 29 mm',
      widthMm: 62,
      heightMm: 29,
      elements: [
        qrElement(2, 2.5, 24),
        textElement({ x: 28, y: 2.5, w: 32, h: 6.5, text: '{kennung}', fontSize: 13, bold: true }),
        textElement({ x: 28, y: 9.5, w: 32, h: 8.5, text: '{bezeichnung}', fontSize: 8 }),
        textElement({ x: 28, y: 18.5, w: 32, h: 4, text: 'Fzg: {fahrzeug}', fontSize: 6 }),
        textElement({ x: 28, y: 22.5, w: 32, h: 4, text: '{organisation}', fontSize: 6, color: '#444444' }),
      ],
    }),
  },
  {
    id: 'large-100x50',
    name: 'Groß 100 × 50 mm',
    description: 'Mit Logo, Kategorie, Fahrzeug und Versorgungsnummer',
    create: () => ({
      name: 'Groß 100 × 50 mm',
      widthMm: 100,
      heightMm: 50,
      elements: [
        boxElement({ x: 0, y: 0, w: 100, h: 9, borderWidth: 0, fill: '#1e293b' }),
        textElement({ x: 3, y: 1.5, w: 70, h: 6, text: '{organisation}', fontSize: 10, bold: true, color: '#ffffff' }),
        qrElement(3, 12, 35),
        textElement({ x: 41, y: 12, w: 56, h: 8, text: '{kennung}', fontSize: 18, bold: true }),
        textElement({ x: 41, y: 21, w: 56, h: 10, text: '{bezeichnung}', fontSize: 10 }),
        textElement({ x: 41, y: 32, w: 56, h: 14, text: 'Kategorie: {kategorie}\nFahrzeug: {fahrzeug}\nVersNr: {versorgungsnummer}', fontSize: 7 }),
      ],
    }),
  },
  {
    id: 'small-38x21',
    name: 'Klein 38 × 21 mm',
    description: 'Für A4-Etikettenbögen (z. B. 65 Etiketten je Bogen)',
    create: () => ({
      name: 'Klein 38 × 21 mm',
      widthMm: 38.1,
      heightMm: 21.2,
      elements: [
        qrElement(1.5, 2.1, 17),
        textElement({ x: 19.5, y: 2.5, w: 17.5, h: 6, text: '{kennung}', fontSize: 8, bold: true }),
        textElement({ x: 19.5, y: 9, w: 17.5, h: 10, text: '{bezeichnung}', fontSize: 6 }),
      ],
    }),
  },
  {
    id: 'qr-only-25',
    name: 'Nur QR 25 × 30 mm',
    description: 'QR-Code mit Seriennummer (sonst Versorgungsnummer) darunter',
    create: () => ({
      name: 'Nur QR 25 × 30 mm',
      widthMm: 25,
      heightMm: 30,
      elements: [qrElement(2.5, 1.5, 20), textElement({ x: 1, y: 23, w: 23, h: 5.5, text: '{kennung}', fontSize: 9, bold: true, align: 'center' })],
    }),
  },
];

/** Größe eines Elements prüfen und Werte zurechtrücken (für vom Server geladene Layouts). */
export function sanitizeElements(elements: unknown, widthMm: number, heightMm: number): LabelElement[] {
  if (!Array.isArray(elements)) return [];
  const out: LabelElement[] = [];
  for (const raw of elements.slice(0, 100)) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    const str = (v: unknown, d: string, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : d);
    const base = { id: str(e.id, newElementId(), 40), x: num(e.x, 0), y: num(e.y, 0), w: num(e.w, 10), h: num(e.h, 5) };
    let el: LabelElement | null = null;
    if (e.type === 'text') {
      el = {
        ...base,
        type: 'text',
        text: str(e.text, ''),
        fontSize: Math.min(72, Math.max(3, num(e.fontSize, 8))),
        bold: e.bold === true,
        italic: e.italic === true,
        align: e.align === 'center' || e.align === 'right' ? e.align : 'left',
        color: str(e.color, '#000000', 20),
        shrink: e.shrink !== false,
        mono: e.mono === true,
      };
    } else if (e.type === 'qr') {
      el = { ...base, type: 'qr' };
    } else if (e.type === 'image') {
      el = {
        ...base,
        type: 'image',
        source: e.source === 'photo' || e.source === 'custom' ? e.source : 'logo',
        src: str(e.src, '', 2_000_000),
      };
    } else if (e.type === 'box') {
      el = {
        ...base,
        type: 'box',
        borderWidth: Math.min(5, Math.max(0, num(e.borderWidth, 0.3))),
        borderColor: str(e.borderColor, '#000000', 20),
        fill: str(e.fill, 'transparent', 20),
        radius: Math.min(20, Math.max(0, num(e.radius, 0))),
      };
    }
    if (el) out.push(clampElement(el, widthMm, heightMm));
  }
  return out;
}
