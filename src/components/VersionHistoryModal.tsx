import { X, GitBranch, History, Clock, FileText, ArrowRight } from 'lucide-react';
import type { LauncherApp } from '../types/app';
import { formatVersionTag } from '../utils/versioning';
import { formatBytes } from '../utils/storage';

interface VersionHistoryModalProps {
  app: LauncherApp | null;
  isAdmin: boolean;
  onClose: () => void;
  onEditApp?: (app: LauncherApp) => void;
}

export function VersionHistoryModal({
  app,
  isAdmin,
  onClose,
  onEditApp,
}: VersionHistoryModalProps) {
  if (!app) return null;

  const currentVersionTag = formatVersionTag(app.version);
  const history = app.versionHistory ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-xs"
              style={{ backgroundColor: app.accentColor }}
            >
              {app.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-semibold text-slate-900 dark:text-white">
                  {app.name}
                </h2>
                <span className="rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/80 px-2 py-0.5 text-xs font-mono font-medium text-blue-700 dark:text-blue-300">
                  {currentVersionTag}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Historial de versiones y registro de cambios
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Current Version Card */}
          <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                  {currentVersionTag}
                </span>
                <span className="rounded-md bg-blue-600 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase">
                  Versión actual
                </span>
              </div>
              {app.sizeBytes > 0 && (
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {formatBytes(app.sizeBytes)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>
                Publicada / Actualizada:{' '}
                {new Date(app.createdAt || Date.now()).toLocaleDateString(undefined, {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })}
              </span>
            </div>

            {app.versionNotes ? (
              <div className="pt-2 border-t border-blue-100 dark:border-blue-900/40 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                <div className="flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200 mb-1">
                  <FileText className="h-3 w-3" />
                  <span>Notas de la versión</span>
                </div>
                {app.versionNotes}
              </div>
            ) : (
              <p className="pt-2 border-t border-blue-100 dark:border-blue-900/40 text-xs italic text-slate-400 dark:text-slate-500">
                Sin notas adicionales especificadas para esta versión.
              </p>
            )}
          </div>

          {/* Previous Versions Timeline */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <History className="h-3.5 w-3.5 text-slate-500" />
                <span>Versiones anteriores ({history.length})</span>
              </div>
            </div>

            {history.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No hay versiones previas archivadas. Esta es la versión base de {app.name}.
              </div>
            ) : (
              <div className="relative pl-5 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800 space-y-4">
                {history.map((entry, idx) => (
                  <div key={idx} className="relative">
                    {/* Timeline Dot */}
                    <div className="absolute -left-[17px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-slate-950 bg-slate-400 dark:bg-slate-600" />

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                          {formatVersionTag(entry.version)}
                        </span>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
                          {entry.sizeBytes !== undefined && entry.sizeBytes > 0 && (
                            <span>{formatBytes(entry.sizeBytes)}</span>
                          )}
                          <span>·</span>
                          <span>{new Date(entry.releasedAt).toLocaleDateString()}</span>
                        </div>
                      </div>

                      {entry.notes && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed break-words">
                          {entry.notes}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 px-6 py-4 bg-slate-50/60 dark:bg-slate-900/40">
          <div>
            {isAdmin && onEditApp && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditApp(app);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <GitBranch className="h-3.5 w-3.5" />
                <span>Publicar nueva versión</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
