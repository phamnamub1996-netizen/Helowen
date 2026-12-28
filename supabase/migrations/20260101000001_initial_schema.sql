-- ============================================================================
-- Migration 000001: Initial Schema — VinClub
-- Tương ứng 1:1 với src/db/schema.ts (8 bảng quan hệ cốt lõi).
-- Ghi chú: dùng TIMESTAMPTZ để đồng bộ chuẩn UTC của Supabase PostgreSQL;
-- logic chốt lãi 09:00 được quy đổi tường minh theo múi giờ Asia/Ho_Chi_Minh.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. Hồ sơ hội viên VinClub (uid lưu mã định danh Auth dạng TEXT)
CREATE TABLE IF NOT EXISTS public.users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  display_name TEXT,
  member_code TEXT,
  phone TEXT,
  tier TEXT NOT NULL DEFAULT 'member'
    CHECK (tier IN ('member', 'gold', 'platinum', 'diamond')),
  available_balance BIGINT NOT NULL DEFAULT 0
    CHECK (available_balance >= 0),
  locked_project_balance BIGINT NOT NULL DEFAULT 0
    CHECK (locked_project_balance >= 0),
  total_profit_accumulated BIGINT NOT NULL DEFAULT 0
    CHECK (total_profit_accumulated >= 0),
  kyc_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (kyc_status IN ('unverified', 'pending', 'verified')),
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  last_active_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_tier ON public.users (tier);
CREATE INDEX IF NOT EXISTS idx_users_member_code ON public.users (member_code);

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Danh mục dự án đầu tư hệ sinh thái
CREATE TABLE IF NOT EXISTS public.investment_projects (
  id SERIAL PRIMARY KEY,
  project_key TEXT NOT NULL UNIQUE,
  brand TEXT NOT NULL,
  name TEXT NOT NULL,
  location TEXT,
  scale_text TEXT,
  subtitle TEXT,
  profit_rate_label TEXT,
  profit_rate_num NUMERIC(6, 2),
  duration_text TEXT,
  duration_minutes INTEGER,
  min_investment BIGINT NOT NULL DEFAULT 0
    CHECK (min_investment >= 0),
  max_investment BIGINT NOT NULL DEFAULT 0
    CHECK (max_investment >= 0),
  progress_percent INTEGER NOT NULL DEFAULT 0
    CHECK (progress_percent BETWEEN 0 AND 100),
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_investment_projects_brand
  ON public.investment_projects (brand);
CREATE INDEX IF NOT EXISTS idx_investment_projects_open_sort
  ON public.investment_projects (is_open, sort_order);

DROP TRIGGER IF EXISTS trg_investment_projects_updated_at ON public.investment_projects;
CREATE TRIGGER trg_investment_projects_updated_at
  BEFORE UPDATE ON public.investment_projects
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Hợp đồng đầu tư điện tử của hội viên
CREATE TABLE IF NOT EXISTS public.investment_contracts (
  id SERIAL PRIMARY KEY,
  contract_key TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_id INTEGER REFERENCES public.investment_projects(id) ON DELETE SET NULL,
  contract_code TEXT NOT NULL,
  reconciliation_code TEXT,
  brand TEXT NOT NULL,
  project_name TEXT NOT NULL,
  principal BIGINT NOT NULL CHECK (principal >= 0),
  expected_profit BIGINT NOT NULL DEFAULT 0 CHECK (expected_profit >= 0),
  profit_rate_str TEXT,
  duration_text TEXT,
  payment_method TEXT NOT NULL DEFAULT 'wallet'
    CHECK (payment_method IN ('vpoint', 'wallet', 'bank')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed')),
  signed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  maturity_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_investment_contracts_user_status
  ON public.investment_contracts (user_id, status);
CREATE INDEX IF NOT EXISTS idx_investment_contracts_project
  ON public.investment_contracts (project_id);

DROP TRIGGER IF EXISTS trg_investment_contracts_updated_at ON public.investment_contracts;
CREATE TRIGGER trg_investment_contracts_updated_at
  BEFORE UPDATE ON public.investment_contracts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Sổ cái giao dịch nạp / rút / trả lãi / đầu tư
CREATE TABLE IF NOT EXISTS public.transactions (
  id SERIAL PRIMARY KEY,
  tx_key TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  tx_code TEXT,
  kind TEXT NOT NULL
    CHECK (kind IN ('deposit', 'withdraw', 'interest', 'investment', 'other')),
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'completed', 'failed')),
  title TEXT NOT NULL,
  amount_vnd BIGINT NOT NULL,
  balance_after BIGINT,
  channel TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_created
  ON public.transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_kind_status
  ON public.transactions (kind, status);

DROP TRIGGER IF EXISTS trg_transactions_updated_at ON public.transactions;
CREATE TRIGGER trg_transactions_updated_at
  BEFORE UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Thông báo biến động số dư, mở vốn dự án & hệ thống
CREATE TABLE IF NOT EXISTS public.notifications (
  id SERIAL PRIMARY KEY,
  notif_key TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES public.users(id) ON DELETE CASCADE,
  target_scope TEXT NOT NULL DEFAULT 'user'
    CHECK (target_scope IN ('user', 'all')),
  type TEXT NOT NULL
    CHECK (type IN ('in', 'out', 'project', 'system')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  amount_text TEXT,
  balance_text TEXT,
  account_mask TEXT,
  project_name TEXT,
  badge_text TEXT,
  action_url TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_read
  ON public.notifications (user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_scope_created
  ON public.notifications (target_scope, created_at DESC);

-- 6. Chỉ mục tìm kiếm hợp nhất trang chủ
CREATE TABLE IF NOT EXISTS public.search_catalog_items (
  id SERIAL PRIMARY KEY,
  item_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL
    CHECK (category IN ('feature', 'project', 'news', 'utility')),
  project_id INTEGER REFERENCES public.investment_projects(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  keywords TEXT NOT NULL,
  search_normalized TEXT NOT NULL,
  action TEXT NOT NULL,
  target_brand TEXT,
  badge TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  sort_order INTEGER NOT NULL DEFAULT 100,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_catalog_category
  ON public.search_catalog_items (category);
CREATE INDEX IF NOT EXISTS idx_search_catalog_sort
  ON public.search_catalog_items (sort_order);
CREATE INDEX IF NOT EXISTS idx_search_catalog_project
  ON public.search_catalog_items (project_id);

DROP TRIGGER IF EXISTS trg_search_catalog_items_updated_at ON public.search_catalog_items;
CREATE TRIGGER trg_search_catalog_items_updated_at
  BEFORE UPDATE ON public.search_catalog_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Lịch sử tìm kiếm cá nhân theo từng hội viên
CREATE TABLE IF NOT EXISTS public.search_history (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  query TEXT NOT NULL,
  normalized_query TEXT NOT NULL,
  selected_item_key TEXT,
  selected_label TEXT,
  selected_action TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_search_history_user_created
  ON public.search_history (user_id, created_at DESC);

-- 8. Thống kê từ khóa tìm kiếm theo ngày
CREATE TABLE IF NOT EXISTS public.search_analytics_daily (
  id SERIAL PRIMARY KEY,
  stat_date TEXT NOT NULL, -- 'YYYY-MM-DD'
  normalized_query TEXT NOT NULL,
  display_query TEXT NOT NULL,
  search_count INTEGER NOT NULL DEFAULT 1 CHECK (search_count >= 0),
  click_count INTEGER NOT NULL DEFAULT 0 CHECK (click_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_search_analytics_date_query
  ON public.search_analytics_daily (stat_date, normalized_query);
CREATE INDEX IF NOT EXISTS idx_search_analytics_count
  ON public.search_analytics_daily (search_count DESC);

DROP TRIGGER IF EXISTS trg_search_analytics_daily_updated_at ON public.search_analytics_daily;
CREATE TRIGGER trg_search_analytics_daily_updated_at
  BEFORE UPDATE ON public.search_analytics_daily
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
