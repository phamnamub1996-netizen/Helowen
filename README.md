# VinClub — Ứng dụng Hội viên & Hệ sinh thái Đặc quyền (React + Vite + Supabase)

Ứng dụng hội viên VinClub (React 19 + TypeScript + Tailwind CSS + Vite SPA) kết nối trực tiếp với **Supabase** (`@supabase/supabase-js`) cho Xác thực (Email/Mật khẩu, Quên mật khẩu, Google OAuth PKCE), cơ sở dữ liệu PostgreSQL + Row Level Security (RLS), Realtime, Storage và Edge Functions.

## Cấu trúc chính

- `src/lib/supabase.ts` — Singleton client Supabase cho Vite SPA, chỉ đọc `VITE_SUPABASE_URL` và `VITE_SUPABASE_PUBLISHABLE_KEY`, kèm `verifyAndRefreshSession()` (`getClaims()` / `getUser()`).
- `src/lib/supabaseAuth.ts` & `src/lib/supabaseData.ts` — Đăng nhập, đăng ký, quên/đặt lại mật khẩu, Google OAuth callback (`/auth/callback`), đồng bộ hồ sơ hội viên, giao dịch ví và đặc quyền hạng thẻ.
- `supabase/migrations/` — 8 SQL migrations đánh số thứ tự (`000001`–`000008`), bao gồm 19 bảng có bật RLS, trigger tự tạo hồ sơ khi đăng ký, views `profiles` & `wallet_transactions`, bảng `memberships` & `privileges`, sổ cái bất biến và RPC nguyên tử.
- `supabase/sql/supabase_sql_editor_bootstrap.sql` — Script SQL rút gọn có thể dán chạy trực tiếp trên **Supabase SQL Editor**.
- `supabase/functions/` — 6 Edge Functions Deno (`health`, `search`, `daily-interest`, `admin-ops`, `wheel`, `push`).
- `supabase/migrations/20261230132000_daily_interest_0900_cutoff.sql` — database kiểm tra cutoff 09:00 GMT+7, chống sửa/xóa nhật ký lãi.
- `vercel.json` & `public/_redirects` — Cấu hình auto-deploy SPA cho Vercel và Cloudflare Pages.

## 1. Cài đặt & chạy local

```bash
npm install
cp .env.example .env.local
```

Mở `.env.local` (file này đã nằm trong `.gitignore`, **không bao giờ commit lên GitHub**) và điền thông tin project Supabase của bạn:

```env
# Frontend (Vite SPA — chỉ dùng 2 biến public)
VITE_SUPABASE_URL=https://<PROJECT_REF>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<YOUR_SUPABASE_PUBLISHABLE_KEY>

# Phía máy chủ / Migration CLI (KHÔNG đặt tiền tố VITE_, không lộ ra bundle frontend)
# Session Pooler (tương thích IPv4; URL-encode mật khẩu nếu có ký tự đặc biệt)
DATABASE_URL=postgresql://postgres.<PROJECT_REF>:<URL_ENCODED_DB_PASSWORD>@aws-1-<REGION>.pooler.supabase.com:5432/postgres
```

Chạy ứng dụng & kiểm tra build:

```bash
npm run dev        # Mở ứng dụng tại http://localhost:3000
npm run typecheck  # Kiểm tra kiểu TypeScript
npm test           # Kiểm tra cấu trúc Supabase, RLS và sổ cái
npm run build      # Đóng gói production vào dist/
```

### Widget chat hỗ trợ (tùy chọn)

Đặt các biến sau trong `.env.local` hoặc phần Environment Variables của Vercel, rồi build/deploy lại:

- Crisp: `VITE_CHAT_PROVIDER=crisp`, `VITE_CHAT_WIDGET_ID=<CRISP_WEBSITE_ID>`.
- Tawk.to: `VITE_CHAT_PROVIDER=tawk`, `VITE_CHAT_WIDGET_ID=<PROPERTY_ID>/<WIDGET_ID>`.
- Không dùng widget: `VITE_CHAT_PROVIDER=none` (mặc định).

Widget gửi tên, email và hạng của hội viên đã đăng nhập cho nhà cung cấp được chọn. Kiểm tra chính sách quyền riêng tư và cấu hình của nhà cung cấp trước khi bật; Tawk.to có thể yêu cầu cấu hình Secure Mode và xác thực bổ sung để cập nhật tên/email. Lỗi cập nhật được ghi vào console. Widget bị ẩn khi rời giao diện hội viên; SDK bên thứ ba vẫn được giữ trên trang để tránh tải trùng khi quay lại.

