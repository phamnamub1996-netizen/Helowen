# Hướng dẫn Deploy Supabase Dashboard, Rà soát RLS & Rollback

Tài liệu này bao gồm: (1) ma trận **Row Level Security (RLS)** cho toàn bộ 17 bảng & 3 Storage buckets, (2) checklist triển khai từng bước lên **staging / production**, (3) thiết lập `pg_cron` lúc **09:00 GMT+7**, và (4) quy trình đối soát / rollback an toàn.

## 1. Bảng rà soát Row Level Security (RLS)

Tất cả 17 bảng đều đã bật `ENABLE ROW LEVEL SECURITY` trong `supabase/migrations/20260101000002_enable_rls_and_policies.sql` và `20260101000003_full_domain_tables.sql`:

| Bảng | `SELECT` | `INSERT` / `UPDATE` / `DELETE` | Ghi chú bảo mật |
| --- | --- | --- | --- |
| `public.users` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` | Chặn client tự sửa `available_balance`, `tier`, `kyc_status`, `account_locked`. |
| `public.investment_projects` | Công khai (`is_open = TRUE`); Admin xem hết | Chỉ Admin / `service_role` | Seed 11 dự án; ràng buộc CHECK 4 thương hiệu chuẩn. |
| `public.investment_contracts` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` | Mặc định `payment_method = 'wallet'`. |
| `public.transactions` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` | Trạng thái `pending -> reviewing -> verified \| rejected`, unique partial index `receipt_sha256`. |
| `public.notifications` | Cá nhân, broadcast (`target_scope = 'all'`), hoặc Admin | Chỉ Admin / `service_role` | Đánh dấu đã đọc qua RPC `public.mark_notification_read()`. |
| `public.search_catalog_items` | Công khai (`anon`, `authenticated`) | Chỉ Admin / `service_role` | Seed 21 mục từ `src/db/search.ts`. |
| `public.search_history` | Chủ sở hữu hoặc Admin | Chủ sở hữu `INSERT`/`DELETE`; `UPDATE` chỉ Admin | Chặn đọc chéo lịch sử giữa hội viên. |
| `public.search_analytics_daily` | Chỉ Admin / `service_role` | Chỉ Admin / `service_role` | Thống kê nội bộ. |
| `public.qr_sessions` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` (hoặc RPC `create_qr_session`) | Hết hạn sau 10 phút. |
| `public.interest_logs` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role`; DB trigger chặn `UPDATE`/`DELETE` | Khóa idempotency `{uid}_{YYYY-MM-DD}`; DB từ chối ghi trước 09:00 hoặc lệch ngày Việt Nam. |
| `public.ledger_entries` | Chủ sở hữu hoặc Admin | Chỉ `service_role`/RPC (trigger chặn `UPDATE`/`DELETE`) | Sổ cái bất biến (append-only). |
| `public.cskh_messages` | Chủ sở hữu hoặc Admin | Chủ sở hữu `INSERT` tin gửi đi; còn lại Admin | Hỗ trợ hội thoại CSKH 24/7. |
| `public.direct_messages` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` | Thông báo hộp thư trực tiếp. |
| `public.wheel_days` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` (Edge Function `wheel`) | Chống gian lận lượt quay phía client. |
| `public.admin_audit_logs` | Chỉ Admin / `service_role` | Chỉ `service_role`/RPC (trigger chặn `UPDATE`/`DELETE`) | Nhật ký kiểm toán bất biến. |
| `public.project_statuses` | Công khai | Chỉ Admin / `service_role` | Trạng thái mở/đóng vốn từng dự án. |
| `public.push_subscriptions` | Chủ sở hữu hoặc Admin | Chủ sở hữu `INSERT`/`DELETE` (hoặc Edge Function `push`) | Ràng buộc host push hợp lệ. |
| `public.memberships` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` (hoặc trigger đồng bộ từ `users`) | Thông tin mã thẻ, hạng thẻ và trạng thái hội viên. |
| `public.privileges` | Công khai (`is_active = TRUE`); Admin xem hết | Chỉ Admin / `service_role` | Danh mục đặc quyền theo 4 hạng thẻ (Member → Diamond). |

*(Các view `public.profiles` và `public.wallet_transactions` dùng `WITH (security_invoker = true)` nên luôn áp dụng nguyên vẹn RLS của bảng gốc `users`, `memberships`, `transactions`.)*

