/**
 * Datenbank des Datenservers: SQLite (in Node/Electron eingebaut, node:sqlite).
 *
 * - WAL-Journal + synchronous=FULL: Änderungen sind nach dem Speichern sicher auf der Platte,
 *   auch bei Stromausfall.
 * - Schema-Änderungen nur über neue Einträge in MIGRATIONS (nie bestehende ändern).
 *   Vor einer Migration legt der Server automatisch eine Sicherung an (siehe core.ts).
 */
import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;

export const MIGRATIONS: string[] = [
  // 1 – Grundschema
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'staff', 'viewer')),
    password_hash TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    client TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    color TEXT NOT NULL DEFAULT '#2563eb'
  );
  CREATE TABLE locations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE field_defs (
    id INTEGER PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    type TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '[]',
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE materials (
    id INTEGER PRIMARY KEY,
    seq INTEGER NOT NULL UNIQUE,
    number TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('single', 'bulk')),
    quantity REAL NOT NULL DEFAULT 1,
    unit TEXT NOT NULL DEFAULT 'Stück',
    consumable INTEGER NOT NULL DEFAULT 0,
    min_quantity REAL,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
    manufacturer TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    serial_number TEXT NOT NULL DEFAULT '',
    inventory_number TEXT NOT NULL DEFAULT '',
    purchase_date TEXT,
    price REAL,
    inspection_due TEXT,
    description TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'defect', 'repair', 'retired')),
    custom TEXT NOT NULL DEFAULT '{}',
    label_printed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX materials_serial ON materials(serial_number);
  CREATE INDEX materials_inventory ON materials(inventory_number);
  CREATE INDEX materials_category ON materials(category_id);
  CREATE INDEX materials_location ON materials(location_id);

  CREATE TABLE material_photos (
    material_id INTEGER PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
    data TEXT NOT NULL
  );

  -- Verzeichnis ALLER jemals vergebenen QR-Codes. Einträge werden nie gelöscht,
  -- damit ein Code nie ein zweites Mal vergeben werden kann.
  CREATE TABLE codes (
    code TEXT PRIMARY KEY,
    material_id INTEGER,
    created_at TEXT NOT NULL,
    retired_at TEXT
  );
  CREATE INDEX codes_material ON codes(material_id);

  CREATE TABLE persons (
    id INTEGER PRIMARY KEY,
    rank TEXT NOT NULL DEFAULT '',
    first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT '',
    personnel_no TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    badge TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX persons_badge ON persons(badge);

  CREATE TABLE issues (
    id INTEGER PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    person_name TEXT NOT NULL,
    person_unit TEXT NOT NULL DEFAULT '',
    issued_at TEXT NOT NULL,
    issued_by TEXT NOT NULL,
    due_at TEXT,
    purpose TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    signed_at TEXT,
    closed_at TEXT
  );
  CREATE INDEX issues_person ON issues(person_id);
  CREATE INDEX issues_issued_at ON issues(issued_at);

  CREATE TABLE issue_lines (
    id INTEGER PRIMARY KEY,
    issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    material_id INTEGER NOT NULL REFERENCES materials(id),
    material_number TEXT NOT NULL,
    material_name TEXT NOT NULL,
    serial_number TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'Stück',
    quantity REAL NOT NULL,
    returned_qty REAL NOT NULL DEFAULT 0,
    consumed INTEGER NOT NULL DEFAULT 0,
    returned_at TEXT,
    return_note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX issue_lines_issue ON issue_lines(issue_id);
  CREATE INDEX issue_lines_material ON issue_lines(material_id);

  CREATE TABLE movements (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    type TEXT NOT NULL,
    material_id INTEGER,
    material_number TEXT NOT NULL DEFAULT '',
    material_name TEXT NOT NULL DEFAULT '',
    quantity REAL NOT NULL DEFAULT 0,
    person_id INTEGER,
    person_name TEXT NOT NULL DEFAULT '',
    issue_id INTEGER,
    issue_number TEXT NOT NULL DEFAULT '',
    user_name TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX movements_at ON movements(at);
  CREATE INDEX movements_material ON movements(material_id, at);

  CREATE TABLE label_layouts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    width_mm REAL NOT NULL,
    height_mm REAL NOT NULL,
    elements TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    user_name TEXT NOT NULL,
    action TEXT NOT NULL,
    entity TEXT NOT NULL DEFAULT '',
    entity_id TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    client TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX audit_at ON audit_log(at);
  `,
  // 2 – Inventur
  `
  CREATE TABLE stocktakes (
    id INTEGER PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
    location_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
    note TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    started_by TEXT NOT NULL DEFAULT '',
    closed_at TEXT,
    closed_by TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX stocktakes_status ON stocktakes(status, started_at);

  CREATE TABLE stocktake_items (
    id INTEGER PRIMARY KEY,
    stocktake_id INTEGER NOT NULL REFERENCES stocktakes(id) ON DELETE CASCADE,
    material_id INTEGER REFERENCES materials(id) ON DELETE SET NULL,
    material_number TEXT NOT NULL DEFAULT '',
    material_name TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'single',
    unit TEXT NOT NULL DEFAULT '',
    in_scope INTEGER NOT NULL DEFAULT 1,
    expected_qty REAL NOT NULL DEFAULT 0,
    issued_qty REAL NOT NULL DEFAULT 0,
    issued_to TEXT NOT NULL DEFAULT '',
    location_name TEXT NOT NULL DEFAULT '',
    material_status TEXT NOT NULL DEFAULT 'active',
    counted_qty REAL,
    scanned_at TEXT,
    scanned_by TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX stocktake_items_material ON stocktake_items(stocktake_id, material_id);

  ALTER TABLE materials ADD COLUMN last_seen_at TEXT;
  `,
  // 3: Ausgabeliste nach Vordruck – Empfänger je Zeile, Angaben der Liste änderbar,
  //    Versorgungsnummer statt Inventarnummer
  `
  ALTER TABLE materials RENAME COLUMN inventory_number TO supply_number;
  DROP INDEX IF EXISTS materials_inventory;
  CREATE INDEX materials_supply ON materials(supply_number);

  ALTER TABLE issues ADD COLUMN unit_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE issue_lines ADD COLUMN recipient TEXT NOT NULL DEFAULT '';
  ALTER TABLE issue_lines ADD COLUMN sheet_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE issue_lines ADD COLUMN sheet_number TEXT NOT NULL DEFAULT '';
  ALTER TABLE issue_lines ADD COLUMN sheet_date TEXT NOT NULL DEFAULT '';
  UPDATE issue_lines SET
    recipient = COALESCE((SELECT person_name FROM issues WHERE issues.id = issue_lines.issue_id), ''),
    sheet_name = material_name,
    sheet_number = CASE WHEN serial_number != '' THEN serial_number
      ELSE COALESCE((SELECT supply_number FROM materials WHERE materials.id = issue_lines.material_id), '') END,
    sheet_date = COALESCE((SELECT date(issued_at, 'localtime') FROM issues WHERE issues.id = issue_lines.issue_id), '');
  CREATE INDEX issue_lines_recipient ON issue_lines(recipient);
  `,
  // 4: Leihe als eigene Art der Ausgabe (mit Leihschein statt Materialausgabeliste);
  //    „Defekt“ und „In Reparatur“ werden zu „Instandsetzung“
  `
  ALTER TABLE issues ADD COLUMN kind TEXT NOT NULL DEFAULT 'issue' CHECK (kind IN ('issue', 'loan'));
  CREATE INDEX issues_kind ON issues(kind, closed_at);
  UPDATE materials SET status = 'repair' WHERE status = 'defect';
  UPDATE stocktake_items SET material_status = 'repair' WHERE material_status = 'defect';
  `,
  // 5: Personenverzeichnis entfernen (seit Version 0.3 ungenutzt; Personen werden nicht hinterlegt).
  //    Empfänger und Entleiher bleiben als Text in Ausgaben, Zeilen und Bewegungen erhalten.
  `
  DROP INDEX IF EXISTS issues_person;
  ALTER TABLE issues DROP COLUMN person_id;
  UPDATE movements SET person_id = NULL;
  DROP INDEX IF EXISTS persons_badge;
  DROP TABLE persons;
  `,
];

/**
 * Nach diesen Migrationen wird die Datei neu geschrieben (VACUUM), damit gelöschte Daten nicht in
 * freien Seiten der Datenbankdatei zurückbleiben.
 */
const VACUUM_AFTER = [5];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function schemaVersion(db: DB): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  return row.user_version;
}

export function openDatabase(file: string): DB {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);
  return db;
}

/** Fehlende Migrationen ausführen. Liefert die Version vorher. */
export function migrate(db: DB): number {
  const before = schemaVersion(db);
  if (before > SCHEMA_VERSION) {
    throw new Error(
      `Die Datenbank stammt von einer neueren Programmversion (Schema ${before}). Bitte MatBew aktualisieren.`,
    );
  }
  for (let v = before; v < SCHEMA_VERSION; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  if (before > 0 && VACUUM_AFTER.some((v) => before < v && v <= SCHEMA_VERSION)) {
    db.exec('VACUUM');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }
  return before;
}

/** Mehrere Schritte gemeinsam speichern – oder bei einem Fehler gar nicht. */
export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
