# VinClub (Helowen) — Supabase Single Source of Truth

Ứng dụng mobile-first VinClub (React 19 + TypeScript + Tailwind CSS + Vite) đã được tái cấu trúc để đặt **Supabase** (PostgreSQL + Auth + RLS + Storage + Edge Functions + `pg_cron`) làm nguồn sự thật duy nhất (Single Source of Truth), sẵn sàng lưu trữ trên **GitHub** và triển khai production. Phần `server.mjs` + Firestore cũ được cô lập vào `legacy/firebase-node/` để giữ đường rollback an toàn trong giai đoạn đối soát 7–14 ngày.

## Cấu trúc thư mục

- `src/` — Mã nguồn frontend (React + TS) kết nối Supabase qua `src/lib/supabase.ts`, `src/lib/supabaseAuth.ts`, `src/lib/supabaseData.ts`, `src/lib/serverOpsApi.ts`, `src/lib/cloudSearchApi.ts`, `src/lib/pwaPush.ts`.
- `supabase/` — Cấu trúc chuẩn Supabase CLI:
  - `config.toml` — Cấu hình local stack & từng Edge Function (`verify_jwt`).
  - `migrations/` — 6 SQL migrations đánh số thứ tự (`000001`–`000006`): schema đầy đủ 17 bảng, RLS, ledger bất biến, RPC giao dịch nguyên tử (`FOR UPDATE`, bao gồm vòng quay may mắn & hợp đồng đầu tư), và Storage private buckets.
  - `seed.sql` — Dữ liệu khởi tạo idempotent (11 dự án đầu tư + 21 mục tìm kiếm).
  - `functions/` — 6 Edge Functions Deno (`health`, `search`, `daily-interest`, `admin-ops`, `wheel`, `push`) kèm `deno.json`.
- `legacy/firebase-node/` — Lưu trữ riêng `server.mjs`, `firestore.rules`, `src/server/`, `src/middleware/`, `src/lib/firebase-admin.ts` (không còn chạy song song trên nhánh chính).
- `docs/` — Tài liệu [kiến trúc](docs/ARCHITECTURE.md) và [hướng dẫn deploy Supabase](docs/SUPABASE_DEPLOY.md).
- `tests/` — Kiểm thử cấu trúc Supabase, RLS, ranh giới secret và bất biến sổ cái (`supabase-structure.test.ts`, `ledger-rules.test.ts`).
- `.github/workflows/` — CI/CD GitHub Actions (`build-check.yml`, `supabase-ci.yml`, `deploy-cloud-run.yml`).

## 1. Cài đặt & kiểm tra local

```bash
cp .env.example .env
npm install
npm run dev        # Phát triển frontend bằng Vite trên cổng 3000
npm run typecheck  # Kiểm tra kiểu TypeScript
npm run test       # Chạy kiểm thử cấu trúc, RLS & quy tắc ledger
npm run build      # Đóng gói production vào dist/
```

## 2. Chạy local với Supabase CLI

```bash
# Yêu cầu Docker Desktop & Supabase CLI
supabase start               # Khởi động Postgres, Auth, Storage, Studio (http://127.0.0.1:54323)
supabase db reset            # Chạy lại 6 migrations + seed.sql từ đầu
supabase functions serve     # Chạy thử 6 Edge Functions ở local
```

## 3. Push migrations & deploy Edge Functions

```bash
supabase login
supabase link --project-ref <YOUR_PROJECT_REF>
supabase db push

# Đặt secrets phía server (không bao giờ hardcode trong code)
supabase secrets set ALLOWED_ORIGINS="https://your-domain.com"
supabase secrets set CRON_SECRET="<chuoi-bi-mat-32-ky-tu-tro-len>"
supabase secrets set VAPID_PUBLIC_KEY="<vapid-public-key>"
supabase secrets set VAPID_PRIVATE_KEY="<vapid-private-key>"
supabase secrets set VAPID_SUBJECT="mailto:admin@your-domain.com"

# Deploy toàn bộ 6 Edge Functions
supabase functions deploy health
supabase functions deploy search
supabase functions deploy daily-interest
supabase functions deploy admin-ops
supabase functions deploy wheel
supabase functions deploy push
```

Chi tiết rà soát **Row Level Security (RLS)**, Storage buckets, lịch `pg_cron` (khung giờ ngẫu nhiên **08:00–10:00 GMT+7**), đối soát sổ cái `verify_ledger_integrity()` và kế hoạch rollback 7–14 ngày xem tại [docs/SUPABASE_DEPLOY.md](docs/SUPABASE_DEPLOY.md).

## 4. Kết nối GitHub & CI/CD

1. Push mã nguồn lên GitHub nhánh `main` (`.gitignore` đã chặn `node_modules`, `.env*`, `supabase/.temp/`, `dist/`).
2. Vào **GitHub → Settings → Secrets and variables → Actions**, cấu hình:
   - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_MAPS_API_KEY`
   - (Tùy chọn) `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF` để bật `supabase db push --dry-run` trên PR.
3. Workflow `.github/workflows/supabase-ci.yml` tự động chạy `typecheck`, `npm test`, lint `legacy/firebase-node/firestore.rules`, `deno check` cho cả 6 Edge Functions và kiểm tra thứ tự SQL migrations.
