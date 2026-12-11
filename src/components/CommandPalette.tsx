import { useEffect, useMemo, useState } from 'react';
import { Search, Play, CornerDownLeft, ExternalLink } from 'lucide-react';
import type { LauncherApp } from '../types/app';

interface CommandPaletteProps {
  isOpen: boolean;
  apps: LauncherApp[];
  onClose: () => void;
  onLaunch: (app: LauncherApp) => void;
}

const RUNTIME_LABELS: Record<LauncherApp['runtime'], string> = {
  wasm: 'WebAssembly',
  html: 'HTML / JS',
  bundle: 'Paquete Web',
  url: 'Link / URL',
  download: 'Descargable',
};

export function CommandPalette({ isOpen, apps, onClose, onLaunch }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps.slice(0, 8);
    return apps
      .filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.category.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [apps, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [filtered.length]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 pt-[14vh] p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3.5">
          <Search className="h-4 w-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(0, i - 1));
              }
              if (e.key === 'Enter' && filtered[selectedIndex]) {
                onLaunch(filtered[selectedIndex]);
                onClose();
              }
            }}
            placeholder="Buscar y lanzar aplicación..."
            className="w-full bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <span className="text-xs font-mono text-slate-400">ESC</span>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No se encontraron aplicaciones con ese criterio.
            </div>
          ) : (
            filtered.map((app, idx) => (
              <button
                key={app.id}
                type="button"
                onClick={() => {
                  onLaunch(app);
                  onClose();
                }}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left transition-colors ${
                  idx === selectedIndex
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-white'
                    : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white"
                    style={{ backgroundColor: app.accentColor }}
                  >
                    {app.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{app.name}</div>
                    <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {RUNTIME_LABELS[app.runtime]} · {app.category}
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-slate-400 shrink-0">
                  {idx === selectedIndex ? (
                    <CornerDownLeft className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  ) : app.runtime === 'url' && (app.urlOpenMode ?? 'external') === 'external' ? (
                    <ExternalLink className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