### Storage private buckets (`20260101000005_storage_buckets_rls.sql`)
- `receipts` (private, tối đa 5MB, chỉ image MIME) — biên lai nạp tiền.
- `kyc-docs` (private, tối đa 5MB, chỉ image MIME) — giấy tờ KYC.
- `cskh-attachments` (private, tối đa 5MB, chỉ image MIME) — tệp đính kèm CSKH.
- Đường dẫn chuẩn `<auth.uid()>/...`: chỉ chủ sở hữu hoặc Admin mới đọc/tải.

## 2. Checklist triển khai từng bước (Staging trước → Production sau)

### Bước 1: Tạo tách biệt 2 dự án Supabase
- `vinclub-staging`: dùng kiểm tra migration, Edge Functions, RLS và test dòng tiền giả lập.
- `vinclub-production`: chỉ push migration đã qua PR CI + test thành công trên staging.
- Chọn Region `Southeast Asia (Singapore)`.

### Bước 2: Đẩy Migrations & Seed (Supabase CLI, `DATABASE_URL` CLI, hoặc SQL Editor)
**Cách 1 — Supabase CLI (khuyến nghị production):**
```bash
supabase login
supabase link --project-ref <PROJECT_REF>
supabase db push --dry-run   # Kiểm tra trước
supabase db push
psql "$DATABASE_URL" -f supabase/seed.sql
```

**Cách 2 — Chạy trực tiếp qua `DATABASE_URL` (chỉ đặt trong `.env.local` / CI Secrets, tuyệt đối không đặt tiền tố `VITE_`):**
*(Khuyên dùng chuỗi **Session Pooler** cổng `5432` dạng `postgresql://postgres.<PROJECT_REF>:<URL_ENCODED_PASSWORD>@aws-1-<REGION>.pooler.supabase.com:5432/postgres` để chạy ổn định trên mạng IPv4; nhớ mã hóa phần trăm nếu mật khẩu có ký tự đặc biệt.)*
```bash
npm run db:check             # Kiểm tra kết nối TLS tới Supabase PostgreSQL và trạng thái 19 bảng
npm run db:migrate:supabase  # Chạy tuần tự 8 file supabase/migrations/*.sql trong transaction
npm run db:seed:supabase     # (Tùy chọn) Chạy thêm supabase/seed.sql
```

**Cách 3 — Supabase SQL Editor:**
*(Nếu muốn triển khai nhanh các bảng cốt lõi `users`/`memberships`/`transactions`/`privileges` trên Dashboard, dán chạy file `supabase/sql/supabase_sql_editor_bootstrap.sql` — hoặc lần lượt 8 file trong `supabase/migrations/` — trong **SQL Editor**.)*

### Bước 3: Thiết lập Secrets cho Edge Functions
```bash
supabase secrets set ALLOWED_ORIGINS="https://your-domain.com"
supabase secrets set CRON_SECRET="<chuoi-bi-mat-ngau-nhien-toi-thieu-32-ky-tu>"
supabase secrets set VAPID_PUBLIC_KEY="<vapid-public-key>"
supabase secrets set VAPID_PRIVATE_KEY="<vapid-private-key>"
supabase secrets set VAPID_SUBJECT="mailto:admin@your-domain.com"
```
*(Không đặt `SERVICE_ROLE_KEY` vào biến `VITE_*` hoặc GitHub mã nguồn.)*
Để `pg_cron` gọi Edge Function, thêm hai secrets tương ứng trong **Database → Vault** với tên chính xác `project_url` (`https://<PROJECT_REF>.supabase.co`) và `cron_secret` (cùng giá trị `CRON_SECRET` phía trên). Thực hiện qua Vault UI, không ghi giá trị bí mật vào migration hoặc Git.

### Bước 4: Deploy toàn bộ 6 Edge Functions
```bash
supabase functions deploy health
supabase functions deploy search
supabase functions deploy daily-interest
supabase functions deploy admin-ops
supabase functions deploy wheel
supabase functions deploy push
```
Kiểm tra nhanh:
```bash
curl -i "https://<PROJECT_REF>.supabase.co/functions/v1/health"
```

