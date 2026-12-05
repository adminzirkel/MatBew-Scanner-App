import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { materialIdent } from '../../shared/materialInfo';
import type { Material } from '../../shared/types';
import { AvailabilityBadge, CategoryBadge, Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { Ident } from '../components/Ident';
import { PageHeader } from '../components/Layout';
import { StockReportDialog } from '../components/StockReport';
import type { StockGrouping } from '../domain/stockGroups';
import { useToast } from '../components/Toast';
import { apiGet, errorText, useApi } from '../lib/api';
import { saveTextFile } from '../lib/files';
import { formatDate } from '../lib/format';
import { useCan, useSession } from '../lib/session';

/** Ausgemustertes Material erscheint nur, wenn es ausdrücklich gewählt wird. */
const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'Alle Zustände' },
  { value: 'available', label: 'Verfügbar' },
  { value: 'out', label: 'Ausgegeben oder verliehen' },
  { value: 'issued', label: 'Ausgegeben (MAL)' },
  { value: 'loan', label: 'Leihe' },
  { value: 'reserved', label: 'Vorgemerkt' },
  { value: 'repair', label: 'Instandsetzung' },
  { value: 'retired', label: 'Ausgemustert' },
];

export function MaterialsPage() {
  const [params, setParams] = useSearchParams();
  const search = params.get('suche') ?? '';
  const status = params.get('status') ?? '';
  const category = params.get('kategorie') ?? '';
  const location = params.get('lagerort') ?? '';
  const vehicle = params.get('fahrzeug') ?? '';
  /** „offen“: nur Material, dessen Etikett noch nicht gedruckt ist. */
  const label = params.get('etikett') ?? '';
  const [input, setInput] = useState(search);
  const { meta } = useSession();
  const staff = useCan('staff');
  const navigate = useNavigate();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [report, setReport] = useState(false);

  const query = new URLSearchParams();
  if (search) query.set('search', search);
  if (status) query.set('status', status);
  if (category) query.set('category', category);
  if (location) query.set('location', location);
  if (vehicle) query.set('vehicle', vehicle);
  const { data, loading, error } = useApi<Material[]>(`/materials?${query.toString()}`);
  const materials = useMemo(() => (data ?? []).filter((m) => label !== 'offen' || !m.labelPrintedAt), [data, label]);
  const categories = useMemo(() => new Map(meta.categories.map((c) => [c.id, c])), [meta.categories]);
  const locations = useMemo(() => new Map(meta.locations.map((l) => [l.id, l.name])), [meta.locations]);
  const vehicles = useMemo(() => new Map(meta.vehicles.map((v) => [v.id, v.name])), [meta.vehicles]);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const allSelected = materials.length > 0 && materials.every((m) => selected.has(m.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // Umfang des Bestandsnachweises in Worten
  const scopeText =
    [
      STATUS_FILTERS.find((f) => f.value === status && f.value)?.label,
      category && meta.categories.find((c) => String(c.id) === category)?.name,
      location && `Lagerort ${meta.locations.find((l) => String(l.id) === location)?.name ?? ''}`,
      vehicle && `Fahrzeug ${meta.vehicles.find((v) => String(v.id) === vehicle)?.name ?? ''}`,
      label === 'offen' && 'Etikett nicht gedruckt',
      search && `Suche „${search}“`,
    ]
      .filter(Boolean)
      .join(' · ') || 'Gesamter Bestand (ohne Ausgemustertes)';

  const exportCsv = async () => {
    try {
      const r = await apiGet<{ filename: string; content: string }>('/export/materials');
      const saved = await saveTextFile(r.filename, r.content);
      if (saved) toast('Materialliste exportiert.');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Material"
        subtitle={loading ? 'Lädt …' : `${materials.length} Einträge`}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setReport(true)} disabled={!materials.length}>
              <Icon name="printer" /> Bestandsnachweis
            </button>
            <button type="button" className="btn" onClick={() => void exportCsv()}>
              <Icon name="download" /> CSV-Export
            </button>
            {staff && (
              <Link to="/material/import" className="btn">
                <Icon name="file" /> CSV-Import
              </Link>
            )}
            {staff && (
              <Link to="/material/neu" className="btn btn-primary">
                <Icon name="plus" /> Material anlegen
              </Link>
            )}
          </>
        }
      />
      <div className="toolbar">
        <form
          className="search-box"
          onSubmit={(e) => {
            e.preventDefault();
            setParam('suche', input.trim());
          }}
        >
          <Icon name="search" />
          <input
            type="search"
            value={input}
            placeholder="Seriennr., Versorgungsnr., Bezeichnung, Kommentar …"
            onChange={(e) => {
              setInput(e.target.value);
              if (!e.target.value) setParam('suche', '');
            }}
          />
        </form>
        <select value={status} onChange={(e) => setParam('status', e.target.value)} aria-label="Zustand">
          {STATUS_FILTERS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <select value={category} onChange={(e) => setParam('kategorie', e.target.value)} aria-label="Kategorie">
          <option value="">Alle Kategorien</option>
          {meta.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select value={location} onChange={(e) => setParam('lagerort', e.target.value)} aria-label="Lagerort">
          <option value="">Alle Lagerorte</option>
          {meta.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        {meta.vehicles.length > 0 && (
          <select value={vehicle} onChange={(e) => setParam('fahrzeug', e.target.value)} aria-label="Fahrzeug">
            <option value="">Alle Fahrzeuge</option>
            {meta.vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        )}
        <select value={label} onChange={(e) => setParam('etikett', e.target.value)} aria-label="Etikett">
          <option value="">Alle Etiketten</option>
          <option value="offen">Etikett nicht gedruckt</option>
        </select>
      </div>

      {label === 'offen' && materials.length > 0 && selected.size === 0 && (
        <div className="selection-bar">
          <strong>
            {materials.length} {materials.length === 1 ? 'Material' : 'Materialien'} ohne gedrucktes Etikett
          </strong>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(`/etiketten/drucken?ids=${materials.map((m) => m.id).join(',')}`)}>
            <Icon name="printer" /> Alle Etiketten drucken
          </button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="selection-bar">
          <strong>{selected.size} ausgewählt</strong>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(`/etiketten/drucken?ids=${[...selected].join(',')}`)}>
            <Icon name="printer" /> Etiketten drucken
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set())}>
            Auswahl aufheben
          </button>
        </div>
      )}

      {report && (
        <StockReportDialog
          materials={materials}
          meta={meta}
          scope={scopeText}
          defaultGrouping={(vehicle ? 'vehicle' : location ? 'location' : 'category') as StockGrouping}
          onClose={() => setReport(false)}
        />
      )}
      {error && <p className="error-box">{error}</p>}
      <div className="card flush">
        {!loading && materials.length === 0 ? (
          <Empty title="Kein Material gefunden" text={search || status || category || location || vehicle || label ? 'Filter anpassen oder zurücksetzen.' : 'Legen Sie das erste Material an.'}>
            {staff && !search && (
              <Link to="/material/neu" className="btn btn-primary">
                <Icon name="plus" /> Material anlegen
              </Link>
            )}
          </Empty>
        ) : (
          <table className="table hover">
            <thead>
              <tr>
                <th className="check-col">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    aria-label="Alle auswählen"
                    onChange={() => setSelected(allSelected ? new Set() : new Set(materials.map((m) => m.id)))}
                  />
                </th>
                <th>Kennung</th>
                <th>Bezeichnung</th>
                <th>Kategorie</th>
                <th>Lagerort / Fahrzeug</th>
                <th>Status</th>
                <th>Etikett</th>
              </tr>
            </thead>
            <tbody>
              {materials.map((m) => (
                <tr key={m.id} onClick={() => navigate(`/material/${m.id}`)} className={selected.has(m.id) ? 'selected' : ''}>
                  <td className="check-col" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={selected.has(m.id)} onChange={() => toggle(m.id)} aria-label={`${materialIdent(m)} auswählen`} />
                  </td>
                  <td className="mono nowrap">
                    <Ident m={m} />
                  </td>
                  <td>
                    <div className="cell-main">
                      {m.name}
                      {m.kind === 'single' && m.unit === 'SE' && (
                        <span className="badge badge-muted badge-inline" title="Satz (SE)">
                          Satz
                        </span>
                      )}
                    </div>
                    <div className="cell-sub">
                      {[m.manufacturer, m.model, m.serialNumber && m.supplyNumber && `VersNr ${m.supplyNumber}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    {m.notes && (
                      <div className="cell-comment" title={m.notes}>
                        <Icon name="info" size={13} /> {m.notes.split('\n').pop()}
                      </div>
                    )}
                  </td>
                  <td>{m.categoryId ? <CategoryBadge category={categories.get(m.categoryId)} /> : <span className="muted">–</span>}</td>
                  <td>
                    {m.locationId ? locations.get(m.locationId) : <span className="muted">–</span>}
                    {m.vehicleId && (
                      <div className="cell-sub">
                        <Icon name="truck" size={12} /> {vehicles.get(m.vehicleId)}
                      </div>
                    )}
                  </td>
                  <td>
                    <AvailabilityBadge material={m} />
                  </td>
                  <td className="muted small nowrap">{m.labelPrintedAt ? formatDate(m.labelPrintedAt.slice(0, 10)) : <span className="badge badge-warn">nicht gedruckt</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