Việc gắn thuộc tính không xác thực danh tính với nhà cung cấp. Đặc biệt, API `logout` của Tawk.to dành cho phiên đăng nhập Tawk.to, nên tích hợp này không bảo đảm tách lịch sử trò chuyện khi nhiều tài khoản dùng chung trình duyệt; cần cấu hình tích hợp đăng nhập xác thực phía máy chủ trước khi sử dụng cho hỗ trợ có thông tin nhạy cảm.

Khi chưa cấu hình Supabase, ứng dụng không khởi tạo client Supabase; các chức năng cần kết nối vẫn không khả dụng cho đến khi điền URL và publishable key.

## 2. Tạo bảng SQL & RLS trên Supabase PostgreSQL

### Cách A (Khuyến nghị — Supabase CLI, đầy đủ 8 migrations + Edge Functions)
```bash
supabase login
supabase link --project-ref <PROJECT_REF>
supabase db push --dry-run
supabase db push
```

### Cách B (Trực tiếp qua `DATABASE_URL` bằng Node CLI — tự bật TLS cho `*.supabase.co`)
Sau khi đặt `DATABASE_URL` trong `.env.local` (hoặc biến môi trường shell):
```bash
npm run db:check             # Kiểm tra kết nối PostgreSQL & danh sách 19 bảng public
npm run db:migrate:supabase  # Chạy tuần tự 8 file supabase/migrations/*.sql trong transaction
npm run db:seed:supabase     # (Tùy chọn) Chạy kèm supabase/seed.sql sau migration
```
*(Nếu môi trường yêu cầu xác thực CA riêng của Supabase, tải chứng chỉ root CA từ Dashboard và truyền qua `PGSSLROOTCERT`.)*

### Cách C (Nhanh — Supabase SQL Editor)
Mở **Supabase Dashboard → SQL Editor → New query**, dán nội dung file `supabase/sql/supabase_sql_editor_bootstrap.sql` (hoặc chạy lần lượt `supabase/migrations/20260101000001..000008_*.sql`) rồi nhấn **Run**.

## 3. Cấu hình Auth & Google OAuth trên Supabase Dashboard

Vào **Authentication → URL Configuration**:
- **Site URL**: `https://<ten-mien-cua-ban>` (local: `http://localhost:3000`)
- **Redirect URLs**: thêm đầy đủ:
  - `http://localhost:3000/auth/callback`
  - `http://localhost:3000/auth/reset-password`
  - `https://<ten-mien-cua-ban>/auth/callback`
  - `https://<ten-mien-cua-ban>/auth/reset-password`

Để bật **Tiếp tục với Google**:
1. Tạo OAuth 2.0 Client ID trên Google Cloud Console với Authorized Redirect URI: `https://<PROJECT_REF>.supabase.co/auth/v1/callback`.
2. Vào **Supabase Dashboard → Authentication → Providers → Google**, bật provider và dán Client ID + Client Secret.

## 4. Đẩy mã nguồn lên GitHub

```bash
git init
git add .
git status   # Đảm bảo .env.local không xuất hiện trong danh sách staged
git commit -m "chore: integrate Supabase SSR, auth flows, and SQL schema"
git branch -M main
git remote add origin https://github.com/<tai-khoan>/<ten-repo>.git
git push -u origin main
```

## 5. Deploy Frontend tự động khi push nhánh `main`

Supabase quản lý Database, Auth, Storage và Edge Functions; giao diện web được host riêng qua **Vercel** hoặc **Cloudflare Pages** (tự động build mỗi khi push lên `main`):

- **Vercel**: Import repo từ GitHub → Framework `Vite` → Build command `npm run build`, Output `dist` (đã có sẵn `vercel.json`) → thêm Environment Variables `VITE_SUPABASE_URL` và `VITE_SUPABASE_PUBLISHABLE_KEY` → Deploy.
- **Cloudflare Pages**: Connect GitHub repo → Build command `npm run build`, Build output `dist` (đã có sẵn `public/_redirects`) → thêm 2 biến môi trường trên → Deploy.

Xem hướng dẫn đầy đủ về RLS, Edge Functions, phân quyền Admin và `pg_cron` tại [docs/SUPABASE_DEPLOY.md](docs/SUPABASE_DEPLOY.md).