### Bước 5: Cấu hình Auth, Google OAuth & quyền Admin
1. Trong **Authentication → URL Configuration**:
   - **Site URL**: `https://your-domain.com`
   - **Redirect URLs**:
     - `https://your-domain.com/auth/callback`
     - `https://your-domain.com/auth/reset-password`
     - `http://localhost:3000/auth/callback`
     - `http://localhost:3000/auth/reset-password`
2. Trong **Authentication → Providers**: bật **Email** và **Google** (Redirect URI trên Google Cloud Console: `https://<PROJECT_REF>.supabase.co/auth/v1/callback`).
3. Gán quyền Admin qua `raw_app_meta_data` (server-controlled, không dùng `user_metadata`):
```sql
UPDATE auth.users
SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
WHERE email = 'admin@your-domain.com';
```

### Bước 5b: Deploy Frontend tự động từ GitHub (Vercel / Cloudflare Pages)
Vì Supabase không host trực tiếp ứng dụng web, kết nối repository GitHub với **Vercel** (đã có `vercel.json`) hoặc **Cloudflare Pages** (đã có `public/_redirects`):
- Nhánh production: `main`
- Build command: `npm run build` · Output directory: `dist`
- Biến môi trường trên Hosting:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_PUBLISHABLE_KEY`
  - `VITE_GOOGLE_MAPS_API_KEY` (tùy chọn)

### Bước 6: Lên lịch `pg_cron` cho `daily-interest` (09:00 GMT+7)
1. **Xác nhận đã dừng hẳn `server.mjs` cũ** (chỉ giữ bản lưu tại `legacy/firebase-node/`).
2. **09:00 giờ Việt Nam (Asia/Ho_Chi_Minh) = 02:00 UTC**. Trước khi push migration, lưu `project_url` và `cron_secret` vào Supabase Vault. Migration `20261230132000_daily_interest_0900_cutoff.sql` tự tạo lịch bắt đầu lúc `09:00`, sau đó thử lại mỗi 5 phút đến `09:55` để khôi phục lỗi tạm thời; database chống ghi trùng. Lịch cũ `vinclub-daily-interest-window` được thay thế. Nếu secrets được thêm sau migration, chạy SQL sau:
```sql
-- Chạy 1 lần trong SQL Editor sau khi đã lưu vault secrets `project_url` và `cron_secret`.
SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname IN ('vinclub-daily-interest-window', 'vinclub-daily-interest-0900');

SELECT cron.schedule(
  'vinclub-daily-interest-0900',
  '*/5 2 * * *',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/daily-interest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
```
3. Edge Function từ chối yêu cầu trước 09:00. Migration `20261230132000_daily_interest_0900_cutoff.sql` còn kiểm tra ngày/giờ bằng `clock_timestamp()` trong PostgreSQL, ghi mốc dự kiến 09:00 GMT+7, và chặn sửa/xóa nhật ký lãi. RPC `settle_daily_interest_user` tiếp tục khóa hàng người dùng, kiểm tra công tắc lãi, lấy hạng đã khóa hoặc tính theo số dư, rồi cập nhật giao dịch/số dư/sổ cái nguyên tử, tối đa một lần mỗi ngày.
4. Cron là bộ kích hoạt, không phải cam kết thời gian chạy chính xác đến từng giây. Nếu Supabase gặp sự cố lúc 09:00, các lần chạy lại đến 09:55 chỉ cộng lãi một lần theo giờ máy chủ; xem `cron.job_run_details` và đối soát `interest_logs`/`ledger_entries` sau sự cố.

### Bước 7: Đối soát bảo mật & sổ cái
- Vào **Database → Advisors → Security**: xác nhận 0 cảnh báo bảng tắt RLS.
- Chạy định kỳ: `SELECT * FROM public.verify_ledger_integrity();` (kỳ vọng 0 dòng lệch).
- Kiểm tra `admin_audit_logs` sau mỗi thao tác xóa user / duyệt giao dịch / duyệt KYC.

### Bước 8: Chính sách Rollback an toàn (7–14 ngày)
- **Database**: mọi thay đổi schema mới dùng migration forward-only (expand → migrate → contract). Luôn bật PITR / Daily Backups trước khi deploy production.
- **Ứng dụng**: trong 7–14 ngày đầu sau cutover, bản mã cũ được bảo toàn tại `legacy/firebase-node/`. Chỉ xóa hẳn `legacy/firebase-node/` sau khi đối soát xong `verify_ledger_integrity()` và không còn user đăng nhập bằng đường cũ.
