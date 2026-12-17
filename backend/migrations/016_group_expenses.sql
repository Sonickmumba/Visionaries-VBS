ALTER TYPE ledger_transaction_type ADD VALUE IF NOT EXISTS 'GROUP_EXPENSE';
ALTER TYPE ledger_account_type ADD VALUE IF NOT EXISTS 'GROUP_EXPENSE';

CREATE TABLE expense_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX expense_category_name ON expense_categories(lower(name));
INSERT INTO expense_categories(name) VALUES ('Bank charges'), ('Mobile money charges'),
  ('Transaction fees'), ('Communication and data'), ('Administration'),
  ('Professional services'), ('Meeting expenses'), ('Other expenses');

CREATE TABLE expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES cycles(id),
  cycle_month_id uuid NOT NULL REFERENCES cycle_months(id),
  category_id uuid NOT NULL REFERENCES expense_categories(id),
  category_name text NOT NULL,
  expense_date date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  description text NOT NULL,
  payment_method text NOT NULL CHECK (payment_method IN ('BANK','MOBILE_MONEY','CASH')),
  reference text NOT NULL,
  notes text,
  status text NOT NULL CHECK (status IN ('DRAFT','PENDING','POSTED','REJECTED','REVERSED')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  rejection_reason text,
  ledger_transaction_id uuid UNIQUE REFERENCES ledger_transactions(id),
  reversal_id uuid UNIQUE REFERENCES ledger_transactions(id),
  CHECK ((status IN ('POSTED','REVERSED')) = (ledger_transaction_id IS NOT NULL)),
  CHECK ((status='REVERSED') = (reversal_id IS NOT NULL)),
  CHECK ((status='REJECTED') = (rejection_reason IS NOT NULL)),
  CHECK ((status IN ('POSTED','REJECTED','REVERSED')) = (decided_by IS NOT NULL))
);
CREATE UNIQUE INDEX expense_reference ON expenses(cycle_id,lower(reference))
  WHERE status IN ('PENDING','POSTED');
CREATE INDEX expenses_month_order ON expenses(cycle_month_id, created_at DESC, id DESC);
CREATE INDEX expenses_month_status ON expenses(cycle_month_id, status, created_at DESC, id DESC);
CREATE TRIGGER guard_month BEFORE INSERT OR UPDATE ON expenses
  FOR EACH ROW EXECUTE FUNCTION protect_month_write();
