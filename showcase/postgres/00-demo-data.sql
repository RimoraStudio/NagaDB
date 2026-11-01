CREATE DATABASE commerce;
CREATE DATABASE billing;
CREATE DATABASE analytics;
CREATE DATABASE identity;

\connect commerce

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

CREATE TABLE customers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  tier text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE products (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  category text NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id bigint NOT NULL REFERENCES customers(id),
  status text NOT NULL,
  total numeric(12, 2) NOT NULL,
  placed_at timestamptz NOT NULL
);

CREATE TABLE order_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders(id),
  product_id bigint NOT NULL REFERENCES products(id),
  quantity integer NOT NULL,
  unit_price numeric(10, 2) NOT NULL
);

INSERT INTO customers (email, full_name, tier, created_at)
SELECT 'customer.' || id || '@example.test',
       (ARRAY['Avery Chen', 'Jordan Rivera', 'Morgan Patel', 'Riley Kim', 'Casey Nguyen', 'Taylor Brooks'])[(id % 6) + 1],
       (ARRAY['standard', 'standard', 'standard', 'plus', 'enterprise'])[(id % 5) + 1],
       now() - make_interval(days => id % 540)
FROM generate_series(1, 1800) AS gs(id);

INSERT INTO products (sku, name, category, unit_price)
SELECT 'SKU-' || lpad(id::text, 4, '0'),
       (ARRAY['Cloud storage', 'Compute credits', 'Team seats', 'Audit retention', 'Data transfer', 'Priority support', 'Backup capacity', 'Analytics pack'])[(id % 8) + 1],
       (ARRAY['platform', 'compute', 'workspace', 'security'])[(id % 4) + 1],
       (12 + (id % 1200)::numeric / 10)::numeric(10, 2)
FROM generate_series(1, 96) AS gs(id);

INSERT INTO orders (customer_id, status, total, placed_at)
SELECT (id % 1800) + 1,
       (ARRAY['paid', 'paid', 'paid', 'processing', 'refunded', 'fulfilled'])[(id % 6) + 1],
       (28 + (id % 7200)::numeric / 10)::numeric(12, 2),
       now() - make_interval(days => id % 180, hours => id % 24)
FROM generate_series(1, 7200) AS gs(id);

INSERT INTO order_items (order_id, product_id, quantity, unit_price)
SELECT ((id - 1) / 3) + 1,
       (id % 96) + 1,
       (id % 4) + 1,
       (18 + (id % 2400)::numeric / 10)::numeric(10, 2)
FROM generate_series(1, 21600) AS gs(id);

CREATE INDEX orders_placed_at_idx ON orders (placed_at DESC);
CREATE INDEX orders_status_placed_at_idx ON orders (status, placed_at DESC);
CREATE INDEX order_items_order_id_idx ON order_items (order_id);
ANALYZE;

\connect billing

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

CREATE TABLE invoices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_ref text NOT NULL,
  amount numeric(12, 2) NOT NULL,
  currency char(3) NOT NULL,
  status text NOT NULL,
  issued_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL
);

CREATE TABLE payment_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id bigint NOT NULL REFERENCES invoices(id),
  provider text NOT NULL,
  status text NOT NULL,
  attempted_at timestamptz NOT NULL,
  response_code text
);

CREATE TABLE subscriptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_ref text NOT NULL,
  plan text NOT NULL,
  status text NOT NULL,
  started_at timestamptz NOT NULL,
  renews_at timestamptz NOT NULL
);

INSERT INTO invoices (account_ref, amount, currency, status, issued_at, due_at)
SELECT 'org_' || lpad((id % 1450)::text, 5, '0'),
       (49 + (id % 25000)::numeric / 100)::numeric(12, 2),
       (ARRAY['USD', 'USD', 'USD', 'EUR'])[(id % 4) + 1],
       (ARRAY['paid', 'paid', 'paid', 'open', 'overdue', 'void'])[(id % 6) + 1],
       now() - make_interval(days => id % 365),
       now() - make_interval(days => id % 365) + interval '30 days'
FROM generate_series(1, 5200) AS gs(id);

INSERT INTO payment_attempts (invoice_id, provider, status, attempted_at, response_code)
SELECT ((id - 1) % 5200) + 1,
       (ARRAY['stripe', 'adyen', 'bank_transfer'])[(id % 3) + 1],
       (ARRAY['succeeded', 'succeeded', 'declined', 'pending'])[(id % 4) + 1],
       now() - make_interval(days => id % 365, mins => id % 60),
       CASE WHEN id % 4 = 2 THEN 'insufficient_funds' ELSE '00' END
FROM generate_series(1, 9400) AS gs(id);

