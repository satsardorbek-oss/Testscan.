import { WifiOff, RefreshCw, CloudUpload } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';

interface OfflineIndicatorProps {
  pendingSyncCount?: number;
  syncing?: boolean;
  onSyncNow?: () => void;
}

export function OfflineIndicator({
  pendingSyncCount = 0,
  syncing = false,
  onSyncNow,
}: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();

  if (isOnline && pendingSyncCount === 0 && !syncing) {
    return null;
  }

  if (!isOnline) {
    return (
      <div
        role="status"
        className="fixed bottom-4 left-4 right-4 sm:right-auto z-50 flex items-center gap-2 rounded-xl bg-slate-900 border border-slate-700 px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
      >
        <WifiOff className="w-4 h-4 shrink-0 text-amber-400" />
        <span>
          Oflayn rejim — ma’lumotlar telefon xotirasiga saqlanmoqda
          {pendingSyncCount > 0 ? ` (${pendingSyncCount} ta)` : ''}
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 right-4 sm:right-auto z-50 flex items-center gap-2.5 rounded-xl bg-[#0F294A] px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
    >
      {syncing ? (
        <>
          <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
          <span>Telefon xotirasidagi natijalar bulutga yuklanmoqda...</span>
        </>
      ) : (
        <>
          <CloudUpload className="w-4 h-4 shrink-0" />
          <span>{pendingSyncCount} ta oflayn yozuv sinxronlashga tayyor</span>
          {onSyncNow && (
            <button
              type="button"
              onClick={onSyncNow}
              className="ml-1 px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold transition-colors"
            >
              Sinxronlash
            </button>
          )}
        </>
      )}
    </div>
  );
}
