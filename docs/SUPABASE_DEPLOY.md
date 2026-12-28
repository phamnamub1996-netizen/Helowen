# Hướng dẫn Deploy Supabase Dashboard, Rà soát RLS & Rollback

Tài liệu này bao gồm: (1) ma trận **Row Level Security (RLS)** cho toàn bộ 17 bảng & 3 Storage buckets, (2) checklist triển khai từng bước lên **staging / production**, (3) thiết lập `pg_cron` khung **08:00–10:00 GMT+7**, và (4) quy trình đối soát / rollback an toàn.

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
| `public.interest_logs` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` | Khóa idempotency `{uid}_{YYYY-MM-DD}`, khung 08:00–10:00 GMT+7. |
| `public.ledger_entries` | Chủ sở hữu hoặc Admin | Chỉ `service_role`/RPC (trigger chặn `UPDATE`/`DELETE`) | Sổ cái bất biến (append-only). |
| `public.cskh_messages` | Chủ sở hữu hoặc Admin | Chủ sở hữu `INSERT` tin gửi đi; còn lại Admin | Hỗ trợ hội thoại CSKH 24/7. |
| `public.direct_messages` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` | Thông báo hộp thư trực tiếp. |
| `public.wheel_days` | Chủ sở hữu hoặc Admin | Chỉ Admin / `service_role` (Edge Function `wheel`) | Chống gian lận lượt quay phía client. |
| `public.admin_audit_logs` | Chỉ Admin / `service_role` | Chỉ `service_role`/RPC (trigger chặn `UPDATE`/`DELETE`) | Nhật ký kiểm toán bất biến. |
| `public.project_statuses` | Công khai | Chỉ Admin / `service_role` | Trạng thái mở/đóng vốn từng dự án. |
| `public.push_subscriptions` | Chủ sở hữu hoặc Admin | Chủ sở hữu `INSERT`/`DELETE` (hoặc Edge Function `push`) | Ràng buộc host push hợp lệ. |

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

### Bước 2: Đẩy Migrations & Seed
```bash
supabase login
supabase link --project-ref <PROJECT_REF>
supabase db push --dry-run   # Kiểm tra trước
supabase db push
psql "$SUPABASE_DB_URL" -f supabase/seed.sql
```

### Bước 3: Thiết lập Secrets cho Edge Functions
```bash
supabase secrets set ALLOWED_ORIGINS="https://your-domain.com"
supabase secrets set CRON_SECRET="<chuoi-bi-mat-ngau-nhien-toi-thieu-32-ky-tu>"
supabase secrets set VAPID_PUBLIC_KEY="<vapid-public-key>"
supabase secrets set VAPID_PRIVATE_KEY="<vapid-private-key>"
supabase secrets set VAPID_SUBJECT="mailto:admin@your-domain.com"
```
*(Không đặt `SERVICE_ROLE_KEY` vào biến `VITE_*` hoặc GitHub mã nguồn.)*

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

### Bước 5: Cấu hình Auth & quyền Admin
1. Bật Email/Password (và OAuth nếu cần) trong **Authentication → Providers**.
2. Gán quyền Admin qua `raw_app_meta_data` (server-controlled, không dùng `user_metadata`):
```sql
UPDATE auth.users
SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
WHERE email = 'admin@your-domain.com';
```
3. Với tài khoản cũ từ Firebase Auth: nhập user vào `auth.users` rồi ánh xạ `public.users.auth_user_id = auth.users.id` và giữ `public.users.legacy_firebase_uid` để đối soát.

### Bước 6: Lên lịch `pg_cron` cho `daily-interest` (08:00–10:00 GMT+7)
1. **Xác nhận đã dừng hẳn `server.mjs` cũ** (chỉ giữ bản lưu tại `legacy/firebase-node/`).
2. Khung `08:00–10:00` GMT+7 tương ứng **`01:00–03:00` UTC**. Tạo lịch gọi mỗi 5 phút (`*/5 1-3 * * *` UTC) qua `pg_net` + Supabase Vault (không hardcode `CRON_SECRET` trong SQL file commit lên Git):
```sql
-- Chạy 1 lần trong SQL Editor sau khi đã lưu vault secrets `project_url` và `cron_secret`
SELECT cron.schedule(
  'vinclub-daily-interest-window',
  '*/5 1-3 * * *',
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
3. Edge Function tự tính slot ngẫu nhiên (SHA-256 theo `uid + dateKey`) trong 120 phút `[08:00, 10:00)` GMT+7 và gọi `settle_daily_interest_user` idempotent 1 lần/ngày/user.

### Bước 7: Đối soát bảo mật & sổ cái
- Vào **Database → Advisors → Security**: xác nhận 0 cảnh báo bảng tắt RLS.
- Chạy định kỳ: `SELECT * FROM public.verify_ledger_integrity();` (kỳ vọng 0 dòng lệch).
- Kiểm tra `admin_audit_logs` sau mỗi thao tác xóa user / duyệt giao dịch / duyệt KYC.

### Bước 8: Chính sách Rollback an toàn (7–14 ngày)
- **Database**: mọi thay đổi schema mới dùng migration forward-only (expand → migrate → contract). Luôn bật PITR / Daily Backups trước khi deploy production.
- **Ứng dụng**: trong 7–14 ngày đầu sau cutover, bản mã cũ được bảo toàn tại `legacy/firebase-node/`. Chỉ xóa hẳn `legacy/firebase-node/` sau khi đối soát xong `verify_ledger_integrity()` và không còn user đăng nhập bằng đường cũ.
