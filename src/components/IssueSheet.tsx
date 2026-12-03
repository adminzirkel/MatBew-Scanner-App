/**
 * Materialausgabeliste (DIN A4 hoch) zum Ausdrucken und Unterschreiben.
 * Texte kommen aus den Einstellungen (Einstellungen → Ausgabeliste) und dürfen Platzhalter enthalten.
 * Wird für die Bildschirmvorschau und den Druck verwendet.
 */
import type { AppSettings, Issue, Person } from '../../shared/types';
import { formatDate, formatQuantity } from '../../shared/labelLayout';
import { formatDateTime } from '../lib/format';

export const SHEET_PLACEHOLDERS: { key: string; label: string }[] = [
  { key: 'empfaenger', label: 'Name des Empfängers' },
  { key: 'einheit', label: 'Einheit / Abteilung' },
  { key: 'nummer', label: 'Nummer der Ausgabe' },
  { key: 'datum', label: 'Ausgabedatum' },
  { key: 'rueckgabe', label: 'Rückgabe bis' },
  { key: 'organisation', label: 'Organisation' },
];

export function sheetText(text: string, issue: Issue, settings: AppSettings): string {
  const values: Record<string, string> = {
    empfaenger: issue.personName,
    einheit: issue.personUnit,
    nummer: issue.number,
    datum: formatDate(issue.issuedAt.slice(0, 10)),
    rueckgabe: issue.dueAt ? formatDate(issue.dueAt) : 'ohne Frist',
    organisation: settings.orgName,
  };
  return text.replace(/\{([a-z0-9_]+)\}/gi, (all, key: string) => values[key.toLowerCase()] ?? all);
}

export function IssueSheet({ issue, person, settings }: { issue: Issue; person?: Person | null; settings: AppSettings }) {
  const s = settings.issueSheet;
  const t = (text: string) => sheetText(text, issue, settings);
  const issued = new Date(issue.issuedAt);
  const lineCount = issue.lines.length;
  return (
    <div className="sheet">
      <header className="sheet-head">
        <div className="sheet-org">
          {s.showLogo && settings.orgLogo && <img src={settings.orgLogo} alt="" className="sheet-logo" />}
          {settings.orgName && <span>{settings.orgName}</span>}
        </div>
        <div className="sheet-title">
          <h1>{t(s.title) || 'Materialausgabe'}</h1>
          <div className="sheet-no">Nr. {issue.number}</div>
        </div>
      </header>

      <table className="sheet-info">
        <tbody>
          <tr>
            <th>Empfänger</th>
            <td className="strong">{issue.personName}</td>
            <th>Ausgabe am</th>
            <td>
              {issued.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })},{' '}
              {issued.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr
            </td>
          </tr>
          <tr>
            <th>Einheit / Abteilung</th>
            <td>{issue.personUnit || '—'}</td>
            <th>Ausgegeben durch</th>
            <td>{issue.issuedBy}</td>
          </tr>
          <tr>
            <th>Personalnummer</th>
            <td>{person?.personnelNo || '—'}</td>
            <th>Rückgabe bis</th>
            <td className="strong">{issue.dueAt ? formatDate(issue.dueAt) : 'ohne Frist'}</td>
          </tr>
          {(issue.purpose || person?.phone) && (
            <tr>
              <th>Zweck / Einsatz</th>
              <td>{issue.purpose || '—'}</td>
              <th>Telefon</th>
              <td>{person?.phone || '—'}</td>
            </tr>
          )}
        </tbody>
      </table>

      {s.intro && <p className="sheet-intro">{t(s.intro)}</p>}

      <table className="sheet-lines">
        <thead>
          <tr>
            <th className="pos">Pos.</th>
            <th>Material-Nr.</th>
            <th>Bezeichnung</th>
            {s.showSerial && <th>Seriennummer</th>}
            <th className="num">Menge</th>
            <th className="ret">Rückgabe (Datum / Zeichen)</th>
          </tr>
        </thead>
        <tbody>
          {issue.lines.map((l, i) => (
            <tr key={l.id}>
              <td className="pos">{i + 1}</td>
              <td className="mono">{l.materialNumber}</td>
              <td>{l.materialName}</td>
              {s.showSerial && <td className="mono">{l.serialNumber}</td>}
              <td className="num">
                {formatQuantity(l.quantity)} {l.unit}
              </td>
              <td className="ret">{l.consumed ? 'Verbrauch – keine Rückgabe' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="sheet-count">
        {lineCount} Position{lineCount === 1 ? '' : 'en'}
      </div>

      {issue.note && (
        <p className="sheet-note">
          <strong>Bemerkung:</strong> {issue.note}
        </p>
      )}

      <div className="sheet-sign-block">
        {s.terms && <p className="sheet-terms">{t(s.terms)}</p>}
        <div className="sheet-signatures">
          <div className="sig">
            <div className="sig-space" />
            <div className="sig-line">Ort, Datum, Unterschrift</div>
            <div className="sig-role">
              {t(s.signatureIssuer)}: <strong>{issue.issuedBy}</strong>
            </div>
          </div>
          <div className="sig">
            <div className="sig-space" />
            <div className="sig-line">Ort, Datum, Unterschrift</div>
            <div className="sig-role">
              {t(s.signatureRecipient)}: <strong>{issue.personName}</strong>
            </div>
          </div>
        </div>
        <div className="sheet-return">
          <strong>Rückgabe vollständig erhalten:</strong>
          <span className="fill">Datum</span>
          <span className="fill wide">Unterschrift</span>
        </div>
      </div>

      <footer className="sheet-foot">
        <span>{s.footer ? t(s.footer) : settings.orgName}</span>
        <span>
          Ausgabe {issue.number} · gedruckt {formatDateTime(new Date().toISOString())}
        </span>
      </footer>
    </div>
  );
}
