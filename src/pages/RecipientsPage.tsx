/**
 * Offenes Material je Empfänger: über alle Ausgabelisten und Leihen hinweg, zum Ausdrucken und
 * Abhaken. Empfänger sind nur die frei eingetragenen Namen der Zeilen (keine Personenverwaltung).
 */
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { OpenLine, OpenRecipient } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { PrintPortal } from '../components/PrintPortal';
import { openLineAccessories, openQty, RecipientSheet } from '../components/RecipientSheet';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/api';
import { formatDate, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { A4_PAGE, printPages, savePdf } from '../lib/print';
import { useCan, useSession } from '../lib/session';

export function RecipientsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const staff = useCan('staff');
  const { meta } = useSession();
  const selected = params.get('name') ?? '';
  const [filter, setFilter] = useState('');
  const { data: recipients, error } = useApi<OpenRecipient[]>('/recipients/open');
  const { data: lines } = useApi<OpenLine[]>(selected ? `/open-lines?recipient=${encodeURIComponent(selected)}` : null);
  const needle = filter.trim().toLowerCase();
  const shown = (recipients ?? []).filter((r) => !needle || r.recipient.toLowerCase().includes(needle));
  const today = todayIso();

  const select = (name: string) => {
    const next = new URLSearchParams(params);
    if (name) next.set('name', name);
    else next.delete('name');
    setParams(next, { replace: true });
  };
  const print = async () => {
    const r = await printPages(A4_PAGE);
    if (!r.ok && r.error) toast(`Drucken fehlgeschlagen: ${r.error}`, 'error');
  };
  const pdf = async () => {
    const file = await savePdf({ ...A4_PAGE, defaultName: `Offenes-Material_${selected.replace(/[^\p{L}\p{N}]+/gu, '-')}_${today}.pdf` });
    if (file) toast(`Gespeichert: ${file}`);
  };

  return (
    <div className="page">
      <PageHeader
        back={
          <Link to="/ausgaben" className="back-link">
            <Icon name="chevronLeft" size={16} /> Ausgabelisten
          </Link>
        }
        title="Offen je Empfänger"
        subtitle="Alles, was ein Empfänger noch hat – über alle Ausgabelisten und Leihen. Zum Ausdrucken und Abhaken bei der Rückgabe."
      />
      {error && <p className="error-box">{error}</p>}
      <div className="recipients-layout">
        <section className="card flush recipients-list">
          <div className="search-box">
            <Icon name="search" />
            <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Empfänger suchen" aria-label="Empfänger suchen" />
          </div>
          {recipients && shown.length === 0 ? (
            <p className="muted small pad">{recipients.length ? 'Kein Empfänger gefunden.' : 'Zurzeit ist kein Material ausgegeben.'}</p>
          ) : (
            <ul className="pick-list">
              {shown.map((r) => (
                <li key={r.recipient}>
                  <button
                    type="button"
                    className={r.recipient.toLowerCase() === selected.toLowerCase() ? 'active' : ''}
                    onClick={() => select(r.recipient)}
                    aria-current={r.recipient.toLowerCase() === selected.toLowerCase() ? 'true' : undefined}
                  >
                    <span className="pick-name">{r.recipient}</span>
                    <span className="pick-meta">
                      {r.overdue > 0 && <span className="badge badge-danger">{r.overdue} Frist abgelaufen</span>}
                      <span className="badge badge-muted">{r.lines}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          {!selected ? (
            <Empty title="Empfänger wählen" text="Links einen Empfänger anklicken, um sein offenes Material zu sehen und auszudrucken." />
          ) : !lines ? (
            <p className="muted">Lädt …</p>
          ) : lines.length === 0 ? (
            <Empty title="Nichts offen" text={`${selected} hat kein Material mehr.`} />
          ) : (
            <>
              <div className="step-head">
                <h2>
                  {selected} <span className="muted small">· {lines.length} {lines.length === 1 ? 'Position' : 'Positionen'}</span>
                </h2>
                <div className="row">
                  {staff && (
                    <button type="button" className="btn" onClick={() => navigate(`/ruecknahme?suche=${encodeURIComponent(selected)}`)}>
                      <Icon name="return" /> Zur Rücknahme
                    </button>
                  )}
                  <button type="button" className="btn" onClick={() => void pdf()}>
                    <Icon name="download" /> Als PDF
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => void print()}>
                    <Icon name="printer" /> Zum Abhaken drucken
                  </button>
                </div>
              </div>
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Liste</th>
                    <th>Material</th>
                    <th>SN / VersNr</th>
                    <th className="num">Menge</th>
                    <th>Zubehör</th>
                    <th>Frist</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id}>
                      <td className="nowrap">
                        <Link to={`/ausgaben/${l.issueId}`} className="mono">
                          {l.issueNumber}
                        </Link>
                        <div className="cell-sub">
                          {l.issueKind === 'loan' ? 'Leihe' : 'MAL'} · {formatDate(l.issuedAt.slice(0, 10))}
                        </div>
                      </td>
                      <td>{l.sheetName || l.materialName}</td>
                      <td className="mono nowrap">{l.sheetNumber || l.serialNumber || l.materialNumber}</td>
                      <td className="num nowrap">
                        {formatQuantity(openQty(l))} {l.unit || 'EA'}
                      </td>
                      <td>{openLineAccessories(l) || <span className="muted">–</span>}</td>
                      <td className={`nowrap ${l.dueAt && l.dueAt < today ? 'text-danger' : ''}`}>
                        {l.dueAt ? formatDate(l.dueAt) : '—'}
                        {l.dueAt && <div className="cell-sub">{relativeDays(l.dueAt)}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>
      {selected && lines && lines.length > 0 && (
        <PrintPortal>
          <RecipientSheet recipient={lines[0]!.recipient.trim() || selected} lines={lines} settings={meta.settings} />
        </PrintPortal>
      )}
    </div>
  );
}
