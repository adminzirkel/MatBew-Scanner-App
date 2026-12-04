/**
 * Bestandsnachweis: Materialliste gruppiert nach Kategorie, Fahrzeug oder Lagerort (DIN A4 hoch)
 * mit Unterschriftsfeldern, zum Drucken oder als PDF. Umfang = die aktuell gefilterte Materialliste.
 */
import { useEffect, useMemo, useState } from 'react';
import { formatQuantity } from '../../shared/labelLayout';
import { materialIdent } from '../../shared/materialInfo';
import type { AppSettings, Material, Meta, OpenLine } from '../../shared/types';
import { availability } from '../domain/availability';
import { groupStock, STOCK_GROUPINGS, type StockGroup, type StockGrouping } from '../domain/stockGroups';
import { apiGet, errorText } from '../lib/api';
import { formatDate, formatDateTime, todayIso } from '../lib/format';
import { A4_PAGE, printPages, savePdf } from '../lib/print';
import { Icon } from './Icons';
import { Modal } from './Modal';
import { PrintPortal } from './PrintPortal';
import { useToast } from './Toast';

/** Verbleib für den Nachweis: Zustand, bei Ausgegebenem der Empfänger und die Liste. */
function whereabouts(m: Material, open: OpenLine[]): string {
  const state = availability(m).label;
  if (!open.length) return state;
  const who = open.map((l) => `${l.recipient || 'ohne Empfänger'} (${l.issueNumber})`);
  return `${state}: ${[...new Set(who)].join(', ')}`;
}

