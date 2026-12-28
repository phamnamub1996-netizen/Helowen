-- ============================================================================
-- Migration 000005: Private Storage Buckets & RLS Policies
-- Lưu trữ biên lai nạp tiền, ảnh CCCD (KYC), và ảnh đính kèm CSKH riêng tư
-- (chỉ truy cập qua owner folder `<auth.uid()>/...`, Admin, hoặc Signed URL).
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('receipts', 'receipts', FALSE, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('kyc-docs', 'kyc-docs', FALSE, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('cskh-attachments', 'cskh-attachments', FALSE, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Chủ sở hữu chỉ đọc/upload vào thư mục có tên đúng auth.uid() của mình; Admin xem tất cả
DROP POLICY IF EXISTS storage_private_select_own_or_admin ON storage.objects;
CREATE POLICY storage_private_select_own_or_admin
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id IN ('receipts', 'kyc-docs', 'cskh-attachments')
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS storage_private_insert_own ON storage.objects;
CREATE POLICY storage_private_insert_own
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('receipts', 'kyc-docs', 'cskh-attachments')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS storage_private_delete_admin_only ON storage.objects;
CREATE POLICY storage_private_delete_admin_only
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id IN ('receipts', 'kyc-docs', 'cskh-attachments')
    AND public.is_admin()
  );
