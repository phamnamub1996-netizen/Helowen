# Lưu trữ Legacy: Firebase / Firestore & Node `server.mjs`

Thư mục này lưu trữ toàn bộ lớp backend Node.js (`server.mjs`), các route quản trị Firestore cũ (`src/server/`, `src/middleware/`, `src/lib/firebase-admin.ts`) và cấu hình/rules Firebase để **ngừng chạy song song với Supabase**, nhưng vẫn giữ đường rollback an toàn trong giai đoạn đối soát **7–14 ngày**.

> **KHÔNG** khởi chạy `legacy/firebase-node/server.mjs` song song khi Supabase `pg_cron` (`daily-interest`) đang hoạt động để tránh cộng lãi trùng.

## Nội dung lưu trữ
- `server.mjs` — Node.js HTTP server cũ (đã tắt khỏi `package.json`).
- `firestore.rules`, `firestore.indexes.json`, `firestore.rules.test.ts` — Security rules & test cũ.
- `firebase-blueprint.json`, `firebase-applet-config.json`, `.firebaserc` — Cấu hình dự án Firebase cũ.
- `src/server/`, `src/middleware/`, `src/lib/firebase-admin.ts` — API routes và middleware cũ.

## Quy trình xóa hẳn sau 7–14 ngày đối soát ổn định
1. Xác nhận `SELECT * FROM public.verify_ledger_integrity();` không còn bản ghi lệch số dư.
2. Xác nhận `pg_cron` + Edge Function `daily-interest` đã chạy đủ 7–14 chu kỳ không trùng lặp (`interest_logs`).
3. Xóa thư mục `legacy/firebase-node/` và gỡ bỏ các dependency Firebase khỏi `package.json` (`firebase`, `firebase-admin`, `@firebase/eslint-plugin-security-rules`, `express`, `pg`, `drizzle-orm`, `drizzle-kit`, `web-push`).
