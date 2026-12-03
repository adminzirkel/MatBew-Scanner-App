/**
 * Etiketten drucken: auf einem Etikettendrucker (ein Etikett je Seite) oder auf
 * A4-Etikettenbögen (mit Startposition für angebrochene Bögen und Feinjustierung).
 */
import { materialIdent } from '../../shared/materialInfo';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { LabelLayout, Material } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { LabelView, ScaledLabel, type LabelData } from '../components/LabelView';
import { PrintPortal } from '../components/PrintPortal';
import { useToast } from '../components/Toast';
import { labelDataFor } from '../domain/labelSample';
import { apiGet, apiPost, errorText } from '../lib/api';
import { getDesktop } from '../lib/desktop';
import { printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';

interface Sheet {
  id: string;
  name: string;
  labelW: number;
  labelH: number;
  cols: number;
  rows: number;
  top: number;
  left: number;
  gapX: number;
  gapY: number;
}

const A4_W = 210;
const A4_H = 297;

/** Gängige A4-Etikettenbögen. Maße bitte mit der Packungsangabe vergleichen. */
const SHEETS: Sheet[] = [
  { id: 'l7651', name: '38,1 × 21,2 mm – 65 je Bogen (z. B. Zweckform L7651 / 3666)', labelW: 38.1, labelH: 21.2, cols: 5, rows: 13, top: 10.7, left: 4.75, gapX: 2.5, gapY: 0 },
  { id: 'l4732', name: '35,6 × 16,9 mm – 80 je Bogen (z. B. Zweckform L4732)', labelW: 35.6, labelH: 16.9, cols: 5, rows: 16, top: 13, left: 11, gapX: 2.5, gapY: 0 },
  { id: '3474', name: '70 × 37 mm – 24 je Bogen (z. B. Zweckform 3474)', labelW: 70, labelH: 37, cols: 3, rows: 8, top: 0.5, left: 0, gapX: 0, gapY: 0 },
  { id: '3475', name: '70 × 36 mm – 24 je Bogen (z. B. Zweckform 3475)', labelW: 70, labelH: 36, cols: 3, rows: 8, top: 4.5, left: 0, gapX: 0, gapY: 0 },
  { id: 'l7163', name: '99,1 × 38,1 mm – 14 je Bogen (z. B. Zweckform L7163)', labelW: 99.1, labelH: 38.1, cols: 2, rows: 7, top: 15.1, left: 4.65, gapX: 2.5, gapY: 0 },
  { id: '3427', name: '105 × 74 mm – 8 je Bogen (z. B. Zweckform 3427)', labelW: 105, labelH: 74, cols: 2, rows: 4, top: 0, left: 0, gapX: 0, gapY: 0 },
];

type Mode = 'printer' | 'sheet' | 'paper';

interface PrintSettings {
  mode: Mode;
  sheetId: string;
  custom: Sheet;
  offsetX: number;
  offsetY: number;
  printer: string;
  silent: boolean;
}

const SETTINGS_KEY = 'matbew-etikettendruck';
const DEFAULT_PRINT: PrintSettings = {
  mode: 'printer',
  sheetId: SHEETS[0]!.id,
  custom: { id: 'custom', name: 'Eigener Bogen', labelW: 50, labelH: 25, cols: 4, rows: 11, top: 10, left: 5, gapX: 0, gapY: 0 },
  offsetX: 0,
  offsetY: 0,
  printer: '',
  silent: false,
};

function loadPrintSettings(): PrintSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<PrintSettings>;
    return { ...DEFAULT_PRINT, ...stored, custom: { ...DEFAULT_PRINT.custom, ...(stored.custom ?? {}) } };
  } catch {
    return DEFAULT_PRINT;
  }
}

/** Normales Papier: so viele Etiketten wie passen, mit Schnittabstand. */
function paperSheet(layout: Pick<LabelLayout, 'widthMm' | 'heightMm'>): Sheet {
  const margin = 8;
  const gap = 3;
  const cols = Math.max(1, Math.floor((A4_W - 2 * margin + gap) / (layout.widthMm + gap)));
  const rows = Math.max(1, Math.floor((A4_H - 2 * margin + gap) / (layout.heightMm + gap)));
  const usedW = cols * layout.widthMm + (cols - 1) * gap;
  const usedH = rows * layout.heightMm + (rows - 1) * gap;
  return { id: 'paper', name: 'Normales Papier', labelW: layout.widthMm, labelH: layout.heightMm, cols, rows, top: (A4_H - usedH) / 2, left: (A4_W - usedW) / 2, gapX: gap, gapY: gap };
}

interface Item {
  key: string;
  material: Material;
  data: LabelData;
}

