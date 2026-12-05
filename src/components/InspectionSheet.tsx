/**
 * Ausdrucke zu Prüfungen (DIN A4 hoch): Prüfprotokoll der durchgeführten Prüfungen und Prüfliste
 * der fälligen Prüfungen zum Abhaken.
 */
import type { AppSettings, DueInspection, InspectionRecord } from '../../shared/types';
import { INSPECTION_RESULT_LABELS } from '../../shared/types';
import { formatDate, formatDateTime } from '../lib/format';

function SheetHead({ title, settings, no }: { title: string; settings: AppSettings; no: string }) {
  return (
    <header className="sheet-head">
      <div className="sheet-org">
        {settings.orgLogo && <img src={settings.orgLogo} alt="" className="sheet-logo" />}
        {settings.orgName && <span>{settings.orgName}</span>}
      </div>
      <div className="sheet-title">
        <h1>{title}</h1>
        <div className="sheet-no">{no}</div>
      </div>
    </header>
  );
}

function Signatures({ left, right }: { left: string; right: string }) {
  return (
    <div className="sheet-sign-block">
      <div className="sheet-signatures">
        <div>
          <div className="sig-space" />
          <div className="sig-line">Datum, Unterschrift</div>
          <div className="sig-role">{left}</div>
        </div>
        <div>
          <div className="sig-space" />
          <div className="sig-line">Datum, Unterschrift</div>
          <div className="sig-role">{right}</div>
        </div>
      </div>
    </div>
  );
}

/** Prüfprotokoll: durchgeführte Prüfungen mit Ergebnis. */
export function InspectionProtocolSheet({
  records,
  scope,
  period,
  settings,
}: {
  records: InspectionRecord[];
  /** Filter in Worten, z. B. „Sichtprüfung · Fahrzeug Y-100“. */
  scope: string;
  period: string;
  settings: AppSettings;
}) {
  const now = new Date().toISOString();
  const types = [...new Set(records.map((r) => r.typeName))];
  const inspectors = [...new Set(records.map((r) => r.userName).filter(Boolean))];
  const failed = records.filter((r) => r.result === 'failed').length;
  const rows = [...records].sort((a, b) => a.doneOn.localeCompare(b.doneOn) || a.id - b.id);
  return (
    <div className="sheet">
      <SheetHead title="Prüfprotokoll" settings={settings} no={period} />
      <table className="sheet-info">
        <tbody>
          <tr>
            <th>Prüfart</th>
            <td className="strong">{types.join(', ') || '–'}</td>
          </tr>
          {scope !== types.join(', ') && (
            <tr>
              <th>Umfang</th>
              <td>{scope}</td>
            </tr>
          )}
          <tr>
            <th>Prüfer</th>
            <td>{inspectors.join(', ') || '–'}</td>
          </tr>
          <tr>
            <th>Ergebnis</th>
            <td>
              {records.length} geprüft · {records.length - failed} bestanden
              {failed > 0 && ` · ${failed} nicht bestanden`}
            </td>
          </tr>
        </tbody>
      </table>
      <table className="sheet-lines">
        <thead>
          <tr>
            <th className="pos">Nr.</th>
            <th className="sheet-nr">Kennung</th>
            <th>Bezeichnung</th>
            {types.length > 1 && <th>Prüfart</th>}
            <th>Geprüft</th>
            <th>Ergebnis</th>
            <th>Nächste</th>
            <th>Bemerkung</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            <tr key={r.id}>
              <td className="pos">{n + 1}</td>
              <td className="sheet-nr mono">{r.materialIdent}</td>
              <td>{r.materialName}</td>
              {types.length > 1 && <td>{r.typeName}</td>}
              <td className="nowrap">
                {formatDate(r.doneOn)}
                {inspectors.length > 1 && <div className="sheet-sub">{r.userName}</div>}
              </td>
              <td className={r.result === 'failed' ? 'strong' : ''}>{INSPECTION_RESULT_LABELS[r.result]}</td>
              <td className="nowrap">{r.nextDue ? formatDate(r.nextDue) : ''}</td>
              <td>{r.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Signatures left="Prüfer" right="Verantwortlich" />
      <footer className="sheet-foot">
        <span>MatBew · Prüfprotokoll · gedruckt am {formatDateTime(now)}</span>
        <span>{records.length} Prüfungen</span>
      </footer>
    </div>
  );
}

/** Prüfliste: fällige Prüfungen zum Mitnehmen und Abhaken. */
export function InspectionChecklistSheet({
  due,
  scope,
  until,
  place,
  settings,
}: {
  due: DueInspection[];
  scope: string;
  until: string;
  place: (d: DueInspection) => string;
  settings: AppSettings;
}) {
  const now = new Date().toISOString();
  const types = [...new Set(due.map((d) => d.typeName))];
  return (
    <div className="sheet">
      <SheetHead title="Prüfliste" settings={settings} no={formatDate(now.slice(0, 10))} />
      <table className="sheet-info">
        <tbody>
          <tr>
            <th>Prüfart</th>
            <td className="strong">{types.join(', ') || '–'}</td>
          </tr>
          <tr>
            <th>Umfang</th>
            <td>
              {scope} · fällig bis {until}
            </td>
          </tr>
          <tr>
            <th>Stand</th>
            <td>
              {formatDateTime(now)} · {due.length} {due.length === 1 ? 'Prüfung' : 'Prüfungen'}
            </td>
          </tr>
        </tbody>
      </table>
      <table className="sheet-lines">
        <thead>
          <tr>
            <th className="pos">Nr.</th>
            <th className="sheet-nr">Kennung</th>
            <th>Bezeichnung</th>
            {types.length > 1 && <th>Prüfart</th>}
            <th>Fällig</th>
            <th>Lagerort / Fahrzeug</th>
            <th className="sheet-tick">i. O.</th>
            <th className="sheet-tick">Mangel</th>
            <th className="sheet-blank">Bemerkung</th>
          </tr>
        </thead>
        <tbody>
          {due.map((d, n) => (
            <tr key={`${d.materialId}-${d.typeId}`}>
              <td className="pos">{n + 1}</td>
              <td className="sheet-nr mono">{d.materialIdent}</td>
              <td>{d.materialName}</td>
              {types.length > 1 && <td>{d.typeName}</td>}
              <td className="nowrap">{d.nextDue ? formatDate(d.nextDue) : 'noch nie'}</td>
              <td>{place(d)}</td>
              <td className="sheet-tick">
                <span className="sheet-box" />
              </td>
              <td className="sheet-tick">
                <span className="sheet-box" />
              </td>
              <td className="sheet-blank" />
            </tr>
          ))}
        </tbody>
      </table>
      <Signatures left="Prüfer" right="Verantwortlich" />
      <footer className="sheet-foot">
        <span>MatBew · Prüfliste · gedruckt am {formatDateTime(now)}</span>
        <span>{due.length} Prüfungen</span>
      </footer>
    </div>
  );
}
