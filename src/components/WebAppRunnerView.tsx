import { useEffect, useMemo, useState } from 'react';
import {
  RotateCcw,
  Monitor,
  Tablet,
  Smartphone,
  Terminal,
  ExternalLink,
  Trash2,
  X,
} from 'lucide-react';
import type { BundleFile, ConsoleEntry, LauncherApp } from '../types/app';
import { buildRunnableHtmlFromBundle, injectConsoleBridge, parseZipBundle } from '../utils/bundleResolver';
import { fetchRemoteAssetWithFallback } from '../utils/fileUploader';

interface WebAppRunnerViewProps {
  app: LauncherApp;
  reloadKey: number;
  onReload: () => void;
}

type ViewportPreset = 'desktop' | 'tablet' | 'mobile';

export function WebAppRunnerView({ app, reloadKey, onReload }: WebAppRunnerViewProps) {
  const [viewport, setViewport] = useState<ViewportPreset>('desktop');
  const [showConsole, setShowConsole] = useState(false);
  const [logs, setLogs] = useState<ConsoleEntry[]>([]);
  const [remoteHtml, setRemoteHtml] = useState<string | null>(null);
  const [remoteBundle, setRemoteBundle] = useState<{ files: BundleFile[]; entryPath: string } | null>(null);
  const [remoteStatus, setRemoteStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [remoteError, setRemoteError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRemoteHtml(null);
    setRemoteBundle(null);
    setRemoteError(null);

    if (app.runtime === 'html' && !app.htmlContent && app.htmlUrl) {
      setRemoteStatus('loading');
      fetchRemoteAssetWithFallback(app.htmlUrl)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.text();
        })
        .then((text) => {
          if (!cancelled) {
            setRemoteHtml(text);
            setRemoteStatus('idle');
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setRemoteError(err instanceof Error ? err.message : 'Error descargando HTML remoto.');
            setRemoteStatus('error');
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (app.runtime === 'bundle' && !app.bundleFiles && app.bundleZipUrl) {
      setRemoteStatus('loading');
      fetchRemoteAssetWithFallback(app.bundleZipUrl)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.blob();
        })
        .then(async (blob) => {
          const parsed = await parseZipBundle(new File([blob], 'bundle.zip', { type: 'application/zip' }));
          if (!cancelled) {
            setRemoteBundle({ files: parsed.files, entryPath: app.entryPath || parsed.entryPath });
            setRemoteStatus('idle');
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setRemoteError(err instanceof Error ? err.message : 'Error descargando paquete ZIP remoto.');
            setRemoteStatus('error');
          }
        });
      return () => {
        cancelled = true;
      };
    }

    setRemoteStatus('idle');
    return () => {
      cancelled = true;
    };
  }, [app.id, app.runtime, app.htmlContent, app.htmlUrl, app.bundleFiles, app.bundleZipUrl, app.entryPath, reloadKey]);

  const effectiveBundleFiles = app.bundleFiles ?? remoteBundle?.files;
  const effectiveEntryPath = app.entryPath ?? remoteBundle?.entryPath;

  const bundleResult = useMemo(() => {
    if (app.runtime === 'bundle' && effectiveBundleFiles && effectiveEntryPath) {
      return buildRunnableHtmlFromBundle(effectiveBundleFiles, effectiveEntryPath);
    }
    return null;
  }, [app.runtime, effectiveBundleFiles, effectiveEntryPath, reloadKey]);

  useEffect(() => {
    return () => {
      bundleResult?.revoke();
    };
  }, [bundleResult]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; level?: ConsoleEntry['level']; message?: string } | null;
      if (data?.type === 'APPDECK_CONSOLE' && typeof data.message === 'string') {
        const msg = data.message;
        const level = data.level ?? 'log';
        setLogs((prev) => [
          ...prev.slice(-99),
          {
            id: crypto.randomUUID(),
            level,
            message: msg,
            timestamp: Date.now(),
          },
        ]);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const srcDocContent = useMemo(() => {
    if (app.runtime === 'html') {
      const html = app.htmlContent ?? remoteHtml;
      if (html !== null && html !== undefined) {
        return injectConsoleBridge(html || '<p>Aplicación HTML vacía.</p>');
      }
      if (remoteStatus === 'loading') {
        return '<p style="font-family:system-ui;padding:24px;color:#64748b">Descargando aplicación...</p>';
      }
      if (remoteStatus === 'error') {
        return `<p style="font-family:system-ui;padding:24px;color:#dc2626">${remoteError || 'Error cargando aplicación.'}</p>`;
      }
      return injectConsoleBridge('<p>Aplicación HTML vacía.</p>');
    }
    if (app.runtime === 'bundle') {
      if (bundleResult) return bundleResult.html;
      if (remoteStatus === 'loading') {
        return '<p style="font-family:system-ui;padding:24px;color:#64748b">Descargando y preparando paquete web...</p>';
      }
      if (remoteStatus === 'error') {
        return `<p style="font-family:system-ui;padding:24px;color:#dc2626">${remoteError || 'Error cargando paquete.'}</p>`;
      }
    }
    return undefined;
  }, [app.runtime, app.htmlContent, remoteHtml, bundleResult, remoteStatus, remoteError]);

  const frameWidthClass =
    viewport === 'mobile'
      ? 'w-[390px] max-w-full rounded-xl border border-slate-300 dark:border-slate-700 shadow-lg'
      : viewport === 'tablet'
        ? 'w-[820px] max-w-full rounded-xl border border-slate-300 dark:border-slate-700 shadow-lg'
        : 'w-full h-full';

  return (
    <div className="flex h-full flex-col bg-slate-100 dark:bg-slate-900">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-5 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => setViewport('desktop')}
              title="Vista escritorio"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewport === 'desktop'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              Escritorio
            </button>
            <button
              type="button"
              onClick={() => setViewport('tablet')}
              title="Vista tablet"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewport === 'tablet'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Tablet className="h-3.5 w-3.5" />
              Tablet
            </button>
            <button
              type="button"
              onClick={() => setViewport('mobile')}
              title="Vista móvil"
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewport === 'mobile'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              Móvil
            </button>
          </div>

          {app.runtime === 'url' && app.url && (
            <span className="truncate text-xs font-mono text-slate-500 dark:text-slate-400 max-w-md">
              {app.url}
            </span>
          )}
          {app.runtime === 'bundle' && app.bundleFiles && (
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {app.bundleFiles.length} archivos · Entrada: {app.entryPath}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {app.runtime !== 'url' && (
            <button
              type="button"
              onClick={() => setShowConsole((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showConsole
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              Consola ({logs.length})
            </button>
          )}

          {app.runtime === 'url' && app.url && (
            <a
              href={app.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir fuera
            </a>
          )}

          <button
            type="button"
            onClick={onReload}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 px-3 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Recargar
          </button>
        </div>
      </div>

      {/* Viewport */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          className={`flex-1 min-h-0 flex justify-center overflow-auto ${
            viewport === 'desktop' ? '' : 'p-6'
          }`}
        >
          {app.runtime === 'url' ? (
            <iframe
              key={`${app.id}-${reloadKey}`}
              src={app.url}
              title={app.name}
              sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
              className={`bg-white ${frameWidthClass} ${viewport === 'desktop' ? 'h-full' : 'h-full min-h-[540px]'}`}
            />
          ) : (
            <iframe
              key={`${app.id}-${reloadKey}`}
              srcDoc={srcDocContent}
              title={app.name}
              sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
              className={`bg-white ${frameWidthClass} ${viewport === 'desktop' ? 'h-full' : 'h-full min-h-[540px]'}`}
            />
          )}
        </div>

        {/* Captured Console Drawer */}
        {showConsole && (
          <div className="h-48 border-t border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
              <span className="text-xs font-medium text-slate-300">Consola capturada de {app.name}</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Limpiar
                </button>
                <button
                  type="button"
                  onClick={() => setShowConsole(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 font-mono text-xs space-y-1">
              {logs.length === 0 ? (
                <p className="text-slate-500">Sin mensajes en consola todavía.</p>
              ) : (
                logs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`flex gap-2 ${
                      entry.level === 'error'
                        ? 'text-red-400'
                        : entry.level === 'warn'
                          ? 'text-amber-300'
                          : 'text-slate-200'
                    }`}
                  >
                    <span className="text-slate-500 shrink-0 tabular-nums">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    <span className="break-all">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
