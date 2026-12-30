# Kiến trúc Dự án — VinClub (Supabase Single Source of Truth)

Tài liệu này mô tả kiến trúc sau khi chuyển đổi toàn bộ backend sang **Supabase** (PostgreSQL + Auth + RLS + Storage + Edge Functions + `pg_cron`) để tránh xung đột dữ liệu, cron kép và phân quyền song song với lớp `server.mjs` + Firestore cũ.

## 1. Cấu trúc thư mục

```text
.
├── src/                         # Frontend (React 19 + TS + Tailwind)
│   ├── components/              # Giao diện hội viên & Admin Portal v2 (QR Studio, CSKH, thẻ 3D...)
│   ├── hooks/                   # Hook giao diện & đồng bộ realtime
│   ├── services/                # Nghiệp vụ thuần (computeDailyInterest, hợp đồng, lịch sử)
│   ├── lib/
│   │   ├── supabase.ts          # Singleton Supabase client (chỉ dùng VITE_SUPABASE_ANON_KEY)
│   │   ├── supabaseAuth.ts      # Đăng nhập/đăng ký Supabase Auth & kiểm tra app_metadata.role
│   │   ├── supabaseData.ts      # RPC QR 10 phút, hợp đồng atomic, Storage signed URL, CSKH
│   │   ├── serverOpsApi.ts      # Gọi Edge Functions /wheel/* và /admin-ops/*
│   │   ├── cloudSearchApi.ts    # Gọi Edge Function /search (+ /history, /sync)
│   │   └── pwaPush.ts           # Gọi Edge Function /push/* + Web Push Service Worker
│   ├── firebase.ts              # Shim chuyển tiếp đọc env tùy chọn (không chứa secret, không crash)
│   └── db/                      # Schema Drizzle tham chiếu (đồng bộ migration 000001–000006)
├── supabase/                    # Nguồn sự thật duy nhất (SSOT)
│   ├── config.toml              # Cấu hình local stack & verify_jwt cho 6 Edge Functions
│   ├── migrations/              # 6 SQL migrations đánh số thứ tự (000001 -> 000006)
│   ├── seed.sql                 # 11 dự án đầu tư + 21 mục tìm kiếm (idempotent)
│   └── functions/               # 6 Deno Edge Functions
│       ├── deno.json
│       ├── _shared/             # CORS allowlist & xác thực JWT / CRON_SECRET
│       ├── health/              # GET /health (verify_jwt = false)
│       ├── search/              # GET /search, GET/POST/DELETE /history, POST /sync (admin)
│       ├── daily-interest/      # POST /daily-interest (CRON_SECRET / Admin, cutoff 09:00 GMT+7)
│       ├── admin-ops/           # Xóa user Auth+DB cascade, duyệt giao dịch, KYC, hạng thẻ
│       ├── wheel/               # Vòng quay may mắn atomic qua RPC wheel_*_atomic
│       └── push/                # Lưu/xóa subscription, trả VAPID public key, gửi /send & /test
├── legacy/firebase-node/        # Cô lập code cũ phục vụ rollback 7–14 ngày (KHÔNG chạy song song)
│   ├── server.mjs
│   ├── firestore.rules
│   ├── firestore.indexes.json
│   ├── firestore.rules.test.ts
│   ├── firebase-blueprint.json
│   ├── firebase-applet-config.json
│   ├── .firebaserc
│   └── src/{server,middleware,lib/firebase-admin.ts}
├── docs/                        # Tài liệu kiến trúc & hướng dẫn triển khai
├── tests/
│   ├── supabase-structure.test.ts
│   └── ledger-rules.test.ts
└── .github/workflows/
    ├── build-check.yml          # Typecheck + build Vite + kiểm tra dist/
    ├── deploy-cloud-run.yml     # Workflow cũ (giữ nguyên)
    └── supabase-ci.yml          # Typecheck + tests + Deno check 6 functions + migration check
```

## 2. Phân tách trách nhiệm & quy tắc nghiệp vụ đã chốt

| Thành phần | Vị trí | Quy tắc hiện hành |
| --- | --- | --- |
| **11 mã dự án & thương hiệu chuẩn** | `supabase/seed.sql`, `investment_projects` | Giữ nguyên 11 mã dự án & CHECK `('Vinhomes', 'VinFast', 'Vinpearl', 'Quỹ VinGroup')`. |
| **21 mục tìm kiếm hợp nhất** | `supabase/seed.sql`, `supabase/functions/search/` | Hỗ trợ `feature:*`, `utility:*`, `news:*`, lịch sử cá nhân & `POST /search/sync` (chỉ Admin). |
| **QR Studio** (quét / tạo / VietQR, hiệu lực 10 phút) | `src/components/admin-v2/QrStudioView.tsx`, RPC `create_qr_session` / `submit_deposit_with_qr` | Giữ nguyên giao diện & lưu ý 10 phút; phía DB chặn QR hết hạn và chống trùng `receipt_sha256`. |
| **CSKH 24/7** | `src/components/CskhPage.tsx`, `cskh_messages` | Giữ nguyên ảnh đại diện `cskh_support_avatar_1798406948122.jpg` và trạng thái `Trực tuyến 24/7`. |
| **Chốt lãi hàng ngày (SSOT)** | `supabase/functions/daily-interest/` + RPC `settle_daily_interest_user` | Cron chạy lúc **09:00 GMT+7**; database xác thực ngày/giờ theo đồng hồ máy chủ, kiểm tra bật lãi/hạng và ghi sổ nguyên tử; idempotency `{uid}_{YYYY-MM-DD}`. Lãi/sổ cái bất biến; client không được tự ghi. |
| **Thanh toán hợp đồng** | `investment_contracts` | Mặc định `payment_method = 'wallet'`. |
| **Xóa người dùng đồng bộ** | `supabase/functions/admin-ops/` + RPC `admin_delete_user_cascade` | Xóa đồng bộ **Supabase Auth + DB cascade** (nếu user đã có `ledger_entries` bất biến thì anonymize + gỡ liên kết Auth + khóa tài khoản) và ghi `admin_audit_logs`. |
| **Ánh xạ tài khoản cũ** | `public.users` | Dùng `auth_user_id UUID UNIQUE REFERENCES auth.users(id)` làm định danh chính kèm `legacy_firebase_uid TEXT UNIQUE`. |

## 3. Chống gian lận & toàn vẹn sổ cái

- **Sổ cái bất biến (Append-only Ledger)**: `ledger_entries` và `admin_audit_logs` gắn trigger `prevent_immutable_mutation()` chặn mọi thao tác `UPDATE`/`DELETE`.
- **Chống race condition & double-spend**: Mọi RPC biến động tiền (`submit_deposit_with_qr`, `transition_transaction_status`, `settle_daily_interest_user`, `wheel_buy_spin_atomic`, `wheel_spin_settle_atomic`, `create_investment_contract_atomic`) đều dùng `SELECT ... FOR UPDATE` và transaction nguyên tử.
- **Đối soát biên lai**: Vòng đời trạng thái `pending -> reviewing -> verified | rejected`, kèm mã băm duy nhất `receipt_sha256` và lưu trữ ảnh trong bucket riêng tư `receipts` (5MB, chỉ image MIME).
- **Hàm kiểm toán**: Chạy `SELECT * FROM public.verify_ledger_integrity();` định kỳ để đối chiếu tổng `ledger_entries` với `users.available_balance`.
- **Quyền Admin**: Chỉ đọc `auth.jwt() -> 'app_metadata' ->> 'role' = 'admin'` (không tin `user_metadata`).
