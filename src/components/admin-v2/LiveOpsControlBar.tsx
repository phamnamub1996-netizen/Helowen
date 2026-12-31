import { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Check,
  MessageSquare,
  Minus,
  Plus,
  Wallet,
  X,
} from 'lucide-react';
import { formatVnd } from '../../lib/format';
import type { AdminUserRecord, PointEntry } from '../../types';
import type { AppLanguage } from './types';

export interface PendingTxQueueItem {
  userId: string;
  userName: string;
  memberCode: string;
  phone: string;
  entry: PointEntry;
  isDeposit: boolean;
  amountVnd: number;
}

interface PendingQueuePanelProps {
  users: AdminUserRecord[];
  language: AppLanguage;
  onApproveTx: (userId: string, entryId: string) => Promise<void> | void;
  onRejectTx: (userId: string, entryId: string) => Promise<void> | void;
  onOpenChat: (userId: string) => void;
  onOpenBalanceModal: (userId?: string) => void;
}

export function LivePendingOpsPanel({
  users,
  language,
  onApproveTx,
  onRejectTx,
  onOpenChat,
  onOpenBalanceModal,
}: PendingQueuePanelProps) {
  const isVi = language === 'vi';
  const [busyId, setBusyId] = useState<string | null>(null);

  const pendingItems = useMemo<PendingTxQueueItem[]>(() => {
    const list: PendingTxQueueItem[] = [];
    for (const u of users) {
      for (const h of u.history) {
        if (h.status !== 'pending') continue;
        const isDeposit = h.kind === 'deposit' || h.points > 0;
        const amountVnd = Math.abs(h.vndAmount ?? h.points ?? 0);
        list.push({
          userId: u.id,
          userName: u.fullName || u.username,
          memberCode: u.memberCode,
          phone: u.phone,
          entry: h,
          isDeposit,
          amountVnd,
        });
      }
    }
    return list;
  }, [users]);

  const handleAction = async (
    key: string,
    fn: () => Promise<void> | void,
  ) => {
    if (busyId) return;
    setBusyId(key);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-[24px] bg-[#252642]/95 border border-white/8 p-4 sm:p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[#1BB97D] shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-white truncate">
              {isVi
                ? 'Điều hành Nạp / Rút & Số dư thời gian thực'
                : 'Live Deposit / Withdraw & Balance Queue'}
            </h2>
            {pendingItems.length > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-[#F46B5B]/20 text-[#FF8A7A] text-[11px] font-bold font-mono tabular-nums">
                {pendingItems.length} {isVi ? 'chờ duyệt' : 'pending'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            {isVi
              ? 'Mọi thao tác phê duyệt hoặc cộng/trừ VNĐ đồng bộ ngay lập tức về trang hội viên.'
              : 'Approvals and balance updates reflect immediately on the member app.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenBalanceModal()}
          className="h-10 px-3.5 rounded-xl bg-[#1BB97D] hover:bg-[#22CE8C] active:scale-[0.98] text-[#0B1726] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all shrink-0"
        >
          <Wallet className="w-4 h-4" />
          <span>{isVi ? 'Cộng / Trừ tiền nhanh' : 'Quick Balance'}</span>
        </button>
      </div>

      {pendingItems.length === 0 ? (
        <div className="rounded-2xl bg-[#1D1E36] border border-white/5 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>
            {isVi
              ? 'Hiện chưa có yêu cầu nạp/rút nào đang chờ duyệt. Yêu cầu mới từ hội viên sẽ xuất hiện ngay tại đây.'
              : 'No pending deposit or withdrawal requests right now.'}
          </span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {pendingItems.slice(0, 6).map((item) => {
            const actionKey = `${item.userId}:${item.entry.id}`;
            const isBusy = busyId === actionKey;
            return (
              <div
                key={actionKey}
                className="rounded-2xl bg-[#1C1D35] border border-white/8 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      item.isDeposit
                        ? 'bg-[#1BB97D]/15 text-[#1BB97D]'
                        : 'bg-[#F46B5B]/15 text-[#F46B5B]'
                    }`}
                  >
                    {item.isDeposit ? (
                      <ArrowDownCircle className="w-5 h-5" />
                    ) : (
                      <ArrowUpCircle className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-white truncate">
                        {item.userName}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {item.memberCode}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 truncate mt-0.5">
                      {item.isDeposit ? 'Yêu cầu nạp tiền' : 'Yêu cầu rút tiền'} ·{' '}
                      <span
                        className={`font-bold font-mono tabular-nums ${
                          item.isDeposit ? 'text-[#1BB97D]' : 'text-[#FF8A7A]'
                        }`}
                      >
                        {item.isDeposit ? '+' : '-'}
                        {formatVnd(item.amountVnd)}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">
                      {[item.entry.txCode, item.entry.channel, item.entry.time || item.entry.date]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleAction(actionKey, () => onApproveTx(item.userId, item.entry.id))
                    }
                    className="h-9 px-3 rounded-xl bg-[#1BB97D] hover:bg-[#22CE8C] text-[#0B1726] text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isVi ? 'Duyệt' : 'Approve'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleAction(actionKey, () => onRejectTx(item.userId, item.entry.id))
                    }
                    className="h-9 px-3 rounded-xl bg-[#F46B5B]/20 hover:bg-[#F46B5B]/30 text-[#FF9B8F] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{isVi ? 'Từ chối' : 'Reject'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenChat(item.userId)}
                    title={isVi ? 'Nhắn CSKH trực tiếp' : 'Open CSKH Chat'}
                    aria-label={isVi ? 'Nhắn CSKH trực tiếp' : 'Open CSKH Chat'}
                    className="w-9 h-9 rounded-xl bg-[#2B2D4E] hover:bg-[#584CF4] text-slate-200 hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <MessageSquare className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface QuickBalanceModalProps {
  open: boolean;
  initialUserId?: string | null;
  users: AdminUserRecord[];
  language: AppLanguage;
  onClose: () => void;
  onSubmit: (userId: string, deltaVnd: number, reason: string) => Promise<void>;
}

const PRESET_AMOUNTS = [1_000_000, 5_000_000, 10_000_000, 50_000_000, 100_000_000];

export function QuickBalanceAdjustModal({
  open,
  initialUserId,
  users,
  language,
  onClose,
  onSubmit,
}: QuickBalanceModalProps) {
  const isVi = language === 'vi';
  const [selectedUserId, setSelectedUserId] = useState<string>(
    initialUserId || users[0]?.id || '',
  );
  const [mode, setMode] = useState<'credit' | 'debit'>('credit');
  const [amountInput, setAmountInput] = useState<string>('5000000');
  const [reason, setReason] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const activeUserId =
    users.some((u) => u.id === selectedUserId)
      ? selectedUserId
      : (initialUserId && users.some((u) => u.id === initialUserId)
          ? initialUserId
          : users[0]?.id || '');
  const selectedUser = users.find((u) => u.id === activeUserId) ?? null;

  const parsedAmount = Math.max(
    0,
    Math.floor(Number(amountInput.replace(/[^\d]/g, '')) || 0),
  );
  const signedDelta = mode === 'credit' ? parsedAmount : -parsedAmount;
  const currentBalance = Math.max(0, Math.floor(selectedUser?.points ?? 0));
  const projectedBalance = Math.max(0, currentBalance + signedDelta);

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser || parsedAmount <= 0 || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(
        selectedUser.id,
        signedDelta,
        reason.trim() ||
          (mode === 'credit'
            ? 'Quản trị viên cộng số dư trực tiếp'
            : 'Quản trị viên trừ số dư trực tiếp'),
      );
      setReason('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isVi ? 'Cộng / Trừ số dư VNĐ' : 'Adjust Member Balance'}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-[28px] sm:rounded-[28px] bg-[#1F2038] border border-white/10 p-5 sm:p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white">
              {isVi ? 'Cộng / Trừ số dư hội viên' : 'Credit / Debit Member Balance'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {isVi
                ? 'Cập nhật sổ cái và đồng bộ ngay lập tức về tài khoản hội viên.'
                : 'Writes to ledger and syncs immediately to the member account.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-9 h-9 rounded-xl bg-[#2A2C4A] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300 block">
              {isVi ? 'Chọn hội viên' : 'Select Member'}
            </label>
            <select
              value={activeUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="w-full h-11 rounded-xl bg-[#2A2C4A] border border-white/10 px-3 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#584CF4]"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id} className="bg-[#1F2038] text-white">
                  {u.fullName} ({u.memberCode}) · {formatVnd(u.points)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('credit')}
              className={`h-11 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                mode === 'credit'
                  ? 'bg-[#1BB97D] text-[#0B1726]'
                  : 'bg-[#2A2C4A] text-slate-300 hover:text-white'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>{isVi ? 'Cộng tiền (+)' : 'Credit (+)'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('debit')}
              className={`h-11 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                mode === 'debit'
                  ? 'bg-[#F46B5B] text-white'
                  : 'bg-[#2A2C4A] text-slate-300 hover:text-white'
              }`}
            >
              <Minus className="w-4 h-4" />
              <span>{isVi ? 'Trừ tiền (-)' : 'Debit (-)'}</span>
            </button>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300 block">
              {isVi ? 'Số tiền (VNĐ)' : 'Amount (VND)'}
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={parsedAmount > 0 ? parsedAmount.toLocaleString('vi-VN') : ''}
              onChange={(e) => setAmountInput(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="Nhập số tiền VNĐ..."
              className="w-full h-11 rounded-xl bg-[#2A2C4A] border border-white/10 px-3.5 text-sm font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-[#584CF4]"
            />
            <div className="flex flex-wrap gap-1.5">
              {PRESET_AMOUNTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmountInput(String(preset))}
                  className="px-2.5 py-1 rounded-lg bg-[#2A2C4A] hover:bg-[#373A62] text-[11px] font-mono font-semibold text-slate-200 cursor-pointer"
                >
                  {(preset / 1_000_000).toLocaleString('vi-VN')} Tr
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300 block">
              {isVi ? 'Nội dung / Lý do giao dịch' : 'Reason / Note'}
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                mode === 'credit'
                  ? 'VD: Cộng thưởng đối soát / Nạp chuyển khoản trực tiếp'
                  : 'VD: Khấu trừ điều chỉnh sai sót giao dịch'
              }
              className="w-full h-11 rounded-xl bg-[#2A2C4A] border border-white/10 px-3.5 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#584CF4]"
            />
          </div>

          {selectedUser && (
            <div className="rounded-xl bg-[#16172A] border border-white/6 px-3.5 py-2.5 flex items-center justify-between text-xs">
              <span className="text-slate-400">
                {isVi ? 'Số dư dự kiến sau thao tác:' : 'Projected balance:'}
              </span>
              <span className="font-mono font-bold text-[#1BB97D] tabular-nums">
                {formatVnd(projectedBalance)}
              </span>
            </div>
          )}

          <button
            type="submit"
            disabled={!selectedUser || parsedAmount <= 0 || submitting}
            className={`w-full h-12 rounded-2xl text-sm font-bold cursor-pointer transition-all disabled:opacity-50 ${
              mode === 'credit'
                ? 'bg-[#1BB97D] hover:bg-[#22CE8C] text-[#0B1726]'
                : 'bg-[#F46B5B] hover:bg-[#FF7D6E] text-white'
            }`}
          >
            {submitting
              ? isVi
                ? 'Đang đồng bộ...'
                : 'Syncing...'
              : mode === 'credit'
                ? `${isVi ? 'Xác nhận cộng' : 'Confirm Credit'} +${formatVnd(parsedAmount)}`
                : `${isVi ? 'Xác nhận trừ' : 'Confirm Debit'} -${formatVnd(parsedAmount)}`}
          </button>
        </form>
      </div>
    </div>
  );
}
