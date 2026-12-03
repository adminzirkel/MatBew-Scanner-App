import { materialIdent } from '../../shared/materialInfo';
import { Link } from 'react-router';
import { MATERIAL_STATUS_LABELS, MOVEMENT_LABELS, type DashboardData } from '../../shared/types';
import { Empty } from '../components/Badges';
import { Icon, type IconName } from '../components/Icons';
import { PageHeader } from '../components/Layout';
import { StatusCard } from '../components/StatusIssues';
import { useApi } from '../lib/api';
import { formatDate, formatDateTime, formatQuantity, relativeDays, todayIso } from '../lib/format';
import { useCan, useSession } from '../lib/session';

function Kpi({ label, value, icon, tone, to }: { label: string; value: number; icon: IconName; tone: string; to: string }) {
  return (
    <Link to={to} className={`kpi kpi-${tone}`}>
      <div className="kpi-icon">
        <Icon name={icon} size={20} />
      </div>
      <div>
        <div className="kpi-value">{value}</div>
        <div className="kpi-label">{label}</div>
      </div>
    </Link>
  );
}

export function DashboardPage() {
  const { data, error } = useApi<DashboardData>('/dashboard');
  const { meta, user } = useSession();
  const staff = useCan('staff');
  const today = todayIso();

  return (
    <div className="page">
      <PageHeader
        title={`Guten ${new Date().getHours() < 11 ? 'Morgen' : new Date().getHours() < 18 ? 'Tag' : 'Abend'}, ${user.displayName.split(' ')[0]}`}
        subtitle={meta.settings.orgName || 'Übersicht über Bestand und Ausgaben'}
        actions={
          staff && (
            <>
              <Link to="/material/neu" className="btn">
                <Icon name="plus" /> Material anlegen
              </Link>
              <Link to="/ruecknahme" className="btn">
                <Icon name="return" /> Rücknahme
              </Link>
              <Link to="/ausgabe" className="btn btn-primary">
                <Icon name="issue" /> Material ausgeben
              </Link>
            </>
          )
        }
      />
      {error && <p className="error-box">{error}</p>}
      <StatusCard />
      {data && (
        <>
          <div className="kpis">
            <Kpi label="Materialien" value={data.totals.materials} icon="box" tone="gray" to="/material" />
            <Kpi label="Verfügbar" value={data.totals.available} icon="check" tone="green" to="/material?status=available" />
            <Kpi label="Ausgegeben (MAL)" value={data.totals.issued} icon="issue" tone="blue" to="/material?status=issued" />
            <Kpi label="Leihe" value={data.totals.loaned} icon="loan" tone="indigo" to="/material?status=loan" />
            <Kpi label="Instandsetzung" value={data.totals.unavailable} icon="wrench" tone={data.totals.unavailable ? 'amber' : 'gray'} to="/material?status=repair" />
            <Kpi label="Überfällig" value={data.totals.overdue} icon="alert" tone={data.totals.overdue ? 'red' : 'gray'} to="/ausgaben?ansicht=ueberfaellig" />
          </div>

          <div className="dash-grid">
            <section className="card span-2">
              <div className="card-head">
                <h2>Aktuell ausgegeben und verliehen</h2>
                <Link to="/ausgaben?ansicht=offen" className="link">
                  Alle offenen <Icon name="chevronRight" size={14} />
                </Link>
              </div>
              {data.openLines.length === 0 ? (
                <Empty title="Nichts ausgegeben" text="Alles Material ist im Lager." />
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Material</th>
                      <th>Empfänger / Entleiher</th>
                      <th>Seit</th>
                      <th>Rückgabe bis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.openLines.slice(0, 12).map((l) => {
                      const overdue = l.dueAt !== null && l.dueAt < today;
                      return (
                        <tr key={l.id}>
                          <td>
                            <Link to={`/material/${l.materialId}`} className="cell-main">
                              {l.materialName}
                            </Link>
                            <div className="cell-sub">
                              {l.sheetNumber || l.materialNumber}
                              {l.quantity - l.returnedQty !== 1 || l.unit !== 'EA' ? ` · ${formatQuantity(l.quantity - l.returnedQty)} ${l.unit}` : ''}
                            </div>
                          </td>
                          <td>
                            <Link to={`/ausgaben/${l.issueId}`} className="cell-main">
                              {l.recipient || 'ohne Empfänger'}
                            </Link>
                            <div className="cell-sub">
                              {l.issueKind === 'loan' && <span className="badge badge-loan">Leihe</span>}
                              {l.issueNumber}
                            </div>
                          </td>
                          <td>{relativeDays(l.issuedAt)}</td>
                          <td>{l.dueAt ? <span className={overdue ? 'badge badge-danger' : ''}>{formatDate(l.dueAt)}</span> : <span className="muted">–</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <h2>Benötigt Aufmerksamkeit</h2>
              </div>
              {data.attention.length === 0 ? (
                <Empty title="Alles in Ordnung" text="Nichts in Instandsetzung, keine fälligen Prüfungen, kein Mindestbestand unterschritten." />
              ) : (
                <ul className="mini-list">
                  {data.attention.slice(0, 10).map((m) => {
                    const reason =
                      m.status !== 'active'
                        ? MATERIAL_STATUS_LABELS[m.status]
                        : m.inspectionDue && m.inspectionDue <= todayIso(30)
                          ? `Prüfung ${m.inspectionDue < today ? 'überfällig' : 'fällig'}: ${formatDate(m.inspectionDue)}`
                          : `Mindestbestand: ${formatQuantity(m.quantity)} ${m.unit}`;
                    return (
                      <li key={m.id}>
                        <Link to={`/material/${m.id}`}>
                          <strong>{m.name}</strong>
                          <span>
                            {materialIdent(m)} · {reason}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="card span-3">
              <div className="card-head">
                <h2>Letzte Bewegungen</h2>
                <Link to="/bewegungen" className="link">
                  Alle Bewegungen <Icon name="chevronRight" size={14} />
                </Link>
              </div>
              {data.recent.length === 0 ? (
                <Empty title="Noch keine Bewegungen" />
              ) : (
                <table className="table compact">
                  <tbody>
                    {data.recent.map((m) => (
                      <tr key={m.id}>
                        <td className="nowrap muted">{formatDateTime(m.at)}</td>
                        <td>
                          <span className={`mv mv-${m.type}`}>{MOVEMENT_LABELS[m.type]}</span>
                        </td>
                        <td>
                          {m.materialId ? <Link to={`/material/${m.materialId}`}>{m.materialName}</Link> : m.materialName}{' '}
                          <span className="muted">{m.materialNumber}</span>
                        </td>
                        <td>{m.recipient}</td>
                        <td className="muted">{m.userName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
