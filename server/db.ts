import { DatabaseSync } from 'node:sqlite';
import { ADVERSITY_GROUPS } from './domain/agronomy.js';
import { VEHICLE_CATEGORIES, EXPENSE_CATEGORIES, GENERAL_EXPENSE_CATEGORIES, DEADLINE_TYPES, DDT_CAUSALI, DOC_TYPES, COUNTRY_RULES, UE_PAYMENT_DOC } from './domain/defaults.js';
import fs from 'node:fs';
import path from 'node:path';
import { quarterMonths, spreadOverMonths, round2 } from './domain/costs.js';

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, is_admin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS profile_permissions (
  profile_id INTEGER NOT NULL REFERENCES profiles(id), perm TEXT NOT NULL,
  PRIMARY KEY (profile_id, perm)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL, profile_id INTEGER NOT NULL REFERENCES profiles(id),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sites (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY, site_code TEXT NOT NULL REFERENCES sites(code),
  parent_id INTEGER REFERENCES locations(id), level TEXT NOT NULL CHECK (level IN ('area','settore')),
  code TEXT NOT NULL, type TEXT CHECK (type IN ('serra','terrazza')), name TEXT,
  sqm REAL, archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS varieties (
  code TEXT PRIMARY KEY, botanical_name TEXT NOT NULL, name_it TEXT NOT NULL,
  names_json TEXT NOT NULL DEFAULT '{}', family TEXT NOT NULL, usual_origin TEXT,
  min_temp REAL, exposure TEXT, environment TEXT, notes TEXT,
  photos_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS articles (
  code TEXT PRIMARY KEY, variety_code TEXT NOT NULL REFERENCES varieties(code),
  container TEXT NOT NULL CHECK (container IN ('V','C')), diameter REAL NOT NULL,
  form_suffix TEXT, pot_shape TEXT, volume_l REAL,
  description TEXT NOT NULL, descriptions_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'attivo',
  height_min REAL, height_max REAL, plant_form TEXT, plants_per_pot INTEGER,
  prev_article TEXT, next_article TEXT,
  pcs_tray INTEGER, pcs_no_tray INTEGER, pcs_cc INTEGER,
  weight_g REAL, ean TEXT, photo_top TEXT, photo_front TEXT,
  photos_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lot_counters (yymm TEXT PRIMARY KEY, last INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS operations (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, date TEXT NOT NULL, recorded_at TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id), operator TEXT, document TEXT, customer TEXT,
  notes TEXT, reversal_of INTEGER REFERENCES operations(id), reversed_by INTEGER REFERENCES operations(id),
  linked_op INTEGER REFERENCES operations(id), sale_doc_id INTEGER
);

CREATE TABLE IF NOT EXISTS lots (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, root_code TEXT NOT NULL,
  article_code TEXT NOT NULL REFERENCES articles(code), site_code TEXT NOT NULL REFERENCES sites(code),
  origin TEXT NOT NULL CHECK (origin IN ('acquisto','talea','rinvaso','unione','trasferimento')),
  birth_date TEXT NOT NULL, pot_material_id INTEGER REFERENCES materials(id),
  supplier TEXT, purchase_doc TEXT, initial_qty INTEGER NOT NULL,
  derived_from INTEGER REFERENCES lots(id),
  blocked INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0, cancelled INTEGER NOT NULL DEFAULT 0,
  op_id INTEGER REFERENCES operations(id), created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lots_article ON lots(article_code);

CREATE TABLE IF NOT EXISTS genealogy (
  id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES lots(id),
  child_id INTEGER NOT NULL REFERENCES lots(id), qty INTEGER NOT NULL, op_id INTEGER REFERENCES operations(id)
);

CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES operations(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id), location_id INTEGER NOT NULL REFERENCES locations(id),
  qty INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('carico','scarico','trasformazione','spostamento')),
  causale TEXT NOT NULL, reason TEXT, date TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  reversal_of INTEGER REFERENCES movements(id)
);
CREATE INDEX IF NOT EXISTS mov_lot ON movements(lot_id);
CREATE INDEX IF NOT EXISTS mov_loc ON movements(location_id);
CREATE INDEX IF NOT EXISTS mov_op ON movements(op_id);

CREATE TABLE IF NOT EXISTS lot_costs (
  id INTEGER PRIMARY KEY, lot_id INTEGER NOT NULL REFERENCES lots(id), op_id INTEGER REFERENCES operations(id),
  date TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL, note TEXT
);
CREATE INDEX IF NOT EXISTS cost_lot ON lot_costs(lot_id);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY, lot_id INTEGER NOT NULL REFERENCES lots(id), customer TEXT NOT NULL,
  qty INTEGER NOT NULL, delivery_date TEXT, status TEXT NOT NULL DEFAULT 'attiva'
    CHECK (status IN ('attiva','evasa','annullata')),
  moved_from INTEGER REFERENCES reservations(id),
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id), closed_op_id INTEGER
);
CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY, lot_id INTEGER NOT NULL REFERENCES lots(id), qty INTEGER NOT NULL,
  period_from TEXT NOT NULL, period_to TEXT, customer_market TEXT, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS lot_notes (
  id INTEGER PRIMARY KEY, lot_id INTEGER NOT NULL REFERENCES lots(id), text TEXT NOT NULL,
  photo TEXT, created_at TEXT NOT NULL, user_id INTEGER REFERENCES users(id), inherited_from INTEGER REFERENCES lots(id)
);
CREATE TABLE IF NOT EXISTS lot_blocks (
  id INTEGER PRIMARY KEY, lot_id INTEGER NOT NULL REFERENCES lots(id),
  blocked_at TEXT NOT NULL, reason TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  unblocked_at TEXT, unblock_reason TEXT, unblock_user_id INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS change_log (
  id INTEGER PRIMARY KEY, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field TEXT NOT NULL,
  before TEXT, after TEXT, at TEXT NOT NULL, user_id INTEGER REFERENCES users(id), note TEXT
);

CREATE TABLE IF NOT EXISTS material_warehouses (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('pezzo','registro')),
  sort INTEGER NOT NULL DEFAULT 100, is_pot INTEGER NOT NULL DEFAULT 0, system INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY, warehouse_code TEXT NOT NULL REFERENCES material_warehouses(code),
  description TEXT NOT NULL, diameter REAL, color TEXT, unit TEXT NOT NULL DEFAULT 'pz',
  notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS material_purchases (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, supplier TEXT, material_id INTEGER NOT NULL REFERENCES materials(id),
  qty REAL NOT NULL, unit TEXT NOT NULL, pallets INTEGER, pcs_per_pallet INTEGER,
  unit_price REAL, total REAL NOT NULL, document TEXT, site_code TEXT REFERENCES sites(code),
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS material_movements (
  id INTEGER PRIMARY KEY, material_id INTEGER NOT NULL REFERENCES materials(id),
  site_code TEXT NOT NULL REFERENCES sites(code), qty REAL NOT NULL, causale TEXT NOT NULL,
  lot_id INTEGER REFERENCES lots(id), purchase_id INTEGER REFERENCES material_purchases(id),
  op_id INTEGER REFERENCES operations(id), date TEXT NOT NULL, user_id INTEGER REFERENCES users(id), notes TEXT
);

CREATE TABLE IF NOT EXISTS indirect_costs (
  id INTEGER PRIMARY KEY, site_code TEXT NOT NULL REFERENCES sites(code), quarter TEXT NOT NULL,
  voce TEXT NOT NULL, amount REAL NOT NULL, notes TEXT,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS indirect_allocations (
  id INTEGER PRIMARY KEY, site_code TEXT NOT NULL, quarter TEXT NOT NULL,
  lot_id INTEGER NOT NULL REFERENCES lots(id), piece_days REAL NOT NULL, amount REAL NOT NULL,
  method TEXT NOT NULL, run_at TEXT NOT NULL, user_id INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS sales_docs (
  id INTEGER PRIMARY KEY, doc_type TEXT NOT NULL, number TEXT NOT NULL, date TEXT NOT NULL,
  customer TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'emesso' CHECK (status IN ('emesso','annullato')),
  op_id INTEGER REFERENCES operations(id), cancel_op_id INTEGER REFERENCES operations(id),
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sales_lines (
  id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES sales_docs(id),
  article_code TEXT NOT NULL REFERENCES articles(code), qty INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sales_allocations (
  id INTEGER PRIMARY KEY, line_id INTEGER NOT NULL REFERENCES sales_lines(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id), location_id INTEGER NOT NULL REFERENCES locations(id), qty INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_counts (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, lot_id INTEGER NOT NULL REFERENCES lots(id),
  location_id INTEGER NOT NULL REFERENCES locations(id), counted INTEGER NOT NULL, expected INTEGER NOT NULL,
  diff INTEGER NOT NULL, op_id INTEGER REFERENCES operations(id), user_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
`;

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Aggiunge una colonna solo se manca: un database esistente continua ad aprirsi. */
function addColumn(db: DB, table: string, column: string, def: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}

/** Migrazioni compatibili (Fase 2): solo aggiunte, mai modifiche distruttive. */
function migrate(db: DB) {
  // MAT-1: attributi del materiale che dipendono dal magazzino (formato, confezione, principio attivo…)
  addColumn(db, 'materials', 'attrs', "TEXT NOT NULL DEFAULT '{}'");
  // UTE-2: i profili non si cancellano, si archiviano
  addColumn(db, 'profiles', 'archived', 'INTEGER NOT NULL DEFAULT 0');
  migrateMonthlyCosts(db);
  migratePhyto(db);
  migrateSalesRegister(db);
  migrateFieldRegister(db);
  migrateParties(db);
  migrateFleet(db);
  migrateDdt(db);
  migrateCustomers(db);
  migrateAgronomist(db);
  migrateAccountant(db);
  loadDefaults(db);
  accountantDefaults(db);
}

/**
 * Commercialista: elenchi che si aggiungono anche a un database esistente, solo se mancano (per codice).
 * Categorie generali delle fatture ricevute, tipo di documento «bonifico» e la sua riga nella regola UE.
 */
function accountantDefaults(db: DB) {
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) ensureAccountantProfile(db);
}

/** Profilo «Commercialista» (§4.1): solo lettura dei documenti e «registrata». Si crea una volta: poi lo cambia l'amministratore */
export function ensureAccountantProfile(db: DB) {
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'accountant_profile'").get()) {
    const existing = db.prepare("SELECT id FROM profiles WHERE name = 'Commercialista'").get() as { id: number } | undefined;
    const pid = existing?.id ?? insert(db, 'profiles', { name: 'Commercialista', is_admin: 0 });
    for (const perm of ['commercialista', 'commercialista_registra']) db.prepare('INSERT OR IGNORE INTO profile_permissions (profile_id, perm) VALUES (?, ?)').run(pid, perm);
    db.prepare("INSERT INTO settings (key, value) VALUES ('accountant_profile', ?)").run(String(pid));
  }
  for (const [name, code] of GENERAL_EXPENSE_CATEGORIES)
    if (!db.prepare('SELECT 1 FROM expense_categories WHERE code = ?').get(code)) insert(db, 'expense_categories', { name, code, scope: 'generale' });
  const [code, name, description] = DOC_TYPES.find((d) => d[0] === 'bonifico')!;
  if (!db.prepare('SELECT 1 FROM doc_types WHERE code = ?').get(code)) insert(db, 'doc_types', { code, name, description });
  const typeId = (db.prepare('SELECT id FROM doc_types WHERE code = ?').get(code) as { id: number }).id;
  for (const r of db.prepare("SELECT id FROM country_rules WHERE country = 'UE' AND valid_to IS NULL").all() as { id: number }[]) {
    if (db.prepare('SELECT 1 FROM country_rule_docs WHERE rule_id = ? AND doc_type_id = ?').get(r.id, typeId)) continue;
    const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 s FROM country_rule_docs WHERE rule_id = ?').get(r.id) as { s: number }).s;
    const d = UE_PAYMENT_DOC;
    insert(db, 'country_rule_docs', { rule_id: r.id, doc_type_id: typeId, mandatory: d.mandatory ? 1 : 0, moment: d.moment, base: d.base, days: d.days, next_month_day: null, internal: d.internal ? 1 : 0, warn_days: 0, who: 'Cliente', notes: d.notes, sort });
  }
}

/**
 * Clienti (docs/specifiche/specifiche-clienti.md §13): recapiti e nota su `parties`, legende a colori,
 * controparte in anagrafica anche su vendite e prenotazioni (il nome scritto sul documento resta, CL-R4).
 */
function migrateCustomers(db: DB) {
  for (const c of ['zip', 'city', 'province', 'contact_person', 'phone', 'mobile', 'email', 'pec', 'sdi_code', 'note']) addColumn(db, 'parties', c, 'TEXT');
  addColumn(db, 'parties', 'note_alert', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'parties', 'merged_into', 'INTEGER REFERENCES parties(id)');
  addColumn(db, 'sales_docs', 'party_id', 'INTEGER REFERENCES parties(id)');
  addColumn(db, 'reservations', 'party_id', 'INTEGER REFERENCES parties(id)');
  db.exec(`
CREATE TABLE IF NOT EXISTS party_legends (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT,
  is_main INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS party_legends_main ON party_legends(is_main) WHERE is_main = 1;
CREATE TABLE IF NOT EXISTS party_legend_items (
  id INTEGER PRIMARY KEY, legend_id INTEGER NOT NULL REFERENCES party_legends(id),
  name TEXT NOT NULL, color TEXT NOT NULL, description TEXT,
  sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS party_legend_values (
  party_id INTEGER NOT NULL REFERENCES parties(id), legend_id INTEGER NOT NULL REFERENCES party_legends(id),
  item_id INTEGER NOT NULL REFERENCES party_legend_items(id),
  set_at TEXT NOT NULL, set_by INTEGER REFERENCES users(id),
  PRIMARY KEY (party_id, legend_id)
);
CREATE INDEX IF NOT EXISTS sales_docs_party ON sales_docs(party_id);
CREATE INDEX IF NOT EXISTS reservations_party ON reservations(party_id);
`);
}

/**
 * Modifiche dopo l'incontro con l'agronomo (docs/analisi/modifiche-quaderno-agronomo.md):
 * rientro in serra come stato (`reentry_until`), motivo e gruppo di avversità, miscela e dose strutturata,
 * scorta minima dei prodotti per sede, deroghe inserite a mano.
 */
function migrateAgronomist(db: DB) {
  addColumn(db, 'phyto_treatments', 'reentry_until', 'TEXT');
  addColumn(db, 'phyto_treatments', 'reason', "TEXT CHECK (reason IN ('preventivo','curativo'))");
  addColumn(db, 'phyto_treatments', 'adversity_group', 'TEXT');
  addColumn(db, 'phyto_treatments', 'adversity', 'TEXT');
  addColumn(db, 'phyto_treatments', 'mix_volume_l', 'REAL');
  addColumn(db, 'phyto_treatments', 'distribution', 'TEXT');
  addColumn(db, 'phyto_treatments', 'source_text', 'TEXT');
  addColumn(db, 'phyto_treatment_products', 'dose_value', 'REAL');
  addColumn(db, 'phyto_treatment_products', 'dose_unit', 'TEXT');
  addColumn(db, 'phyto_treatment_products', 'dose_ref', 'TEXT');
  db.exec(`
CREATE TABLE IF NOT EXISTS adversity_groups (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS material_min_stock (
  material_id INTEGER NOT NULL REFERENCES materials(id), site_code TEXT NOT NULL REFERENCES sites(code), qty REAL NOT NULL,
  PRIMARY KEY (material_id, site_code)
);
CREATE TABLE IF NOT EXISTS phyto_derogations (
  id INTEGER PRIMARY KEY, material_id INTEGER NOT NULL REFERENCES materials(id), valid_from TEXT NOT NULL, valid_to TEXT NOT NULL,
  crops TEXT NOT NULL, decree TEXT, attachment_url TEXT, notes TEXT, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS phyto_treatments_reentry ON phyto_treatments(reentry_until);
`);
  if (!db.prepare('SELECT 1 FROM adversity_groups LIMIT 1').get()) ADVERSITY_GROUPS.forEach((name, i) => insert(db, 'adversity_groups', { name, sort: i }));
  // QA-R4: motivo e gruppo mancano solo nei trattamenti nuovi; quelli già scritti restano come sono
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('reason_required_after', (SELECT CAST(COALESCE(MAX(id), 0) AS TEXT) FROM phyto_treatments))").run();
}

/**
 * Modifiche dopo l'incontro con il commercialista (docs/analisi/modifiche-commercialista.md, fase 1):
 * archivio unico delle fatture ricevute (categoria del documento, collegamenti), fattura allegata alle vendite,
 * registro degli zip scaricati, numero del CMR.
 */
function migrateAccountant(db: DB) {
  addColumn(db, 'expense_categories', 'scope', "TEXT NOT NULL DEFAULT 'mezzi'");
  addColumn(db, 'expense_docs', 'category_id', 'INTEGER REFERENCES expense_categories(id)');
  addColumn(db, 'expense_docs', 'purchase_op_id', 'INTEGER REFERENCES operations(id)');
  addColumn(db, 'expense_docs', 'ddt_id', 'INTEGER REFERENCES ddts(id)');
  addColumn(db, 'sales_docs', 'invoice_total', 'REAL');
  addColumn(db, 'sales_docs', 'invoice_check', 'TEXT');
  addColumn(db, 'ddts', 'cmr_number', 'TEXT');
  db.exec(`
CREATE TABLE IF NOT EXISTS accountant_downloads (
  id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), at TEXT NOT NULL,
  period_from TEXT NOT NULL, period_to TEXT NOT NULL, site_code TEXT, files INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS invoicing_connections (
  id INTEGER PRIMARY KEY, provider TEXT NOT NULL UNIQUE, secret_enc TEXT NOT NULL, account TEXT,
  connected_at TEXT NOT NULL, connected_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS invoicing_drafts (
  id INTEGER PRIMARY KEY, provider TEXT NOT NULL, external_id TEXT, sale_doc_id INTEGER REFERENCES sales_docs(id), ddt_ids TEXT,
  status TEXT NOT NULL DEFAULT 'bozza', number TEXT, date TEXT, sdi_status TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
`);
}

/** Elenchi iniziali delle specifiche: solo se la tabella è vuota, così un database esistente non cambia */
function loadDefaults(db: DB) {
  const empty = (t: string) => !db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get();
  const now = new Date().toISOString();
  if (empty('vehicle_categories')) for (const [name, type] of VEHICLE_CATEGORIES) insert(db, 'vehicle_categories', { name, type });
  if (empty('expense_categories')) for (const [name, code] of EXPENSE_CATEGORIES) insert(db, 'expense_categories', { name, code });
  if (empty('deadline_types')) for (const [name, months, notes] of DEADLINE_TYPES) insert(db, 'deadline_types', { name, months, notes, lead_days: 30 });
  if (empty('ddt_causali')) for (const c of DDT_CAUSALI) insert(db, 'ddt_causali', { name: c.name, direction: c.direction, kind: c.kind, creates_lots: c.creates_lots ? 1 : 0, transfer: c.transfer ? 1 : 0, system: 1 });
  if (empty('doc_types')) for (const [code, name, description] of DOC_TYPES) insert(db, 'doc_types', { code, name, description });
  if (empty('country_rules'))
    for (const r of COUNTRY_RULES) {
      const id = insert(db, 'country_rules', { country: r.country, name: r.name, valid_from: r.valid_from, valid_to: r.valid_to, draft: r.draft ? 1 : 0, notes: r.notes, created_at: now });
      r.docs.forEach((d, i) => {
        const t = db.prepare('SELECT id FROM doc_types WHERE code = ?').get(d.type) as { id: number };
        insert(db, 'country_rule_docs', {
          rule_id: id, doc_type_id: t.id, mandatory: d.mandatory === false ? 0 : 1, moment: d.moment, base: d.base ?? null, days: d.days ?? null,
          next_month_day: d.next_month_day ?? null, internal: d.internal ? 1 : 0, warn_days: d.warn_days ?? 0, who: d.who ?? null, notes: d.notes ?? null, sort: i,
        });
      });
    }
}

/**
 * Anagrafica comune (parco macchine §7.1, registro DDT §2.2): fornitori, clienti, vettori e spedizionieri.
 * Una riga per soggetto, con i ruoli. La riuserà la contabilità generale.
 * Allegati: un'unica tabella per DDT, documenti dei fascicoli, documenti di spesa e mezzi.
 */
function migrateParties(db: DB) {
  db.exec(`
CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, vat TEXT, tax_code TEXT, address TEXT, country TEXT NOT NULL DEFAULT 'IT',
  contacts TEXT, is_supplier INTEGER NOT NULL DEFAULT 0, is_customer INTEGER NOT NULL DEFAULT 0,
  is_carrier INTEGER NOT NULL DEFAULT 0, is_broker INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS parties_vat ON parties(vat) WHERE vat IS NOT NULL AND vat <> '';
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY, object_type TEXT NOT NULL, object_id INTEGER NOT NULL, kind TEXT, url TEXT NOT NULL,
  name TEXT NOT NULL, doc_date TEXT, uploaded_by INTEGER REFERENCES users(id), uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS attachments_obj ON attachments(object_type, object_id);
`);
}

/** Parco macchine (docs/specifiche/specifiche-parco-macchine.md §12.3) */
function migrateFleet(db: DB) {
  db.exec(`
CREATE TABLE IF NOT EXISTS vehicle_categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('MZ','AT')), active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK (type IN ('MZ','AT')), seq INTEGER NOT NULL,
  category_id INTEGER NOT NULL REFERENCES vehicle_categories(id), description TEXT NOT NULL, internal_name TEXT,
  plated INTEGER NOT NULL DEFAULT 0, plate TEXT, plate_norm TEXT, chassis TEXT, brand TEXT, model TEXT, year INTEGER,
  registration_date TEXT, fuel TEXT, power_kw REAL, capacity_kg REAL, mass_kg REAL, tank_l REAL, tyres TEXT, tech_notes TEXT,
  entry_date TEXT, ownership TEXT, supplier_id INTEGER REFERENCES parties(id), purchase_price REAL, purchase_doc TEXT,
  lease_company TEXT, lease_installment REAL, lease_period TEXT, lease_end TEXT,
  unit TEXT NOT NULL CHECK (unit IN ('km','ore')),
  status TEXT NOT NULL DEFAULT 'attivo' CHECK (status IN ('attivo','fermo','venduto','rottamato','restituito')),
  closed_on TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS vehicle_sites (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), site_code TEXT NOT NULL REFERENCES sites(code),
  from_date TEXT NOT NULL, to_date TEXT, user_id INTEGER REFERENCES users(id), at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vehicle_states (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), status TEXT NOT NULL, from_date TEXT NOT NULL,
  to_date TEXT, expected_end TEXT, reason TEXT, data TEXT, user_id INTEGER REFERENCES users(id), at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vehicle_readings (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), date TEXT NOT NULL, value REAL NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('iniziale','manuale','intervento','rifornimento','sostituzione')),
  new_value REAL, notes TEXT, user_id INTEGER REFERENCES users(id), at TEXT NOT NULL,
  reversed_at TEXT, reversed_by INTEGER REFERENCES users(id), reversed_reason TEXT
);
CREATE TABLE IF NOT EXISTS plan_templates (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, category_id INTEGER REFERENCES vehicle_categories(id), archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS plan_template_items (
  id INTEGER PRIMARY KEY, template_id INTEGER NOT NULL REFERENCES plan_templates(id), description TEXT NOT NULL,
  interval_units REAL, interval_months INTEGER, lead_units REAL, lead_days INTEGER
);
CREATE TABLE IF NOT EXISTS plan_items (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), description TEXT NOT NULL,
  interval_units REAL, interval_months INTEGER, lead_units REAL, lead_days INTEGER,
  active INTEGER NOT NULL DEFAULT 1, template_id INTEGER REFERENCES plan_templates(id)
);
CREATE TABLE IF NOT EXISTS fleet_todos (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), origin TEXT NOT NULL CHECK (origin IN ('piano','guasto')),
  plan_item_id INTEGER REFERENCES plan_items(id), description TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normale' CHECK (priority IN ('bassa','normale','urgente')),
  status TEXT NOT NULL DEFAULT 'aperto' CHECK (status IN ('aperto','programmato','chiuso','annullato')),
  scheduled_date TEXT, workshop TEXT, closed_by_job_id INTEGER, cancel_reason TEXT,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS fleet_jobs (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), date TEXT NOT NULL, reading REAL,
  reading_id INTEGER REFERENCES vehicle_readings(id), type TEXT NOT NULL, workshop_kind TEXT NOT NULL DEFAULT 'interna',
  supplier_id INTEGER REFERENCES parties(id), description TEXT, parts TEXT, labour_hours REAL, down_from TEXT, down_to TEXT,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS fleet_job_items (
  job_id INTEGER NOT NULL REFERENCES fleet_jobs(id), plan_item_id INTEGER NOT NULL REFERENCES plan_items(id), PRIMARY KEY (job_id, plan_item_id)
);
CREATE TABLE IF NOT EXISTS deadline_types (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, months INTEGER, lead_days INTEGER NOT NULL DEFAULT 30, notes TEXT, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS fleet_deadlines (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), type_id INTEGER NOT NULL REFERENCES deadline_types(id),
  due_date TEXT NOT NULL, amount REAL, document_id INTEGER, details TEXT,
  status TEXT NOT NULL DEFAULT 'aperta' CHECK (status IN ('aperta','rinnovata','annullata')),
  renewed_from INTEGER REFERENCES fleet_deadlines(id), cancel_reason TEXT, closed_at TEXT,
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS expense_docs (
  id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES parties(id), doc_type TEXT NOT NULL, type_code TEXT,
  number TEXT NOT NULL, date TEXT NOT NULL, year INTEGER NOT NULL, taxable REAL NOT NULL, vat REAL NOT NULL DEFAULT 0, total REAL NOT NULL,
  payment_due TEXT, xml_url TEXT, pdf_url TEXT, accounting_status TEXT NOT NULL DEFAULT 'da_registrare',
  source TEXT NOT NULL DEFAULT 'manuale', xml_version TEXT, notes TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id),
  UNIQUE (supplier_id, number, year)
);
CREATE TABLE IF NOT EXISTS expense_doc_lines (
  id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES expense_docs(id), line_no INTEGER NOT NULL, description TEXT NOT NULL,
  qty REAL, unit TEXT, amount REAL NOT NULL, vat_rate REAL, not_fleet INTEGER NOT NULL DEFAULT 0,
  proposed_vehicle_id INTEGER REFERENCES vehicles(id), proposed_litres REAL
);
CREATE TABLE IF NOT EXISTS fleet_costs (
  id INTEGER PRIMARY KEY, vehicle_id INTEGER NOT NULL REFERENCES vehicles(id), category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  amount REAL NOT NULL, date TEXT NOT NULL, accrual_from TEXT NOT NULL, accrual_to TEXT NOT NULL,
  doc_line_id INTEGER REFERENCES expense_doc_lines(id), reason TEXT, job_id INTEGER REFERENCES fleet_jobs(id),
  deadline_id INTEGER REFERENCES fleet_deadlines(id), litres REAL, reading REAL, notes TEXT,
  reversal_of INTEGER REFERENCES fleet_costs(id), moved_from INTEGER REFERENCES fleet_costs(id),
  created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS fleet_costs_vehicle ON fleet_costs(vehicle_id, accrual_from);
CREATE TABLE IF NOT EXISTS fleet_quarter_closes (
  id INTEGER PRIMARY KEY, site_code TEXT NOT NULL REFERENCES sites(code), quarter TEXT NOT NULL, total REAL NOT NULL,
  indirect_cost_id INTEGER REFERENCES indirect_costs(id), confirmed_at TEXT NOT NULL, confirmed_by INTEGER REFERENCES users(id),
  reopened_at TEXT, reopened_by INTEGER REFERENCES users(id), reopen_reason TEXT
);
`);
}

/** Registro DDT e spedizioni estero (docs/specifiche/specifiche-registro-ddt.md §10.3) */
function migrateDdt(db: DB) {
  addColumn(db, 'sites', 'province', 'TEXT');
  db.exec(`
CREATE TABLE IF NOT EXISTS ddt_causali (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('uscita','ingresso')),
  kind TEXT NOT NULL DEFAULT 'altro', creates_lots INTEGER NOT NULL DEFAULT 0, transfer INTEGER NOT NULL DEFAULT 0,
  system INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, year INTEGER NOT NULL, seq INTEGER NOT NULL, country TEXT NOT NULL,
  party_id INTEGER REFERENCES parties(id), dest_address TEXT, carrier_id INTEGER REFERENCES parties(id), broker_id INTEGER REFERENCES parties(id),
  planned_departure TEXT, actual_departure TEXT, arrival_date TEXT, rule_id INTEGER, rule_warning TEXT,
  status TEXT NOT NULL DEFAULT 'in_preparazione' CHECK (status IN ('in_preparazione','in_viaggio','consegnato','completo','annullato')),
  force_reason TEXT, cancel_reason TEXT, notes TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS ddts (
  id INTEGER PRIMARY KEY, direction TEXT NOT NULL CHECK (direction IN ('uscita','ingresso')), causale_id INTEGER NOT NULL REFERENCES ddt_causali(id),
  number TEXT NOT NULL, date TEXT NOT NULL, year INTEGER NOT NULL, site_code TEXT NOT NULL REFERENCES sites(code),
  party_id INTEGER REFERENCES parties(id), dest_site_code TEXT REFERENCES sites(code), dest_address TEXT, dest_country TEXT NOT NULL DEFAULT 'IT',
  transport_start TEXT NOT NULL, transport_by TEXT NOT NULL, carrier_id INTEGER REFERENCES parties(id),
  packages TEXT, gross_weight REAL, goods_appearance TEXT, shipment_id INTEGER REFERENCES shipments(id),
  invoice_number TEXT, invoice_date TEXT, invoice_amount REAL,
  status TEXT NOT NULL DEFAULT 'registrato' CHECK (status IN ('registrato','fatturato','contestato','annullato')),
  contest_note TEXT, cancel_reason TEXT, sale_doc_id INTEGER REFERENCES sales_docs(id), op_id INTEGER REFERENCES operations(id),
  notes TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS ddts_number ON ddts(direction, year, number);
CREATE TABLE IF NOT EXISTS ddt_lines (
  id INTEGER PRIMARY KEY, ddt_id INTEGER NOT NULL REFERENCES ddts(id), article_code TEXT REFERENCES articles(code),
  material_id INTEGER REFERENCES materials(id), description TEXT, qty REAL NOT NULL, unit TEXT NOT NULL DEFAULT 'pz',
  passport_code TEXT, passport_required INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ddt_line_lots (
  line_id INTEGER NOT NULL REFERENCES ddt_lines(id), lot_id INTEGER NOT NULL REFERENCES lots(id), qty REAL, location_id INTEGER REFERENCES locations(id),
  role TEXT NOT NULL DEFAULT 'origine', PRIMARY KEY (line_id, lot_id, role)
);
CREATE TABLE IF NOT EXISTS doc_types (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT
);
CREATE TABLE IF NOT EXISTS country_rules (
  id INTEGER PRIMARY KEY, country TEXT NOT NULL, name TEXT NOT NULL, valid_from TEXT NOT NULL, valid_to TEXT, draft INTEGER NOT NULL DEFAULT 0,
  notes TEXT, created_at TEXT NOT NULL, created_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS country_rule_docs (
  id INTEGER PRIMARY KEY, rule_id INTEGER NOT NULL REFERENCES country_rules(id), doc_type_id INTEGER NOT NULL REFERENCES doc_types(id),
  mandatory INTEGER NOT NULL DEFAULT 1, moment TEXT NOT NULL DEFAULT 'dopo' CHECK (moment IN ('prima','dopo')),
  base TEXT CHECK (base IN ('partenza','arrivo','fine_mese','data_documento')), days INTEGER, next_month_day INTEGER,
  internal INTEGER NOT NULL DEFAULT 0, warn_days INTEGER NOT NULL DEFAULT 0, who TEXT, notes TEXT, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS shipment_docs (
  id INTEGER PRIMARY KEY, shipment_id INTEGER NOT NULL REFERENCES shipments(id), doc_type_id INTEGER NOT NULL REFERENCES doc_types(id),
  rule_doc_id INTEGER REFERENCES country_rule_docs(id), mandatory INTEGER NOT NULL DEFAULT 1, moment TEXT NOT NULL DEFAULT 'dopo',
  number TEXT, date TEXT, url TEXT, status TEXT NOT NULL DEFAULT 'mancante' CHECK (status IN ('mancante','ricevuto','non_necessario')),
  reason TEXT, manual INTEGER NOT NULL DEFAULT 0, updated_at TEXT, updated_by INTEGER REFERENCES users(id)
);
`);
}

/**
 * Quaderno di campagna: dati del registro europeo dei trattamenti (Reg. UE 2023/564), tutti facoltativi,
 * e catalogo dei prodotti ammessi (elenco del Ministero della Salute).
 * `edited` elenca i campi corretti a mano: un aggiornamento dell'elenco non li sovrascrive.
 */
function migrateFieldRegister(db: DB) {
  addColumn(db, 'phyto_treatments', 'start_time', 'TEXT');
  addColumn(db, 'phyto_treatments', 'growth_stage', 'TEXT');
  addColumn(db, 'varieties', 'eppo_code', 'TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS phyto_catalog (
    registration_no TEXT PRIMARY KEY, name TEXT NOT NULL, holder TEXT, category TEXT, formulation TEXT,
    active_substances TEXT, content TEXT, parallel_import INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
    registered_on TEXT, expires_on TEXT, revoked_on TEXT, revoke_reason TEXT,
    notes TEXT, edited TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS phyto_operators (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, tax_code TEXT, role TEXT NOT NULL DEFAULT 'dipendente',
    license_no TEXT, license_expires TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS phyto_label_uses (
    id INTEGER PRIMARY KEY, material_id INTEGER NOT NULL REFERENCES materials(id), variety_code TEXT REFERENCES varieties(code), target TEXT,
    dose_min REAL, dose_max REAL, dose_unit TEXT, max_treatments INTEGER, min_interval_days INTEGER, preharvest_days INTEGER, reentry_hours REAL,
    notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS field_events (
    id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES operations(id), kind TEXT NOT NULL CHECK (kind IN ('concimazione','irrigazione','operazione')),
    date TEXT NOT NULL, start_time TEXT, site_code TEXT NOT NULL REFERENCES sites(code), advisor TEXT, data TEXT NOT NULL DEFAULT '{}', notes TEXT,
    created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS field_event_areas (
    event_id INTEGER NOT NULL REFERENCES field_events(id), location_id INTEGER NOT NULL REFERENCES locations(id), PRIMARY KEY (event_id, location_id)
  );
  CREATE TABLE IF NOT EXISTS field_event_lots (
    event_id INTEGER NOT NULL REFERENCES field_events(id), lot_id INTEGER NOT NULL REFERENCES lots(id), pcs INTEGER NOT NULL, PRIMARY KEY (event_id, lot_id)
  );
  CREATE TABLE IF NOT EXISTS field_event_products (
    id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES field_events(id), material_id INTEGER NOT NULL REFERENCES materials(id),
    name TEXT NOT NULL, npk TEXT, qty REAL NOT NULL, unit TEXT NOT NULL
  );`);
  // Cosa si è trattato (piante, piante pronte, sementi), chi l'ha consigliato, rientro ed esito dei controlli di etichetta
  addColumn(db, 'phyto_treatments', 'subject', "TEXT NOT NULL DEFAULT 'piante'");
  addColumn(db, 'phyto_treatments', 'variety_code', 'TEXT');
  addColumn(db, 'phyto_treatments', 'advisor', 'TEXT');
  addColumn(db, 'phyto_treatments', 'reentry_hours', 'REAL');
  addColumn(db, 'phyto_treatments', 'checks', 'TEXT');
  // Operatore e patentino com'erano il giorno del trattamento; motivo se si è usato un prodotto non più ammesso
  addColumn(db, 'phyto_treatments', 'operator_id', 'INTEGER');
  addColumn(db, 'phyto_treatments', 'operator_license', 'TEXT');
  addColumn(db, 'phyto_treatments', 'operator_license_expires', 'TEXT');
  addColumn(db, 'phyto_treatments', 'override_reason', 'TEXT');
  addColumn(db, 'phyto_treatment_areas', 'sqm', 'REAL');
  // Nome e numero di registrazione com'erano: cambiare la scheda del prodotto non riscrive il registro
  addColumn(db, 'phyto_treatment_products', 'product_name', 'TEXT');
  addColumn(db, 'phyto_treatment_products', 'registration_no', 'TEXT');
  addColumn(db, 'phyto_treatment_products', 'active_ingredient', 'TEXT');
  db.exec(`UPDATE phyto_treatment_products SET
    product_name = (SELECT description FROM materials m WHERE m.id = material_id),
    registration_no = (SELECT json_extract(m.attrs, '$.registration_no') FROM materials m WHERE m.id = material_id),
    active_ingredient = (SELECT json_extract(m.attrs, '$.active_ingredient') FROM materials m WHERE m.id = material_id)
    WHERE product_name IS NULL`);
  // Riferimenti dell'appezzamento (catasto e Piano Colturale Grafico), facoltativi
  addColumn(db, 'locations', 'cadastral_ref', 'TEXT');
  addColumn(db, 'locations', 'pcg_ref', 'TEXT');
}

/**
 * Fase 4 (§6.2): documenti di vendita.
 * - `invoice_ref` / `invoice_date` sui DDT: collegamento (solo anagrafico) a una fattura differita, anche esterna.
 * - `unit_price` sulle righe: facoltativo e oggi sempre vuoto. Prepara importi e IVA, da aggiungere
 *   solo dopo l'incontro con il commercialista; nessuna schermata lo mostra o lo scrive.
 */
function migrateSalesRegister(db: DB) {
  addColumn(db, 'sales_docs', 'invoice_ref', 'TEXT');
  addColumn(db, 'sales_docs', 'invoice_date', 'TEXT');
  addColumn(db, 'sales_lines', 'unit_price', 'REAL');
  db.exec('CREATE INDEX IF NOT EXISTS sales_docs_date ON sales_docs(date);');
}

/**
 * Fase 4 (§6.1): reparto Fitosanitario.
 * - Tabelle nuove per ricette, trattamenti (lotti, prodotti, serre) e programmazione.
 * - FITO-1: il magazzino «fitosanitari» passa alla sezione Fitosanitario (colonna `section`) e ha giacenza vera per sede.
 *   Gli acquisti già registrati con una sede diventano il carico iniziale (un movimento per acquisto, una volta sola);
 *   quelli senza sede restano da sistemare con una rettifica di giacenza. Nessun dato esistente viene cambiato o perso.
 */
function migratePhyto(db: DB) {
  addColumn(db, 'material_warehouses', 'section', 'TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS phyto_recipes (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, target TEXT, notes TEXT, archived INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS phyto_recipe_items (
    id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES phyto_recipes(id),
    material_id INTEGER NOT NULL REFERENCES materials(id), dose TEXT, qty REAL
  );
  CREATE TABLE IF NOT EXISTS phyto_plans (
    id INTEGER PRIMARY KEY, due_date TEXT NOT NULL, site_code TEXT NOT NULL REFERENCES sites(code),
    location_id INTEGER REFERENCES locations(id), recipe_id INTEGER REFERENCES phyto_recipes(id), target TEXT, notes TEXT,
    status TEXT NOT NULL DEFAULT 'programmato' CHECK (status IN ('programmato','eseguito','annullato')),
    treatment_id INTEGER, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS phyto_plan_lots (
    plan_id INTEGER NOT NULL REFERENCES phyto_plans(id), lot_id INTEGER NOT NULL REFERENCES lots(id), PRIMARY KEY (plan_id, lot_id)
  );
  CREATE TABLE IF NOT EXISTS phyto_treatments (
    id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL UNIQUE REFERENCES operations(id), date TEXT NOT NULL,
    site_code TEXT NOT NULL REFERENCES sites(code), target TEXT NOT NULL, recipe_id INTEGER REFERENCES phyto_recipes(id),
    plan_id INTEGER REFERENCES phyto_plans(id), preharvest_days INTEGER, treated_amount REAL, treated_unit TEXT, notes TEXT,
    created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS phyto_treatment_lots (
    treatment_id INTEGER NOT NULL REFERENCES phyto_treatments(id), lot_id INTEGER NOT NULL REFERENCES lots(id),
    pcs INTEGER NOT NULL, areas TEXT, PRIMARY KEY (treatment_id, lot_id)
  );
  CREATE INDEX IF NOT EXISTS phyto_tl_lot ON phyto_treatment_lots(lot_id);
  CREATE TABLE IF NOT EXISTS phyto_treatment_products (
    id INTEGER PRIMARY KEY, treatment_id INTEGER NOT NULL REFERENCES phyto_treatments(id),
    material_id INTEGER NOT NULL REFERENCES materials(id), dose TEXT, qty REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS phyto_treatment_areas (
    treatment_id INTEGER NOT NULL REFERENCES phyto_treatments(id), location_id INTEGER NOT NULL REFERENCES locations(id),
    PRIMARY KEY (treatment_id, location_id)
  );`);

  const w = one(db, "SELECT section FROM material_warehouses WHERE code = 'fitosanitari'");
  if (!w || w.section) return;
  tx(db, () => {
    run(db, "UPDATE material_warehouses SET section = 'fitosanitario' WHERE code = 'fitosanitari'");
    const legacy = all(
      db,
      `SELECT p.* FROM material_purchases p JOIN materials m ON m.id = p.material_id
        WHERE m.warehouse_code = 'fitosanitari' AND p.site_code IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM material_movements mm WHERE mm.purchase_id = p.id)`,
    );
    for (const p of legacy)
      insert(db, 'material_movements', {
        material_id: p.material_id, site_code: p.site_code, qty: p.qty, causale: 'acquisto', purchase_id: p.id, date: p.date,
        user_id: p.created_by ?? null, notes: 'Carico dal registro acquisti (passaggio al reparto Fitosanitario)',
      });
  });
}

/**
 * Fase 3: costi indiretti mese per mese.
 * - Ogni spesa ha un periodo di competenza (period_from–period_to, AAAA-MM), uno stato (prevista/sostenuta)
 *   e si corregge solo con righe nuove: `replaces_id` (prevista diventata sostenuta) e `reversal_of` (storno).
 * - Le spese trimestrali esistenti diventano un periodo di 3 mesi (stessa riga, stesso importo):
 *   la divisione in parti uguali sui mesi la fa la regola generale delle spese pluri-mese.
 * - Le ripartizioni trimestrali già fatte si leggono come 3 ripartizioni mensili da un terzo ciascuna,
 *   così il ricalcolo di un mese registra solo le differenze rispetto a quanto già nei lotti.
 * La colonna `quarter` resta (compatibilità): per le righe nuove contiene il trimestre del primo mese.
 */
function migrateMonthlyCosts(db: DB) {
  addColumn(db, 'indirect_costs', 'period_from', 'TEXT');
  addColumn(db, 'indirect_costs', 'period_to', 'TEXT');
  addColumn(db, 'indirect_costs', 'status', "TEXT NOT NULL DEFAULT 'sostenuta'");
  addColumn(db, 'indirect_costs', 'due_date', 'TEXT');
  addColumn(db, 'indirect_costs', 'replaces_id', 'INTEGER REFERENCES indirect_costs(id)');
  addColumn(db, 'indirect_costs', 'reversal_of', 'INTEGER REFERENCES indirect_costs(id)');
  addColumn(db, 'indirect_allocations', 'month', 'TEXT');
  addColumn(db, 'indirect_allocations', 'run_id', 'INTEGER');
  db.exec(`CREATE TABLE IF NOT EXISTS indirect_runs (
    id INTEGER PRIMARY KEY, site_code TEXT NOT NULL, month TEXT NOT NULL, run_at TEXT NOT NULL,
    total REAL NOT NULL, lots INTEGER NOT NULL, method TEXT NOT NULL,
    op_id INTEGER REFERENCES operations(id), user_id INTEGER REFERENCES users(id), legacy INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS indirect_runs_key ON indirect_runs(site_code, month);
  CREATE INDEX IF NOT EXISTS indirect_alloc_run ON indirect_allocations(run_id);`);

  const legacyCosts = all(db, 'SELECT id, quarter FROM indirect_costs WHERE period_from IS NULL');
  const legacyRuns = all(db, 'SELECT site_code, quarter, MAX(run_at) run_at FROM indirect_allocations WHERE month IS NULL GROUP BY site_code, quarter');
  if (!legacyCosts.length && !legacyRuns.length) return;
  tx(db, () => {
    // Compilare le colonne nuove di una riga esistente fa parte della migrazione: importo e voce non cambiano.
    for (const c of legacyCosts) {
      const { from, to } = quarterMonths(c.quarter);
      run(db, 'UPDATE indirect_costs SET period_from = ?, period_to = ? WHERE id = ?', from, to, c.id);
    }
    for (const r of legacyRuns) {
      const { from, to } = quarterMonths(r.quarter);
      const months = spreadOverMonths(1, from, to).map((m) => m.month);
      if (one(db, `SELECT 1 FROM indirect_runs WHERE site_code = ? AND month IN (${months.map(() => '?').join(',')})`, r.site_code, ...months)) continue;
      const rows = all(db, 'SELECT * FROM indirect_allocations WHERE site_code = ? AND quarter = ? AND run_at = ? AND month IS NULL', r.site_code, r.quarter, r.run_at);
      // Se il trimestre era ripartito per intero, ogni mese risulta ripartito per la sua quota di spesa
      const costs = all(db, "SELECT amount, period_from, period_to FROM indirect_costs WHERE site_code = ? AND status = 'sostenuta' AND quarter = ?", r.site_code, r.quarter);
      const allocated = round2(rows.reduce((s, x) => s + x.amount, 0));
      const fully = Math.abs(allocated - round2(costs.reduce((s, x) => s + x.amount, 0))) < 0.005;
      months.forEach((month, i) => {
        const parts = rows.map((x) => spreadOverMonths(x.amount, from, to)[i].amount);
        const monthCost = costs.reduce((s, x) => s + (spreadOverMonths(x.amount, x.period_from ?? from, x.period_to ?? to).find((p) => p.month === month)?.amount ?? 0), 0);
        const runId = insert(db, 'indirect_runs', {
          site_code: r.site_code, month, run_at: r.run_at, total: round2(fully ? monthCost : parts.reduce((s, v) => s + v, 0)),
          lots: rows.length, method: rows[0]?.method ?? 'pezzi_giorno', user_id: rows[0]?.user_id ?? null, legacy: 1,
        });
        rows.forEach((x, j) => insert(db, 'indirect_allocations', { run_id: runId, site_code: r.site_code, quarter: r.quarter, month, lot_id: x.lot_id, piece_days: Math.round((x.piece_days / 3) * 100) / 100, amount: parts[j], method: x.method, run_at: r.run_at, user_id: x.user_id }));
      });
    }
  });
}

/** Esegue fn in una transazione IMMEDIATE: un solo scrittore alla volta (R2). */
export function tx<T>(db: DB, fn: () => T): T {
  if ((db as any).__inTx) return fn();
  db.exec('BEGIN IMMEDIATE');
  (db as any).__inTx = true;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    (db as any).__inTx = false;
  }
}

export const all = (db: DB, sql: string, ...p: any[]): any[] => db.prepare(sql).all(...p) as any[];
export const one = (db: DB, sql: string, ...p: any[]): any => db.prepare(sql).get(...p) as any;
export const run = (db: DB, sql: string, ...p: any[]) => db.prepare(sql).run(...p);
export const insert = (db: DB, table: string, row: Record<string, any>): number => {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  const r = db.prepare(sql).run(...keys.map((k) => normalize(row[k])));
  return Number(r.lastInsertRowid);
};
const normalize = (v: any) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v);
