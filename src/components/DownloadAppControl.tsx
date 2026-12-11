import { useEffect, useRef, useState } from 'react';
import { Download, Monitor, Smartphone, ChevronDown } from 'lucide-react';
import type { AppDownloadArtifact, LauncherApp } from '../types/app';
import { formatBytes, triggerArtifactDownload } from '../utils/storage';

interface DownloadAppControlProps {
  app: LauncherApp;
  compact?: boolean;
  menuPlacement?: 'top' | 'bottom';
  onDownloaded?: (artifact: AppDownloadArtifact) => void;
}

function isArtifactReady(a?: AppDownloadArtifact): a is AppDownloadArtifact {
  return Boolean(a && (a.fileContent || (a.externalUrl && a.externalUrl.trim().length > 0)));
}

export function DownloadAppControl({
  app,
  compact = false,
  menuPlacement = 'top',
  onDownloaded,
}: DownloadAppControlProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const desktop = isArtifactReady(app.downloads?.desktop) ? app.downloads?.desktop : undefined;
  const android = isArtifactReady(app.downloads?.android) ? app.downloads?.android : undefined;

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [menuOpen]);

  if (!desktop && !android) return null;

  const handleDownload = (artifact: AppDownloadArtifact) => {
    triggerArtifactDownload(artifact);
    onDownloaded?.(artifact);
    setMenuOpen(false);
  };

  // Single platform configured -> direct 1-click download button
  if ((desktop && !android) || (!desktop && android)) {
    const single = (desktop || android)!;
    return (
      <button
        type="button"
        onClick={() => handleDownload(single)}
        title={`Descargar ${single.label || (single.platform === 'android' ? 'Android' : 'Escritorio')}`}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-2.5 py-1' : 'px-3 py-2'
        }`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>
          Descargar {single.platform === 'android' ? 'Android' : 'PC'}
        </span>
      </button>
    );
  }

  // Both Desktop & Android configured -> clean dropdown menu
  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-2.5 py-1' : 'px-3 py-2'
        }`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>Descargar App</span>
        <ChevronDown className="h-3 w-3 opacity-70" />
      </button>

      {menuOpen && (
        <div
          className={`absolute right-0 z-30 w-60 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1 ${
            menuPlacement === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
          }`}
        >
          {desktop && (
            <button
              type="button"
              onClick={() => handleDownload(desktop)}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Monitor className="h-4 w-4 text-slate-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-900 dark:text-white truncate">
                  {desktop.label || 'Versión Escritorio'}
                </div>
                <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {desktop.fileName
                    ? `${desktop.fileName}${desktop.fileSize ? ` · ${formatBytes(desktop.fileSize)}` : ''}`
                    : 'Enlace de descarga'}
                </div>
              </div>
            </button>
          )}
          {android && (
            <button
              type="button"
              onClick={() => handleDownload(android)}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Smartphone className="h-4 w-4 text-slate-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-900 dark:text-white truncate">
                  {android.label || 'Versión Android'}
                </div>
                <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {android.fileName
                    ? `${android.fileName}${android.fileSize ? ` · ${formatBytes(android.fileSize)}` : ''}`
                    : 'Enlace de descarga'}
                </div>
              </div>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