export function LabelPrintPage() {
  const [params] = useSearchParams();
  const { meta } = useSession();
  const staff = useCan('staff');
  const toast = useToast();
  const desktop = getDesktop();
  const ids = (params.get('ids') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const [materials, setMaterials] = useState<Material[] | null>(null);
  const [photos, setPhotos] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [layoutId, setLayoutId] = useState<number | null>(null);
  const [copies, setCopies] = useState(1);
  const [start, setStart] = useState(1);
  const [settings, setSettings] = useState<PrintSettings>(loadPrintSettings);
  const [printers, setPrinters] = useState<{ name: string; displayName: string; isDefault: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const layouts = meta.labelLayouts;
  const layout = layouts.find((l) => l.id === layoutId) ?? layouts.find((l) => l.isDefault) ?? layouts[0];
  const usesPhoto = Boolean(layout?.elements.some((e) => e.type === 'image' && e.source === 'photo'));

  useEffect(() => {
    if (!ids.length) return setMaterials([]);
    apiGet<Material[]>(`/materials?ids=${ids.join(',')}&status=all`)
      .then((list) => setMaterials([...list].sort((a, b) => a.number.localeCompare(b.number, 'de', { numeric: true }))))
      .catch((err) => setError(errorText(err)));
  }, [params.get('ids')]); // eslint-disable-line

  useEffect(() => {
    if (!usesPhoto || !materials) return;
    const withPhoto = materials.filter((m) => m.hasPhoto && !(m.id in photos)).map((m) => m.id);
    if (!withPhoto.length) return;
    apiPost<Record<number, string>>('/labels/photos', { ids: withPhoto })
      .then((r) => setPhotos((p) => ({ ...p, ...r })))
      .catch(() => undefined);
  }, [usesPhoto, materials]); // eslint-disable-line

  useEffect(() => {
    desktop
      ?.printers()
      .then(setPrinters)
      .catch(() => undefined);
  }, []); // eslint-disable-line

  const update = (patch: Partial<PrintSettings>) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignorieren
      }
      return next;
    });

  const items = useMemo<Item[]>(() => {
    if (!materials) return [];
    const out: Item[] = [];
    for (const m of materials) {
      const data = labelDataFor(m, meta, photos[m.id] ?? null);
      for (let c = 0; c < copies; c += 1) out.push({ key: `${m.id}-${c}`, material: m, data });
    }
    return out;
  }, [materials, copies, photos, meta]);

  const sheet: Sheet | null = !layout
    ? null
    : settings.mode === 'paper'
      ? paperSheet(layout)
      : settings.mode === 'sheet'
        ? settings.sheetId === 'custom'
          ? settings.custom
          : (SHEETS.find((s) => s.id === settings.sheetId) ?? SHEETS[0]!)
        : null;
  const perSheet = sheet ? sheet.cols * sheet.rows : 1;
  const startIndex = settings.mode === 'sheet' ? Math.min(Math.max(1, start), perSheet) - 1 : 0;

  // Etiketten auf Bögen verteilen
  const pages = useMemo(() => {
    if (!sheet) return [];
    const slots: (Item | null)[] = [...Array<null>(startIndex).fill(null), ...items];
    const out: (Item | null)[][] = [];
    for (let i = 0; i < slots.length; i += perSheet) out.push(slots.slice(i, i + perSheet));
    return out;
  }, [sheet, items, startIndex, perSheet]);

  const sizeMismatch = Boolean(sheet && layout && settings.mode === 'sheet' && (layout.widthMm > sheet.labelW + 0.5 || layout.heightMm > sheet.labelH + 0.5));

  const print = async (pdf = false) => {
    if (!layout || !items.length) return;
    setBusy(true);
    try {
      const page = settings.mode === 'printer' ? { widthMm: layout.widthMm, heightMm: layout.heightMm } : { widthMm: A4_W, heightMm: A4_H };
      if (pdf) {
        const file = await savePdf({ ...page, marginMm: 0, defaultName: `Etiketten_${new Date().toISOString().slice(0, 10)}.pdf` });
        if (file) toast(`Gespeichert: ${file}`);
        return;
      }
      const r = await printPages({ ...page, marginMm: 0, deviceName: settings.printer || undefined, silent: settings.silent });
      if (!r.ok) {
        if (r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
        return;
      }
      if (staff && materials) {
        await apiPost('/labels/printed', { ids: materials.map((m) => m.id) }).catch(() => undefined);
      }
      setDone(true);
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link to="/etiketten" className="back-link">
      <Icon name="chevronLeft" size={16} /> Etiketten
    </Link>
  );

  if (error) return <div className="page"><PageHeader back={back} title="Etiketten drucken" /><p className="error-box">{error}</p></div>;
  if (!materials) return <div className="page"><p className="muted">Lädt …</p></div>;
  if (!materials.length || !layout) {
    return (
      <div className="page">
        <PageHeader back={back} title="Etiketten drucken" />
        <Empty title="Kein Material ausgewählt" text="In der Materialliste Einträge auswählen und „Etiketten drucken“ wählen.">
          <Link to="/material" className="btn btn-primary">
            Zur Materialliste
          </Link>
        </Empty>
      </div>
    );
  }

  const previewScale = settings.mode === 'printer' ? Math.min(2, 64 / layout.widthMm, 40 / layout.heightMm) : 0.62;

  return (
    <div className="page">
      <PageHeader
        back={back}
        title="Etiketten drucken"
        subtitle={`${materials.length} Material${materials.length === 1 ? '' : 'ien'} · ${items.length} Etikett${items.length === 1 ? '' : 'en'}${sheet ? ` · ${pages.length} Bogen` : ''}`}
        actions={
          <>
            <button type="button" className="btn" onClick={() => void print(true)} disabled={busy}>
              <Icon name="download" /> PDF
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void print()} disabled={busy}>
              <Icon name="printer" /> Drucken
            </button>
          </>
        }
      />
      {done && (
        <div className="info-box ok">
          <Icon name="check" />
          <span>Druckauftrag gesendet{staff ? ' – die Etiketten sind als gedruckt vermerkt.' : '.'}</span>
        </div>
      )}
      <div className="print-layout">
        <aside className="card print-options">
          <label className="field">
            <span>Layout</span>
            <select value={layout.id} onChange={(e) => setLayoutId(Number(e.target.value))}>
              {layouts.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.widthMm} × {l.heightMm} mm)
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Exemplare je Material</span>
            <input type="number" min={1} max={20} value={copies} onChange={(e) => setCopies(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
          </label>

          <div className="field">
            <span>Drucken auf</span>
            <div className="choice-list">
              {(
                [
                  ['printer', 'Etikettendrucker', 'Ein Etikett je Seite (z. B. Brother, Dymo, Zebra)'],
                  ['sheet', 'A4-Etikettenbogen', 'Vorgestanzte Bögen im normalen Drucker'],
                  ['paper', 'Normales Papier (A4)', 'Zum Ausschneiden und Aufkleben/Laminieren'],
                ] as const
              ).map(([key, title, text]) => (
                <button key={key} type="button" className={`choice ${settings.mode === key ? 'active' : ''}`} onClick={() => update({ mode: key })}>
                  <Icon name={key === 'printer' ? 'tag' : key === 'sheet' ? 'list' : 'file'} />
                  <span>
                    <strong>{title}</strong>
                    <small>{text}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>

          {settings.mode === 'sheet' && (
            <>
              <label className="field">
                <span>Bogen</span>
                <select value={settings.sheetId} onChange={(e) => update({ sheetId: e.target.value })}>
                  {SHEETS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  <option value="custom">Eigene Maße …</option>
                </select>
              </label>
              {settings.sheetId === 'custom' && (
                <div className="form-grid two">
                  {(
                    [
                      ['labelW', 'Etikett Breite (mm)'],
                      ['labelH', 'Etikett Höhe (mm)'],
                      ['cols', 'Spalten'],
                      ['rows', 'Zeilen'],
                      ['left', 'Rand links (mm)'],
                      ['top', 'Rand oben (mm)'],
                      ['gapX', 'Abstand waagerecht (mm)'],
                      ['gapY', 'Abstand senkrecht (mm)'],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="field compact">
                      <span>{label}</span>
                      <input
                        type="number"
                        step={k === 'cols' || k === 'rows' ? 1 : 0.1}
                        min={k === 'cols' || k === 'rows' ? 1 : 0}
                        value={settings.custom[k]}
                        onChange={(e) => update({ custom: { ...settings.custom, [k]: Math.max(k === 'cols' || k === 'rows' ? 1 : 0, Number(e.target.value) || 0) } })}
                      />
                    </label>
                  ))}
                </div>
              )}
              <label className="field">
                <span>Beginnen bei Etikett Nr.</span>
                <input type="number" min={1} max={perSheet} value={start} onChange={(e) => setStart(Math.max(1, Math.min(perSheet, Number(e.target.value) || 1)))} />
                <small className="hint">Für angebrochene Bögen: Zählung zeilenweise von links oben.</small>
              </label>
              {sizeMismatch && (
                <p className="warn-box small">
                  <Icon name="alert" size={16} /> Das Layout ({layout.widthMm} × {layout.heightMm} mm) ist größer als die Etiketten des Bogens ({sheet!.labelW} × {sheet!.labelH} mm) und wird
                  abgeschnitten.
                </p>
              )}
            </>
          )}

          {settings.mode !== 'printer' && (
            <details className="fine-tune">
              <summary>Feinjustierung</summary>
              <div className="form-grid two">
                <label className="field compact">
                  <span>Versatz rechts (mm)</span>
                  <input type="number" step={0.1} value={settings.offsetX} onChange={(e) => update({ offsetX: Number(e.target.value) || 0 })} />
                </label>
                <label className="field compact">
                  <span>Versatz unten (mm)</span>
                  <input type="number" step={0.1} value={settings.offsetY} onChange={(e) => update({ offsetY: Number(e.target.value) || 0 })} />
                </label>
              </div>
              <p className="muted small">Falls der Drucker leicht versetzt druckt. Negative Werte verschieben nach links bzw. oben. Im Druckdialog „Tatsächliche Größe“ (100 %) wählen.</p>
            </details>
          )}

          {desktop && printers.length > 0 && (
            <>
              <label className="field">
                <span>Drucker</span>
                <select value={settings.printer} onChange={(e) => update({ printer: e.target.value, silent: e.target.value ? settings.silent : false })}>
                  <option value="">Im Druckdialog wählen</option>
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.displayName}
                      {p.isDefault ? ' (Standard)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {settings.printer && (
                <label className="check small">
                  <input type="checkbox" checked={settings.silent} onChange={(e) => update({ silent: e.target.checked })} />
                  <span>Direkt drucken (ohne Druckdialog)</span>
                </label>
              )}
            </>
          )}
        </aside>

        <section className="print-preview">
          {settings.mode === 'printer' ? (
            <div className="label-grid">
              {items.slice(0, 120).map((it) => (
                <div key={it.key} className="label-tile">
                  <ScaledLabel scale={previewScale} layout={layout} data={it.data} logo={meta.settings.orgLogo} className="shadow" />
                  <small className="muted">{materialIdent(it.material)}</small>
                </div>
              ))}
              {items.length > 120 && <p className="muted small">… und {items.length - 120} weitere</p>}
            </div>
          ) : (
            <div className="sheet-list">
              {pages.slice(0, 10).map((slots, i) => (
                <div key={i} className="sheet-thumb" style={{ width: `${A4_W * previewScale}mm`, height: `${A4_H * previewScale}mm` }}>
                  <div className="label-scale" style={{ transform: `scale(${previewScale})` }}>
                    <SheetPage sheet={sheet!} slots={slots} layout={layout} logo={meta.settings.orgLogo} offsetX={settings.offsetX} offsetY={settings.offsetY} outline />
                  </div>
                </div>
              ))}
              {pages.length > 10 && <p className="muted small">… und {pages.length - 10} weitere Bögen</p>}
            </div>
          )}
        </section>
      </div>

      <PrintPortal>
        {settings.mode === 'printer'
          ? items.map((it) => (
              // minimal kürzer als die Seite, damit Rundung keine Leerseiten erzeugt
              <div key={it.key} className="print-page" style={{ width: `${layout.widthMm}mm`, height: `${layout.heightMm - 0.3}mm` }}>
                <LabelView layout={layout} data={it.data} logo={meta.settings.orgLogo} />
              </div>
            ))
          : pages.map((slots, i) => (
              <div key={i} className="print-page" style={{ width: `${A4_W}mm`, height: `${A4_H - 0.5}mm` }}>
                <SheetPage sheet={sheet!} slots={slots} layout={layout} logo={meta.settings.orgLogo} offsetX={settings.offsetX} offsetY={settings.offsetY} cutMarks={settings.mode === 'paper'} />
              </div>
            ))}
      </PrintPortal>
    </div>
  );
}

function SheetPage({
  sheet,
  slots,
  layout,
  logo,
  offsetX,
  offsetY,
  outline,
  cutMarks,
}: {
  sheet: Sheet;
  slots: (Item | null)[];
  layout: LabelLayout;
  logo: string | null;
  offsetX: number;
  offsetY: number;
  outline?: boolean;
  cutMarks?: boolean;
}) {
  const cells = Array.from({ length: sheet.cols * sheet.rows }, (_, i) => i);
  return (
    <div className="a4-sheet" style={{ width: `${A4_W}mm`, height: `${A4_H}mm` }}>
      {cells.map((i) => {
        const col = i % sheet.cols;
        const row = Math.floor(i / sheet.cols);
        const left = sheet.left + offsetX + col * (sheet.labelW + sheet.gapX);
        const top = sheet.top + offsetY + row * (sheet.labelH + sheet.gapY);
        const item = slots[i];
        if (!item && !outline) return null;
        return (
          <div
            key={i}
            className={`sheet-cell ${outline ? 'outline' : ''} ${cutMarks ? 'cut' : ''} ${item ? '' : 'empty'}`}
            style={{ left: `${left}mm`, top: `${top}mm`, width: `${sheet.labelW}mm`, height: `${sheet.labelH}mm` }}
          >
            {item && <LabelView layout={layout} data={item.data} logo={logo} />}
          </div>
        );
      })}
    </div>
  );
}