INSERT INTO subscriptions (account_ref, plan, status, started_at, renews_at)
SELECT 'org_' || lpad(id::text, 5, '0'),
       (ARRAY['starter', 'team', 'business', 'enterprise'])[(id % 4) + 1],
       (ARRAY['active', 'active', 'trialing', 'past_due', 'canceled'])[(id % 5) + 1],
       now() - make_interval(days => id % 540),
       now() + make_interval(days => id % 30)
FROM generate_series(1, 1450) AS gs(id);

CREATE INDEX invoices_status_issued_idx ON invoices (status, issued_at DESC);
CREATE INDEX payment_attempts_invoice_idx ON payment_attempts (invoice_id, attempted_at DESC);
CREATE INDEX subscriptions_account_idx ON subscriptions (account_ref);
ANALYZE;

\connect analytics

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
CREATE SCHEMA warehouse;

CREATE TABLE warehouse.product_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id text NOT NULL,
  event_name text NOT NULL,
  occurred_at timestamptz NOT NULL,
  duration_ms integer NOT NULL,
  properties jsonb NOT NULL
);

CREATE TABLE warehouse.daily_usage (
  usage_date date NOT NULL,
  organization_id text NOT NULL,
  active_users integer NOT NULL,
  api_calls bigint NOT NULL,
  storage_bytes bigint NOT NULL,
  PRIMARY KEY (usage_date, organization_id)
);

INSERT INTO warehouse.product_events (organization_id, event_name, occurred_at, duration_ms, properties)
SELECT 'org_' || lpad((id % 2300)::text, 5, '0'),
       (ARRAY['query.completed', 'database.connected', 'backup.finished', 'branch.created', 'import.completed', 'role.updated'])[(id % 6) + 1],
       now() - make_interval(days => id % 120, mins => id % 60),
       12 + (id % 2800),
       jsonb_build_object('region', (ARRAY['us-east-1', 'eu-west-1', 'ap-southeast-1'])[(id % 3) + 1],
                          'source', (ARRAY['console', 'api', 'scheduler'])[(id % 3) + 1],
                          'success', id % 13 <> 0,
                          'rows', id % 12000)
FROM generate_series(1, 42000) AS gs(id);

INSERT INTO warehouse.daily_usage (usage_date, organization_id, active_users, api_calls, storage_bytes)
SELECT current_date - (day_offset || ' days')::interval,
       'org_' || lpad(org_id::text, 5, '0'),
       8 + ((day_offset + org_id) % 900),
       1200 + ((day_offset * org_id) % 950000),
       1048576::bigint * (512 + ((day_offset * org_id) % 64000))::bigint
FROM generate_series(0, 119) AS days(day_offset)
CROSS JOIN generate_series(1, 240) AS orgs(org_id);

CREATE INDEX product_events_org_time_idx ON warehouse.product_events (organization_id, occurred_at DESC);
CREATE INDEX product_events_name_idx ON warehouse.product_events (event_name, occurred_at DESC);
ANALYZE;

\connect identity

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

CREATE TABLE members (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id text NOT NULL,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  last_active_at timestamptz NOT NULL
);

CREATE TABLE access_roles (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  description text NOT NULL,
  system_role boolean NOT NULL DEFAULT false
);

CREATE TABLE access_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id bigint NOT NULL REFERENCES members(id),
  client_name text NOT NULL,
  ip_address inet NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);

INSERT INTO members (organization_id, email, display_name, status, created_at, last_active_at)
SELECT 'org_' || lpad((id % 340)::text, 5, '0'),
       'member.' || id || '@example.test',
       (ARRAY['Alex Morgan', 'Sam Taylor', 'Jamie Lee', 'Drew Parker', 'Robin Shah'])[(id % 5) + 1],
       (ARRAY['active', 'active', 'active', 'invited', 'suspended'])[(id % 5) + 1],
       now() - make_interval(days => id % 720),
       now() - make_interval(hours => id % 240)
FROM generate_series(1, 3400) AS gs(id);

INSERT INTO access_roles (name, description, system_role)
VALUES ('owner', 'Full workspace control', true),
       ('admin', 'Operational and team administration', true),
       ('developer', 'Database and deployment access', false),
       ('analyst', 'Read-only data access', false),
       ('billing', 'Plans and invoices only', false);

INSERT INTO access_sessions (member_id, client_name, ip_address, created_at, expires_at)
SELECT (id % 3400) + 1,
       (ARRAY['NagaDB Console', 'CLI v2.4', 'VS Code Extension', 'Automation Worker'])[(id % 4) + 1],
       ('10.' || (id % 200) || '.' || (id % 250) || '.' || ((id % 250) + 1))::inet,
       now() - make_interval(hours => id % 168),
       now() + make_interval(days => id % 14)
FROM generate_series(1, 6800) AS gs(id);

CREATE INDEX members_org_status_idx ON members (organization_id, status);
CREATE INDEX access_sessions_member_created_idx ON access_sessions (member_id, created_at DESC);
ANALYZE;
