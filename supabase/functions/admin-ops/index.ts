import { createServiceClient, verifyRequestUser } from '../_shared/auth.ts';
import { handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

const ALLOWED_TIERS = new Set(['member', 'gold', 'platinum', 'diamond', 'auto']);
const ALLOWED_TX_TARGETS = new Set(['reviewing', 'verified', 'rejected']);

function resolveTierForBalance(balance: number): string {
  if (balance >= 8_000_000_000) return 'diamond';
  if (balance >= 3_000_000_000) return 'platinum';
  if (balance >= 1_000_000_000) return 'gold';
  return 'member';
}

async function resolveUserByAnyId(supabase: ReturnType<typeof createServiceClient>, rawId: string) {
  const cleanId = decodeURIComponent(rawId).trim();
  if (!cleanId) return null;

  if (/^\d+$/.test(cleanId)) {
    const { data } = await supabase
      .from('users')
      .select('id, uid, auth_user_id, email, display_name, available_balance, tier')
      .eq('id', Number(cleanId))
      .maybeSingle();
    if (data) return data;
  }

  if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(cleanId)) {
    return null;
  }

  const { data } = await supabase
    .from('users')
    .select('id, uid, auth_user_id, email, display_name, available_balance, tier')
    .or(`uid.eq.${cleanId},legacy_firebase_uid.eq.${cleanId}`)
    .maybeSingle();
  return data ?? null;
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  const caller = await verifyRequestUser(req);
  if (!caller) {
    return jsonResponse(req, 401, { ok: false, error: 'Unauthorized' });
  }
  if (!caller.isAdmin) {
    return jsonResponse(req, 403, { ok: false, error: 'Forbidden: Admin access required' });
  }

  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^\/admin-ops\/?/, '').replace(/\/+$/, '');
  const supabase = createServiceClient();

  try {
    // 1. POST /admin-ops/users/:id/delete hoặc DELETE /admin-ops/users/:id
    //    Xóa đồng bộ Supabase Auth + DB cascade (hoặc anonymize nếu đã có ledger) + ghi admin_audit_logs
    const delMatch = subPath.match(/^users\/([^/]+?)(?:\/delete)?$/);
    if (delMatch && (req.method === 'POST' || req.method === 'DELETE')) {
      const target = await resolveUserByAnyId(supabase, delMatch[1]);
      if (!target) {
        return jsonResponse(req, 404, { ok: false, error: 'Không tìm thấy hội viên.' });
      }
      if (target.auth_user_id === caller.id) {
        return jsonResponse(req, 400, {
          ok: false,
          error: 'Không thể xóa tài khoản Quản trị viên đang đăng nhập.',
        });
      }

      const { error: rpcErr } = await supabase.rpc('admin_delete_user_cascade', {
        p_target_user_id: target.id,
        p_actor_auth_id: caller.id,
        p_actor_email: caller.email,
      });
      if (rpcErr) {
        console.error('admin_delete_user_cascade failed:', rpcErr.message);
        return jsonResponse(req, 500, { ok: false, error: 'Failed to delete user record' });
      }

      let authDeleted = false;
      if (target.auth_user_id) {
        const { error: authDelErr } = await supabase.auth.admin.deleteUser(target.auth_user_id);
        if (authDelErr) {
          console.error('auth.admin.deleteUser failed:', authDelErr.message);
        } else {
          authDeleted = true;
        }
      }

      return jsonResponse(req, 200, {
        ok: true,
        userId: target.id,
        uid: target.uid,
        authDeleted,
      });
    }

    // 1b. POST /admin-ops/users/:id/password
    //    Đổi mật khẩu trực tiếp trong Supabase Auth và ghi audit mà không lưu plaintext.
    const passwordMatch = subPath.match(/^users\/([^/]+)\/password$/);
    if (passwordMatch && req.method === 'POST') {
      const target = await resolveUserByAnyId(supabase, passwordMatch[1]);
      if (!target) {
        return jsonResponse(req, 404, { ok: false, error: 'Không tìm thấy hội viên.' });
      }
      if (!target.auth_user_id) {
        return jsonResponse(req, 400, {
          ok: false,
          error: 'Tài khoản chưa liên kết Supabase Auth. Không thể đổi mật khẩu.',
        });
      }
      if (target.auth_user_id === caller.id) {
        return jsonResponse(req, 400, {
          ok: false,
          error: 'Vui lòng dùng mục đổi mật khẩu cá nhân cho tài khoản đang đăng nhập.',
        });
      }

      const body = (await req.json().catch(() => ({}))) as { password?: string };
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 6 || password.length > 128) {
        return jsonResponse(req, 400, {
          ok: false,
          error: 'Mật khẩu phải gồm từ 6 đến 128 ký tự.',
        });
      }

      const { error: passwordError } =
        await supabase.auth.admin.updateUserById(target.auth_user_id, { password });
      if (passwordError) {
        console.error('auth.admin.updateUserById failed:', passwordError.message);
        return jsonResponse(req, 500, {
          ok: false,
          error: 'Không thể cập nhật mật khẩu trên hệ thống xác thực.',
        });
      }

      await supabase.from('admin_audit_logs').insert({
        audit_key: `audit_password_${target.id}_${Date.now()}`,
        action: 'reset_password',
        actor_auth_id: caller.id,
        actor_email: caller.email,
        target_user_id: target.id,
        target_uid_snapshot: target.uid,
        target_label: target.display_name ?? target.email,
        summary: 'Quản trị viên đổi mật khẩu hội viên trên Supabase Auth.',
      });

      return jsonResponse(req, 200, {
        ok: true,
        uid: target.uid,
      });
    }

    // 1c. POST /admin-ops/users/:id/adjust-balance
    //    Cộng/trừ số dư VNĐ nguyên tử qua RPC admin_adjust_balance_atomic (khóa FOR UPDATE + sổ cái bất biến + thông báo realtime)
    const adjustMatch = subPath.match(/^users\/([^/]+)\/adjust-balance$/);
    if (adjustMatch && req.method === 'POST') {
      const target = await resolveUserByAnyId(supabase, adjustMatch[1]);
      if (!target) {
        return jsonResponse(req, 404, { ok: false, error: 'Không tìm thấy hội viên.' });
      }

      const body = (await req.json().catch(() => ({}))) as {
        deltaVnd?: number;
        reason?: string;
      };
      const rawDelta = Number(body.deltaVnd);
      if (
        !Number.isFinite(rawDelta) ||
        Math.round(rawDelta) === 0 ||
        Math.abs(Math.round(rawDelta)) > 1_000_000_000_000
      ) {
        return jsonResponse(req, 400, {
          ok: false,
          error: 'Số tiền điều chỉnh không hợp lệ.',
        });
      }

      const deltaVnd = Math.round(rawDelta);
      const reason =
        typeof body.reason === 'string' && body.reason.trim().length > 0
          ? body.reason.trim().slice(0, 300)
          : deltaVnd > 0
            ? 'Quản trị viên cộng tiền trực tiếp'
            : 'Quản trị viên khấu trừ số dư';

      const { data, error } = await supabase.rpc('admin_adjust_balance_atomic', {
        p_target_user_id: target.id,
        p_delta_vnd: deltaVnd,
        p_reason: reason,
        p_actor_auth_id: caller.id,
        p_actor_email: caller.email,
      });

      if (error) {
        return jsonResponse(req, 400, { ok: false, error: error.message });
      }

      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
      return jsonResponse(req, 200, {
        ok: true,
        uid: target.uid,
        result: row ?? {},
      });
    }

    // 2. POST /admin-ops/transactions/:txId/transition
    //    Hỗ trợ cả numeric ID hoặc tx_key để tương thích 1:1 với frontend.
    const txMatch = subPath.match(/^transactions\/([^/]+)\/transition$/);
    if (txMatch && req.method === 'POST') {
      const rawTxId = decodeURIComponent(txMatch[1]).trim();
      let txIdNum = /^\d+$/.test(rawTxId) ? Number(rawTxId) : 0;
      if (!txIdNum) {
        if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(rawTxId)) {
          return jsonResponse(req, 400, { ok: false, error: 'Invalid transaction ID' });
        }
        const { data: txRow } = await supabase
          .from('transactions')
          .select('id')
          .eq('tx_key', rawTxId)
          .maybeSingle();
        txIdNum = Number(txRow?.id ?? 0);
      }
      if (!Number.isInteger(txIdNum) || txIdNum <= 0) {
        return jsonResponse(req, 404, { ok: false, error: 'Transaction not found' });
      }
      const body = (await req.json().catch(() => ({}))) as { status?: string; reason?: string };
      const nextStatus = String(body.status ?? '').trim();
      if (!ALLOWED_TX_TARGETS.has(nextStatus)) {
        return jsonResponse(req, 400, {
          ok: false,
          error: 'Trạng thái phải là reviewing, verified hoặc rejected.',
        });
      }

      const { data: txMeta } = await supabase
        .from('transactions')
        .select('id, user_id, kind, amount_vnd, tx_code')
        .eq('id', txIdNum)
        .maybeSingle();

      const { data, error } = await supabase.rpc('transition_transaction_status', {
        p_tx_id: txIdNum,
        p_next_status: nextStatus,
        p_actor_auth_id: caller.id,
        p_actor_email: caller.email,
        p_reason: typeof body.reason === 'string' ? body.reason.slice(0, 300) : null,
      });

      if (error) {
        return jsonResponse(req, 400, { ok: false, error: error.message });
      }
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;

      // Phát thông báo thời gian thực vào bảng notifications để ứng dụng hội viên nhận toast tức thì
      if (txMeta && (nextStatus === 'verified' || nextStatus === 'rejected')) {
        const isDeposit = txMeta.kind === 'deposit';
        const absAmt = Math.abs(Number(txMeta.amount_vnd ?? 0));
        const balAfter = Number(row?.balance_after ?? 0);
        const approved = nextStatus === 'verified';
        const cleanReason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : '';
        const notifTitle = approved
          ? isDeposit
            ? 'Nạp tiền đã được phê duyệt'
            : 'Rút tiền đã được phê duyệt'
          : isDeposit
            ? 'Yêu cầu nạp tiền bị từ chối'
            : 'Yêu cầu rút tiền bị từ chối (Đã hoàn số dư)';
        const notifBody = approved
          ? `Giao dịch ${txMeta.tx_code ?? `#${txIdNum}`} (${absAmt.toLocaleString('vi-VN')} đ) đã hoàn tất. Số dư mới: ${balAfter.toLocaleString('vi-VN')} đ.`
          : `Giao dịch ${txMeta.tx_code ?? `#${txIdNum}`} không được duyệt.${cleanReason ? ` Lý do: ${cleanReason}` : ''} Số dư hiện tại: ${balAfter.toLocaleString('vi-VN')} đ.`;

        await supabase.from('notifications').insert({
          notif_key: `ntf_tx_${txIdNum}_${nextStatus}_${Date.now()}`,
          user_id: txMeta.user_id,
          target_scope: 'user',
          type: approved ? (isDeposit ? 'in' : 'out') : isDeposit ? 'system' : 'in',
          title: notifTitle,
          content: notifBody,
          amount_text: `${approved && isDeposit ? '+' : !approved && !isDeposit ? '+' : '-'}${absAmt.toLocaleString('vi-VN')} đ`,
          balance_text: `${balAfter.toLocaleString('vi-VN')} đ`,
          badge_text: approved ? 'Đã duyệt' : 'Từ chối',
          is_read: false,
        });
      }

      return jsonResponse(req, 200, { ok: true, result: row });
    }

    // 2b. POST /admin-ops/contracts/:contractKey/settle
    const settleMatch = subPath.match(/^contracts\/([^/]+)\/settle$/);
    if (settleMatch && req.method === 'POST') {
      const contractKey = decodeURIComponent(settleMatch[1]).trim();
      if (!/^[a-zA-Z0-9_:-]{1,128}$/.test(contractKey)) {
        return jsonResponse(req, 400, { ok: false, error: 'Invalid contract key' });
      }
      const { data, error } = await supabase.rpc('settle_investment_contract_atomic', {
        p_contract_key: contractKey,
        p_actor_auth_id: caller.id,
        p_actor_email: caller.email,
      });
      if (error) {
        return jsonResponse(req, 400, { ok: false, error: error.message });
      }
      const row = Array.isArray(data) ? data[0] : data;
      return jsonResponse(req, 200, { ok: true, result: row });
    }

    // 3. POST /admin-ops/kyc/:id/decision
    const kycMatch = subPath.match(/^kyc\/([^/]+)\/decision$/);
    if (kycMatch && req.method === 'POST') {
      const target = await resolveUserByAnyId(supabase, kycMatch[1]);
      if (!target) {
        return jsonResponse(req, 404, { ok: false, error: 'Không tìm thấy hội viên.' });
      }
      const body = (await req.json().catch(() => ({}))) as {
        status?: string;
        reason?: string;
      };
      const approved = body.status === 'verified' || body.status === 'approve';
      const rejectReason = approved
        ? null
        : (typeof body.reason === 'string' && body.reason.trim()
            ? body.reason.trim().slice(0, 300)
            : 'Ảnh CCCD chưa rõ nét hoặc thông tin chưa khớp.');

      const { error } = await supabase
        .from('users')
        .update({
          kyc_status: approved ? 'verified' : 'unverified',
          kyc_approved_at: approved ? new Date().toISOString() : null,
          kyc_reject_reason: rejectReason,
        })
        .eq('id', target.id);

      if (error) {
        return jsonResponse(req, 500, { ok: false, error: 'Failed to update KYC status' });
      }

      await supabase.from('admin_audit_logs').insert({
        audit_key: `audit_kyc_${target.id}_${Date.now()}`,
        action: approved ? 'approve_kyc' : 'reject_kyc',
        actor_auth_id: caller.id,
        actor_email: caller.email,
        target_user_id: target.id,
        target_uid_snapshot: target.uid,
        target_label: target.display_name ?? target.email,
        summary: approved ? 'Phê duyệt KYC thành công' : `Từ chối KYC: ${rejectReason}`,
      });

      return jsonResponse(req, 200, {
        ok: true,
        uid: target.uid,
        kycStatus: approved ? 'verified' : 'unverified',
        kycRejectReason: rejectReason,
      });
    }

    // 4. POST /admin-ops/users/:id/tier
    const tierMatch = subPath.match(/^users\/([^/]+)\/tier$/);
    if (tierMatch && req.method === 'POST') {
      const target = await resolveUserByAnyId(supabase, tierMatch[1]);
      if (!target) {
        return jsonResponse(req, 404, { ok: false, error: 'Không tìm thấy hội viên.' });
      }
      const body = (await req.json().catch(() => ({}))) as { tier?: string };
      const rawTier = String(body.tier ?? '').trim().toLowerCase();
      if (!ALLOWED_TIERS.has(rawTier)) {
        return jsonResponse(req, 400, { ok: false, error: 'Hạng thẻ không hợp lệ.' });
      }

      const isAuto = rawTier === 'auto';
      const resolvedTier = isAuto
        ? resolveTierForBalance(Number(target.available_balance ?? 0))
        : rawTier;

      const { error } = await supabase
        .from('users')
        .update({
          tier: resolvedTier,
          tier_locked_by_admin: !isAuto,
        })
        .eq('id', target.id);

      if (error) {
        return jsonResponse(req, 500, { ok: false, error: 'Failed to update tier' });
      }

      await supabase.from('admin_audit_logs').insert({
        audit_key: `audit_tier_${target.id}_${Date.now()}`,
        action: 'update_tier',
        actor_auth_id: caller.id,
        actor_email: caller.email,
        target_user_id: target.id,
        target_uid_snapshot: target.uid,
        target_label: target.display_name ?? target.email,
        summary: isAuto
          ? `Đặt lại hạng thẻ tự động (${resolvedTier})`
          : `Ấn định hạng thẻ ${resolvedTier}`,
      });

      return jsonResponse(req, 200, {
        ok: true,
        uid: target.uid,
        tier: resolvedTier,
        tierLockedByAdmin: !isAuto,
      });
    }

    return jsonResponse(req, 404, { ok: false, error: 'Admin route not found' });
  } catch (err) {
    console.error('admin-ops error:', err instanceof Error ? err.message : 'unknown');
    return jsonResponse(req, 500, { ok: false, error: 'Admin operation failed' });
  }
});
