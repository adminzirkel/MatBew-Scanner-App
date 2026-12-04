import { Link, useSearchParams } from 'react-router';
import { MOVEMENT_LABELS, type Movement, type MovementType } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { OverviewTabs } from '../components/OverviewTabs';
import { useToast } from '../components/Toast';
import { apiGet, errorText, useApi } from '../lib/api';
import { saveTextFile } from '../lib/files';
import { formatDateTime, formatQuantity, todayIso } from '../lib/format';

/** Lokales Kalenderdatum → Zeitpunkt (UTC) für die Abfrage. */
function dayStart(date: string, addDays = 0): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + addDays);
  return d.toISOString();
}

export function MovementsPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const from = params.get('von') ?? todayIso(-30);
  const to = params.get('bis') ?? todayIso();
  const type = (params.get('art') ?? '') as MovementType | '';
  const search = params.get('suche') ?? '';
  const query = new URLSearchParams({
    from: from ? dayStart(from) : '',
    to: to ? dayStart(to, 1) : '',
    types: type,
    search,
    limit: '2000',
  });
  const { data, error, loading } = useApi<Movement[]>(`/movements?${query.toString()}`);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  const exportCsv = async () => {
    try {
      const r = await apiGet<{ filename: string; content: string }>(`/export/movements?from=${encodeURIComponent(from ? dayStart(from) : '')}&to=${encodeURIComponent(to ? dayStart(to, 1) : '')}`);
      const saved = await saveTextFile(r.filename, r.content);
      if (saved) toast('Export gespeichert.');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <div className="page">
      <OverviewTabs />
      <PageHeader
        title="Bewegungen"
        subtitle="Lückenloses Protokoll aller Ausgaben, Rücknahmen und Bestandsänderungen."
        actions={
          <button type="button" className="btn" onClick={() => void exportCsv()}>
            <Icon name="download" /> CSV-Export
          </button>
        }
      />
      <div className="toolbar">
        <label className="inline-field">
          Von
          <input type="date" value={from} max={to} onChange={(e) => setParam('von', e.target.value)} />
        </label>
        <label className="inline-field">
          Bis
          <input type="date" value={to} min={from} onChange={(e) => setParam('bis', e.target.value)} />
        </label>
        <select value={type} onChange={(e) => setParam('art', e.target.value)} aria-label="Art">
          <option value="">Alle Arten</option>
          {Object.entries(MOVEMENT_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <div className="search-box">
          <Icon name="search" />
          <input type="search" placeholder="Material, Empfänger, Ausgabe, Bearbeiter …" value={search} onChange={(e) => setParam('suche', e.target.value)} aria-label="Bewegungen durchsuchen" />
        </div>
      </div>
      {error && <p className="error-box">{error}</p>}
      <section className="card flush">
        {!loading && (data ?? []).length === 0 ? (
          <Empty title="Keine Bewegungen" text="Im gewählten Zeitraum wurde nichts gebucht." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Zeitpunkt</th>
                <th>Art</th>
                <th>Material</th>
                <th className="num">Menge</th>
                <th>Empfänger / Ausgabe</th>
                <th>Bearbeiter</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{formatDateTime(m.at)}</td>
                  <td>
                    <span className={`mv mv-${m.type}`}>{MOVEMENT_LABELS[m.type]}</span>
                  </td>
                  <td>
                    {m.materialId ? (
                      <Link to={`/material/${m.materialId}`} className="cell-main">
                        {m.materialName}
                      </Link>
                    ) : (
                      <span className="cell-main">{m.materialName}</span>
                    )}
                    <div className="cell-sub">
                      {m.materialIdent}
                      {m.note ? ` · ${m.note}` : ''}
                    </div>
                  </td>
                  <td className="num">{m.quantity ? formatQuantity(m.quantity) : ''}</td>
                  <td>
                    {m.recipient}
                    {m.issueId && (
                      <div className="cell-sub">
                        <Link to={`/ausgaben/${m.issueId}`}>{m.issueNumber}</Link>
                      </div>
                    )}
                  </td>
                  <td className="muted">{m.userName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {(data ?? []).length >= 2000 && <p className="muted small pad">Es werden die neuesten 2000 Einträge angezeigt – Zeitraum eingrenzen oder exportieren.</p>}
      </section>
    </div>
  );
}
