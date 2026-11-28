export interface SqlPreset {
  id: string;
  label: string;
  description: string;
  sql: string;
}

export const SQL_PRESETS: SqlPreset[] = [
  {
    id: 'ecommerce',
    label: 'E-Commerce DDL',
    description: 'PostgreSQL storefront schema with composite keys, self-joins, and cascading foreign keys.',
    sql: `-- E-Commerce Core Schema (PostgreSQL)
CREATE TABLE customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  tier VARCHAR(32) NOT NULL DEFAULT 'standard',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE addresses (
  id UUID PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label VARCHAR(64) NOT NULL,
  line1 VARCHAR(255) NOT NULL,
  city VARCHAR(120) NOT NULL,
  postal_code VARCHAR(24) NOT NULL,
  country_code CHAR(2) NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE categories (
  id SERIAL PRIMARY KEY,
  parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  slug VARCHAR(120) UNIQUE NOT NULL,
  title VARCHAR(160) NOT NULL
);

CREATE TABLE products (
  id UUID PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  sku VARCHAR(64) UNIQUE NOT NULL,
  title VARCHAR(200) NOT NULL,
  unit_price NUMERIC(12, 2) NOT NULL,
  stock_qty INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE orders (
  id UUID PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES customers(id),
  shipping_address_id UUID REFERENCES addresses(id),
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  subtotal NUMERIC(12, 2) NOT NULL,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL,
  unit_price NUMERIC(12, 2) NOT NULL,
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE payments (
  id UUID PRIMARY KEY,
  order_id UUID UNIQUE NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider VARCHAR(48) NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  status VARCHAR(32) NOT NULL,
  captured_at TIMESTAMPTZ
);

CREATE TABLE shipments (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  carrier VARCHAR(64) NOT NULL,
  tracking_number VARCHAR(120) UNIQUE,
  shipped_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ
);

CREATE TABLE reviews (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_orders_customer_placed ON orders (customer_id, placed_at);
CREATE INDEX idx_products_category ON products (category_id);
`,
  },
  {
    id: 'saas',
    label: 'Multi-Tenant SaaS',
    description: 'Namespaced enterprise schema across auth, org, billing, and audit domains.',
    sql: `-- Multi-Tenant Enterprise SaaS Schema
CREATE TABLE auth.users (
  id UUID PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  mfa_enabled BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth.sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ip_address INET,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE org.organizations (
  id UUID PRIMARY KEY,
  slug VARCHAR(100) UNIQUE NOT NULL,
  name VARCHAR(180) NOT NULL,
  owner_id UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE org.roles (
  id SERIAL PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES org.organizations(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  permissions JSONB NOT NULL DEFAULT '[]'
);

CREATE TABLE org.members (
  org_id UUID NOT NULL REFERENCES org.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES org.roles(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE org.api_keys (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES org.organizations(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  key_prefix VARCHAR(16) NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE TABLE billing.plans (
  id VARCHAR(40) PRIMARY KEY,
  display_name VARCHAR(100) NOT NULL,
  monthly_cents INTEGER NOT NULL,
  seat_limit INTEGER NOT NULL
);

CREATE TABLE billing.subscriptions (
  id UUID PRIMARY KEY,
  org_id UUID UNIQUE NOT NULL REFERENCES org.organizations(id) ON DELETE CASCADE,
  plan_id VARCHAR(40) NOT NULL REFERENCES billing.plans(id),
  status VARCHAR(32) NOT NULL,
  current_period_end TIMESTAMPTZ NOT NULL
);

CREATE TABLE billing.invoices (
  id UUID PRIMARY KEY,
  subscription_id UUID NOT NULL REFERENCES billing.subscriptions(id),
  amount_due_cents INTEGER NOT NULL,
  paid_at TIMESTAMPTZ
);

CREATE TABLE audit.events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES org.organizations(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES auth.users(id),
  action VARCHAR(120) NOT NULL,
  payload JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    id: 'query',
    label: 'CTE & Join Query',
    description: 'Arbitrary analytical SQL query with WITH CTEs and multi-table JOIN lineage.',
    sql: `-- Revenue Cohort & Margin Query (CTEs + Multi-Table Joins)
WITH active_accounts AS (
  SELECT
    a.id AS account_id,
    a.segment,
    r.region_name
  FROM accounts a
  INNER JOIN regions r
    ON a.region_id = r.id
  WHERE a.status = 'active'
),
order_totals AS (
  SELECT
    o.id AS order_id,
    o.account_id,
    SUM(li.quantity * li.unit_price) AS gross_revenue
  FROM orders o
  INNER JOIN line_items li
    ON li.order_id = o.id
  LEFT JOIN promotions p
    ON o.promotion_id = p.id
  GROUP BY o.id, o.account_id
)
SELECT
  aa.region_name,
  aa.segment,
  ot.gross_revenue,
  c.currency_code
FROM active_accounts aa
INNER JOIN order_totals ot
  ON ot.account_id = aa.account_id
LEFT JOIN invoices inv
  ON inv.order_id = ot.order_id
LEFT JOIN currencies c
  ON inv.currency_id = c.id;
`,
  },
  {
    id: 'ehr',
    label: 'Clinical EHR',
    description: 'Healthcare relational model including encounters, prescriptions, labs, and a clinical view.',
    sql: `-- Clinical EHR Schema & Summary View
CREATE TABLE departments (
  id SERIAL PRIMARY KEY,
  code VARCHAR(24) UNIQUE NOT NULL,
  name VARCHAR(140) NOT NULL
);

CREATE TABLE clinicians (
  id UUID PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id),
  npi_number VARCHAR(20) UNIQUE NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  specialty VARCHAR(100) NOT NULL
);

CREATE TABLE patients (
  id UUID PRIMARY KEY,
  mrn VARCHAR(40) UNIQUE NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  date_of_birth DATE NOT NULL,
  primary_clinician_id UUID REFERENCES clinicians(id)
);

CREATE TABLE encounters (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  clinician_id UUID NOT NULL REFERENCES clinicians(id),
  department_id INTEGER NOT NULL REFERENCES departments(id),
  encounter_type VARCHAR(48) NOT NULL,
  admitted_at TIMESTAMPTZ NOT NULL,
  discharged_at TIMESTAMPTZ
);

CREATE TABLE diagnoses (
  id UUID PRIMARY KEY,
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  icd10_code VARCHAR(16) NOT NULL,
  description TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE medications (
  id SERIAL PRIMARY KEY,
  rxnorm_code VARCHAR(32) UNIQUE NOT NULL,
  generic_name VARCHAR(160) NOT NULL
);

CREATE TABLE prescriptions (
  id UUID PRIMARY KEY,
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  medication_id INTEGER NOT NULL REFERENCES medications(id),
  dosage VARCHAR(80) NOT NULL,
  frequency VARCHAR(80) NOT NULL
);

CREATE TABLE lab_orders (
  id UUID PRIMARY KEY,
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  ordered_by UUID NOT NULL REFERENCES clinicians(id),
  panel_name VARCHAR(120) NOT NULL,
  ordered_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE lab_results (
  id UUID PRIMARY KEY,
  lab_order_id UUID NOT NULL REFERENCES lab_orders(id) ON DELETE CASCADE,
  analyte VARCHAR(120) NOT NULL,
  value_numeric NUMERIC(10, 3),
  unit VARCHAR(32),
  flagged_abnormal BOOLEAN NOT NULL DEFAULT false
);

CREATE VIEW active_encounter_summary AS
SELECT
  e.id AS encounter_id,
  p.mrn,
  c.full_name AS clinician_name,
  d.icd10_code
FROM encounters e
INNER JOIN patients p ON e.patient_id = p.id
INNER JOIN clinicians c ON e.clinician_id = c.id
LEFT JOIN diagnoses d ON d.encounter_id = e.id;
`,
  },
];

export const SAMPLE_ORG_REPO_FILES: Array<{ path: string; content: string }> = [
  {
    path: 'org-schema/01_identity/users.sql',
    content: `CREATE TABLE identity.users (
  id UUID PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE identity.sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL
);`,
  },
  {
    path: 'org-schema/01_identity/teams.sql',
    content: `CREATE TABLE identity.organizations (
  id UUID PRIMARY KEY,
  slug VARCHAR(80) UNIQUE NOT NULL,
  name VARCHAR(160) NOT NULL,
  owner_id UUID NOT NULL REFERENCES identity.users(id)
);

CREATE TABLE identity.memberships (
  org_id UUID NOT NULL REFERENCES identity.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  role VARCHAR(40) NOT NULL,
  PRIMARY KEY (org_id, user_id)
);`,
  },
  {
    path: 'org-schema/02_catalog/products.sql',
    content: `CREATE TABLE catalog.categories (
  id SERIAL PRIMARY KEY,
  parent_id INTEGER REFERENCES catalog.categories(id),
  name VARCHAR(120) NOT NULL
);

CREATE TABLE catalog.skus (
  id UUID PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES catalog.categories(id),
  sku_code VARCHAR(48) UNIQUE NOT NULL,
  unit_price_cents INTEGER NOT NULL
);`,
  },
  {
    path: 'org-schema/03_billing/plans_and_subs.sql',
    content: `CREATE TABLE billing.plans (
  id VARCHAR(40) PRIMARY KEY,
  title VARCHAR(100) NOT NULL,
  monthly_cents INTEGER NOT NULL
);

CREATE TABLE billing.subscriptions (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL,
  plan_id VARCHAR(40) NOT NULL REFERENCES billing.plans(id),
  status VARCHAR(32) NOT NULL,
  renew_at TIMESTAMPTZ NOT NULL
);`,
  },
  {
    path: 'org-schema/03_billing/invoices.sql',
    content: `CREATE TABLE billing.invoices (
  id UUID PRIMARY KEY,
  subscription_id UUID NOT NULL REFERENCES billing.subscriptions(id),
  amount_cents INTEGER NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE billing.invoice_lines (
  id UUID PRIMARY KEY,
  invoice_id UUID NOT NULL REFERENCES billing.invoices(id) ON DELETE CASCADE,
  sku_id UUID NOT NULL,
  quantity INTEGER NOT NULL
);`,
  },
  {
    path: 'org-schema/04_migrations/010_cross_domain_fks.sql',
    content: `-- Cross-domain constraints applied after base tables exist
ALTER TABLE billing.subscriptions
  ADD CONSTRAINT fk_sub_org
  FOREIGN KEY (org_id) REFERENCES identity.organizations(id) ON DELETE CASCADE;

ALTER TABLE billing.invoice_lines
  ADD CONSTRAINT fk_line_sku
  FOREIGN KEY (sku_id) REFERENCES catalog.skus(id);

CREATE INDEX idx_invoices_sub ON billing.invoices (subscription_id, issued_at);`,
  },
  {
    path: 'org-schema/05_analytics/revenue_view.sql',
    content: `CREATE VIEW analytics.org_monthly_revenue AS
SELECT
  o.id AS org_id,
  o.name AS org_name,
  i.issued_at,
  il.quantity,
  s.unit_price_cents
FROM identity.organizations o
INNER JOIN billing.subscriptions sub ON sub.org_id = o.id
INNER JOIN billing.invoices i ON i.subscription_id = sub.id
INNER JOIN billing.invoice_lines il ON il.invoice_id = i.id
INNER JOIN catalog.skus s ON il.sku_id = s.id;`,
  },
];

export const SAMPLE_DRIZZLE_MODULE_FILES: Array<{ path: string; content: string }> = [
  {
    path: 'schema/pipeline/PlContactDirectory.ts',
    content: `import { relations } from "drizzle-orm";
import { pgTable, serial, timestamp, varchar, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { Company } from "../core/Company";

export const PlContactDirectory = pgTable("pl_contact_directory", {
  contactId: serial("contact_id").primaryKey(),
  contactCode: varchar("contact_code", { length: 255 }).unique(),
  companyId: integer("company_id")
    .notNull()
    .references(() => Company.companyId, { onDelete: "cascade" }),
  name: varchar("name", { length: 255 }),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 255 }),
  designation: varchar("designation", { length: 255 }),
  createdBy: varchar("created_by").notNull(),
  updatedBy: varchar("updated_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const PlContactDirectoryRelations = relations(PlContactDirectory, ({ one }) => ({
  Company: one(Company, {
    fields: [PlContactDirectory.companyId],
    references: [Company.companyId],
  }),
}));

export const PlContactDirectorySchema = createInsertSchema(PlContactDirectory);
export type PlContactDirectorySchema = z.infer<typeof PlContactDirectorySchema>;`,
  },
  {
    path: 'schema/pipeline/PlLead.ts',
    content: `import { relations } from "drizzle-orm";
import { pgTable, serial, varchar, integer, timestamp } from "drizzle-orm/pg-core";
import { Company } from "../core/Company";
import { PlContactDirectory } from "./PlContactDirectory";

export const PlLead = pgTable("pl_lead", {
  leadId: serial("lead_id").primaryKey(),
  companyId: integer("company_id")
    .notNull()
    .references(() => Company.companyId, { onDelete: "cascade" }),
  primaryContactId: integer("primary_contact_id")
    .references(() => PlContactDirectory.contactId, { onDelete: "set null" }),
  title: varchar("title", { length: 255 }).notNull(),
  stage: varchar("stage", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const PlLeadRelations = relations(PlLead, ({ one }) => ({
  company: one(Company, {
    fields: [PlLead.companyId],
    references: [Company.companyId],
  }),
  contact: one(PlContactDirectory, {
    fields: [PlLead.primaryContactId],
    references: [PlContactDirectory.contactId],
  }),
}));`,
  },
  {
    path: 'schema/pipeline/PlDealActivity.ts',
    content: `import { pgTable, serial, integer, varchar, text, timestamp } from "drizzle-orm/pg-core";
import { PlLead } from "./PlLead";
import { PlContactDirectory } from "./PlContactDirectory";

export const PlDealActivity = pgTable("pl_deal_activity", {
  activityId: serial("activity_id").primaryKey(),
  leadId: integer("lead_id")
    .notNull()
    .references(() => PlLead.leadId, { onDelete: "cascade" }),
  contactId: integer("contact_id")
    .references(() => PlContactDirectory.contactId, { onDelete: "set null" }),
  channel: varchar("channel", { length: 48 }).notNull(),
  notes: text("notes"),
  loggedAt: timestamp("logged_at").notNull().defaultNow(),
});`,
  },
];