export function StockSheet({
  groups,
  grouping,
  scope,
  openLines,
  meta,
  settings,
  tickColumn,
}: {
  groups: StockGroup[];
  grouping: StockGrouping;
  scope: string;
  openLines: Map<number, OpenLine[]>;
  meta: Pick<Meta, 'categories' | 'vehicles' | 'locations'>;
  settings: AppSettings;
  tickColumn: boolean;
}) {
  const now = new Date().toISOString();
  const total = groups.reduce((n, g) => n + g.materials.length, 0);
  const label = STOCK_GROUPINGS.find((g) => g.value === grouping)!.label;
  const locations = new Map(meta.locations.map((l) => [l.id, l.name]));
  const vehicles = new Map(meta.vehicles.map((v) => [v.id, v.name]));
  // die jeweils andere Ortsangabe als Spalte
  const place = (m: Material) =>
    [grouping !== 'location' && m.locationId ? locations.get(m.locationId) : '', grouping !== 'vehicle' && m.vehicleId ? vehicles.get(m.vehicleId) : '']
      .filter(Boolean)
      .join(' · ');
  return (
    <div className="sheet">
      <header className="sheet-head">
        <div className="sheet-org">
          {settings.orgLogo && <img src={settings.orgLogo} alt="" className="sheet-logo" />}
          {settings.orgName && <span>{settings.orgName}</span>}
        </div>
        <div className="sheet-title">
          <h1>Bestandsnachweis</h1>
          <div className="sheet-no">{formatDate(now.slice(0, 10))}</div>
        </div>
      </header>
      <table className="sheet-info">
        <tbody>
          <tr>
            <th>Gegliedert nach</th>
            <td className="strong">{label}</td>
          </tr>
          <tr>
            <th>Umfang</th>
            <td>{scope}</td>
          </tr>
          <tr>
            <th>Stand</th>
            <td>
              {formatDateTime(now)} · {total} {total === 1 ? 'Position' : 'Positionen'} in {groups.length} {groups.length === 1 ? 'Gruppe' : 'Gruppen'}
            </td>
          </tr>
        </tbody>
      </table>

      {groups.map((g) => (
        <section key={g.name} className="sheet-section">
          <h2>
            {g.name} <span>({g.materials.length})</span>
          </h2>
          <table className="sheet-lines">
            <thead>
              <tr>
                <th className="pos">Nr.</th>
                <th className="sheet-nr">SN / VersNr</th>
                <th>Bezeichnung</th>
                <th className="num">Menge</th>
                <th>Zustand / Verbleib</th>
                {grouping !== 'location' || meta.vehicles.length > 0 ? <th>{grouping === 'location' ? 'Fahrzeug' : grouping === 'vehicle' ? 'Lagerort' : 'Lagerort / Fahrzeug'}</th> : null}
                {tickColumn && <th className="sheet-tick">Vorh.</th>}
              </tr>
            </thead>
            <tbody>
              {g.materials.map((m, n) => (
                <tr key={m.id}>
                  <td className="pos">{n + 1}</td>
                  <td className="sheet-nr mono">{materialIdent(m)}</td>
                  <td>
                    {m.name}
                    {(m.manufacturer || m.model) && <div className="sheet-sub">{[m.manufacturer, m.model].filter(Boolean).join(' ')}</div>}
                  </td>
                  <td className="num">
                    {formatQuantity(m.quantity)} {m.unit || 'EA'}
                  </td>
                  <td>{whereabouts(m, openLines.get(m.id) ?? [])}</td>
                  {grouping !== 'location' || meta.vehicles.length > 0 ? <td>{place(m)}</td> : null}
                  {tickColumn && (
                    <td className="sheet-tick">
                      <span className="sheet-box" />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      <div className="sheet-sign-block">
        <div className="sheet-signatures">
          <div>
            <div className="sig-space" />
            <div className="sig-line">Datum, Unterschrift</div>
            <div className="sig-role">Aufgestellt</div>
          </div>
          <div>
            <div className="sig-space" />
            <div className="sig-line">Datum, Unterschrift</div>
            <div className="sig-role">Geprüft / Bestand bestätigt</div>
          </div>
        </div>
      </div>
      <footer className="sheet-foot">
        <span>MatBew · Bestandsnachweis · gedruckt am {formatDateTime(now)}</span>
        <span>{total} Positionen</span>
      </footer>
    </div>
  );
}

/** Auswahl der Gliederung, dann drucken oder als PDF speichern. */
export function StockReportDialog({
  materials,
  scope,
  meta,
  defaultGrouping,
  onClose,
}: {
  materials: Material[];
  scope: string;
  meta: Meta;
  defaultGrouping: StockGrouping;
  onClose: () => void;
}) {
  const toast = useToast();
  const [grouping, setGrouping] = useState<StockGrouping>(defaultGrouping);
  const [tickColumn, setTickColumn] = useState(true);
  const [openLines, setOpenLines] = useState<Map<number, OpenLine[]> | null>(null);
  const [busy, setBusy] = useState(false);
  const groups = useMemo(() => groupStock(materials, grouping, meta), [materials, grouping, meta]);

  // Empfänger von ausgegebenem Material für die Spalte „Verbleib“
  useEffect(() => {
    let cancelled = false;
    apiGet<OpenLine[]>('/open-lines')
      .then((lines) => {
        const map = new Map<number, OpenLine[]>();
        for (const l of lines) if (l.materialId) map.set(l.materialId, [...(map.get(l.materialId) ?? []), l]);
        if (!cancelled) setOpenLines(map);
      })
      .catch((err) => !cancelled && toast(errorText(err), 'error'));
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line
  const run = async (mode: 'print' | 'pdf') => {
    setBusy(true);
    try {
      if (mode === 'print') {
        const r = await printPages(A4_PAGE);
        if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
      } else {
        const file = await savePdf({ ...A4_PAGE, defaultName: `Bestandsnachweis_${todayIso()}.pdf` });
        if (file) toast(`Gespeichert: ${file}`);
      }
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Bestandsnachweis"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Schließen
          </button>
          <button type="button" className="btn" disabled={busy || !openLines || !materials.length} onClick={() => void run('pdf')}>
            <Icon name="download" /> Als PDF
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !openLines || !materials.length} onClick={() => void run('print')}>
            <Icon name="printer" /> Drucken
          </button>
        </>
      }
    >
      <p className="small muted">
        {materials.length} {materials.length === 1 ? 'Position' : 'Positionen'} ({scope}). Der Umfang richtet sich nach den Filtern der Materialliste.
      </p>
      <div className="field">
        <span>Gliedern nach</span>
        <div className="segmented">
          {STOCK_GROUPINGS.map((g) => (
            <button key={g.value} type="button" className={grouping === g.value ? 'active' : ''} onClick={() => setGrouping(g.value)}>
              {g.label}
            </button>
          ))}
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={tickColumn} onChange={(e) => setTickColumn(e.target.checked)} />
        <span>Spalte „Vorhanden“ zum Abhaken</span>
      </label>
      <ul className="mini-list stock-groups">
        {groups.map((g) => (
          <li key={g.name}>
            <div>
              <strong>{g.name}</strong>
              <span>
                {g.materials.length} {g.materials.length === 1 ? 'Position' : 'Positionen'}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {openLines && (
        <PrintPortal>
          <StockSheet groups={groups} grouping={grouping} scope={scope} openLines={openLines} meta={meta} settings={meta.settings} tickColumn={tickColumn} />
        </PrintPortal>
      )}
    </Modal>
  );
}
