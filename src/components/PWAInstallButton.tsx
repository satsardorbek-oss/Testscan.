import { useState } from 'react';
import { Download, Smartphone, Share, X, RefreshCw } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'header' ? (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/25 bg-white/10 text-white text-xs font-semibold hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
          title="Ilovani telefon yoki kompyuterga o‘rnatish"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Ilovani o‘rnatish</span>
          <span className="md:hidden">O‘rnatish</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
        >
          <Smartphone className="w-4 h-4 text-[#0F294A]" />
          <span>Dasturni telefonga / kompyuterga o‘rnatish</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#0F294A]/10 text-[#0F294A] flex items-center justify-center">
                  <Download className="w-5 h-5" />
                </div>
                <h3 id="pwa-guide-title" className="text-base font-bold text-slate-900 font-display">
                  Ilovani o‘rnatish
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Yopish"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm text-slate-700">
              {isIOS ? (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                  <p className="font-semibold text-slate-900 flex items-center gap-2">
                    <Share className="w-4 h-4 text-[#0F294A]" />
                    iPhone / iPad (Safari) orqali o‘rnatish:
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-600 leading-relaxed">
                    <li>Saytni <strong>Safari</strong> brauzerida oching (ichki oynada emas).</li>
                    <li>Pastki paneldagi <strong>Ulashish (Share)</strong> tugmasini bosing.</li>
                    <li>Pastga surib <strong>&quot;Asosiy ekranga qo‘shish&quot;</strong> (Add to Home Screen) bandini tanlang.</li>
                  </ol>
                </div>
              ) : (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                  <p className="font-semibold text-slate-900">
                    Android / Kompyuter (Chrome, Edge) orqali o‘rnatish:
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-600 leading-relaxed">
                    <li>Saytni mustaqil brauzer oynasida (yangi tabda) oching.</li>
                    <li>
                      Brauzer menyusidan (<strong>⋮</strong>) <strong>&quot;Ilovani o‘rnatish&quot;</strong> yoki{' '}
                      <strong>&quot;Asosiy ekranga qo‘shish&quot;</strong> tugmasini bosing.
                    </li>
                    <li>Kompyuterda esa manzil satri o‘ng tomonidagi o‘rnatish belgisini bosing.</li>
                  </ol>
                </div>
              )}

              <div className="rounded-xl bg-[#0F294A]/5 border border-[#0F294A]/20 p-3.5 flex items-start gap-2.5 text-xs text-slate-800">
                <RefreshCw className="w-4 h-4 text-[#0F294A] shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Sayt yangilanganda barcha o‘rnatilgan foydalanuvchilarning dasturi avtomatik ravishda eng so‘nggi versiyaga yangilanadi.
                </p>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-100 bg-slate-50">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] transition-colors"
              >
                Tushunarli
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
