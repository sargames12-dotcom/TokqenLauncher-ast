import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Plus,
  Search,
  Pin,
  Trash2,
  Pencil,
  LayoutGrid,
  List,
  Sun,
  Moon,
  Layers,
  Clock,
  Star,
  Cpu,
  Code2,
  Package,
  Globe,
  Download,
  Upload,
  Maximize2,
  Minimize2,
  X,
  ArrowLeft,
  Menu,
  RotateCcw,
  ExternalLink,
  Lock,
  LogIn,
  LogOut,
  ShieldCheck,
  Cloud,
  CloudUpload,
  GitBranch,
  History,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type { LauncherApp, RunningInstance, RuntimeType } from './types/app';
import {
  deleteApp,
  exportAppsToJson,
  formatBytes,
  getAllApps,
  importAppsFromJson,
  resetStarterApps,
  saveApp,
  seedStarterAppsIfNeeded,
  triggerArtifactDownload,
} from './utils/storage';
import {
  auth,
  isPrimaryAdminUser,
  signInWithGoogle,
  signOutAdmin,
} from './firebase';
import {
  checkIsAdminRecord,
  createCloudApp,
  deleteCloudApp,
  getLocalLaunchStats,
  recordLocalLaunchStat,
  subscribePublicApps,
  updateCloudApp,
} from './utils/cloudApps';
import { createStarterApps } from './utils/starterWasm';
import { WasmRunnerView } from './components/WasmRunnerView';
import { WebAppRunnerView } from './components/WebAppRunnerView';
import { AddAppModal } from './components/AddAppModal';
import { EditAppModal } from './components/EditAppModal';
import { CommandPalette } from './components/CommandPalette';
import { DownloadAppControl } from './components/DownloadAppControl';
import { AdminExportModal } from './components/AdminExportModal';
import { VersionHistoryModal } from './components/VersionHistoryModal';
import { formatVersionTag } from './utils/versioning';

type NavSection = 'all' | 'pinned' | 'recent' | 'running';
type RuntimeFilter = 'all' | RuntimeType;
type SortMode = 'pinned' | 'recent' | 'name' | 'launches';
type ViewMode = 'grid' | 'list';

const RUNTIME_LABEL: Record<RuntimeType, string> = {
  wasm: 'WebAssembly',
  html: 'HTML / JS',
  bundle: 'Paquete Web',
  url: 'Link / URL',
  download: 'Descargable',
};

function RuntimeIcon({ runtime, className = 'h-4 w-4' }: { runtime: RuntimeType; className?: string }) {
  if (runtime === 'wasm') return <Cpu className={className} />;
  if (runtime === 'html') return <Code2 className={className} />;
  if (runtime === 'bundle') return <Package className={className} />;
  if (runtime === 'download') return <Download className={className} />;
  return <Globe className={className} />;
}

function openUrlInNewTab(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export default function App() {
  const [cloudApps, setCloudApps] = useState<LauncherApp[]>([]);
  const [localApps, setLocalApps] = useState<LauncherApp[]>([]);
  const [launchStats, setLaunchStats] = useState(() => getLocalLaunchStats());
  const [isLoading, setIsLoading] = useState(true);
  const [cloudReady, setCloudReady] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isAuthBusy, setIsAuthBusy] = useState(false);

  const [navSection, setNavSection] = useState<NavSection>('all');
  const [runtimeFilter, setRuntimeFilter] = useState<RuntimeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('pinned');
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    return (localStorage.getItem('appdeck_view_mode') as ViewMode) || 'grid';
  });

  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('appdeck_theme');
    if (saved) return saved === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const [running, setRunning] = useState<RunningInstance[]>([]);
  const [activeInstanceId, setActiveInstanceId] = useState<string | null>(null);
  const [isFullscreenRunner, setIsFullscreenRunner] = useState(false);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<FileList | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [editingApp, setEditingApp] = useState<LauncherApp | null>(null);
  const [versionModalApp, setVersionModalApp] = useState<LauncherApp | null>(null);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isAdminExportOpen, setIsAdminExportOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const importBackupRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3400);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('appdeck_theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  useEffect(() => {
    localStorage.setItem('appdeck_view_mode', viewMode);
  }, [viewMode]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (!user) {
        setIsAdmin(false);
        setAuthReady(true);
        return;
      }
      if (isPrimaryAdminUser(user)) {
        setIsAdmin(true);
        setAuthReady(true);
        return;
      }
      if (user.emailVerified) {
        try {
          const ok = await checkIsAdminRecord(user.uid);
          setIsAdmin(ok);
        } catch {
          setIsAdmin(false);
        }
      } else {
        setIsAdmin(false);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const refreshLocalApps = useCallback(async () => {
    const list = await getAllApps();
    setLocalApps(list.map((item) => ({ ...item, storageScope: 'local' })));
  }, []);

  useEffect(() => {
    if (!authReady) return;
    let active = true;

    const loadLocalFallback = async () => {
      try {
        const seeded = await seedStarterAppsIfNeeded();
        if (active) {
          setLocalApps(seeded.map((item) => ({ ...item, storageScope: 'local' })));
        }
      } catch {
        // Ignore local IndexedDB errors
      }
    };

    void loadLocalFallback();

    const unsubscribe = subscribePublicApps(
      (items) => {
        if (!active) return;
        setCloudApps(items);
        setCloudReady(true);
        setIsLoading(false);
      },
      () => {
        if (!active) return;
        setCloudReady(true);
        setIsLoading(false);
        showToast('No se pudo cargar el catálogo en la nube; mostrando apps locales.');
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authReady, showToast]);

  const apps = useMemo(() => {
    const cloudIds = new Set(cloudApps.map((a) => a.id));
    const filteredLocal = localApps.filter((a) => !cloudIds.has(a.id));
    return [...cloudApps, ...filteredLocal].map((a) => {
      const st = launchStats[a.id];
      return st
        ? {
            ...a,
            launchCount: Math.max(a.launchCount, st.launchCount),
            lastLaunchedAt: st.lastLaunchedAt ?? a.lastLaunchedAt,
          }
        : a;
    });
  }, [cloudApps, localApps, launchStats]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const refreshApps = useCallback(async () => {
    await refreshLocalApps();
  }, [refreshLocalApps]);

  const recordAppLaunch = useCallback(
    async (app: LauncherApp) => {
      const nextStat = recordLocalLaunchStat(app.id);
      setLaunchStats((prev) => ({ ...prev, [app.id]: nextStat }));
      if (app.storageScope !== 'cloud') {
        const updated: LauncherApp = {
          ...app,
          launchCount: app.launchCount + 1,
          lastLaunchedAt: Date.now(),
        };
        await saveApp(updated);
        await refreshLocalApps();
      }
    },
    [refreshLocalApps],
  );

  const handleAdminSignIn = async () => {
    setIsAuthBusy(true);
    try {
      const user = await signInWithGoogle();
      const adminOk =
        isPrimaryAdminUser(user) || (user.emailVerified ? await checkIsAdminRecord(user.uid) : false);
      if (adminOk) {
        showToast(`Sesión iniciada como administrador (${user.email}).`);
      } else {
        showToast('Sesión iniciada (modo solo lectura; esta cuenta no es administrador).');
      }
    } catch {
      showToast('No se completó el inicio de sesión con Google.');
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handleAdminSignOut = async () => {
    await signOutAdmin();
    showToast('Sesión cerrada.');
  };

  const handlePublishStartersToCloud = async () => {
    if (!isAdmin || !currentUser) return;
    try {
      const starters = createStarterApps();
      for (const starter of starters) {
        await createCloudApp({ ...starter, storageScope: 'cloud' }, currentUser.uid);
      }
      showToast('Ejemplos iniciales publicados en la nube para todos.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'No se pudieron publicar los ejemplos.');
    }
  };

  const handlePromoteLocalToCloud = async (app: LauncherApp) => {
    if (!isAdmin || !currentUser) return;
    try {
      await createCloudApp({ ...app, storageScope: 'cloud' }, currentUser.uid);
      await deleteApp(app.id);
      await refreshLocalApps();
      showToast(`"${app.name}" ya es pública para todos en la nube.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'No se pudo subir esta aplicación a la nube.');
    }
  };

  const handleLaunchApp = useCallback(
    async (app: LauncherApp) => {
      if (app.runtime === 'download') {
        const artifact = app.downloads?.desktop ?? app.downloads?.android;
        if (artifact) {
          triggerArtifactDownload(artifact);
          await recordAppLaunch(app);
        }
        return;
      }

      if (app.runtime === 'url' && (app.urlOpenMode ?? 'external') === 'external' && app.url) {
        openUrlInNewTab(app.url);
        await recordAppLaunch(app);
        return;
      }

      // If already running inside Tokqen Launcher, focus existing instance
      const existing = running.find((r) => r.appId === app.id);
      if (existing) {
        setActiveInstanceId(existing.instanceId);
        setNavSection('running');
        setMobileMenuOpen(false);
        return;
      }

      const instance: RunningInstance = {
        instanceId: crypto.randomUUID(),
        appId: app.id,
        startedAt: Date.now(),
        reloadKey: 0,
      };
      setRunning((prev) => [...prev, instance]);
      setActiveInstanceId(instance.instanceId);
      setNavSection('running');
      setMobileMenuOpen(false);

      await recordAppLaunch(app);
    },
    [recordAppLaunch, running],
  );

  const handleCloseInstance = useCallback(
    (instanceId: string) => {
      setRunning((prev) => {
        const next = prev.filter((r) => r.instanceId !== instanceId);
        if (activeInstanceId === instanceId) {
          setActiveInstanceId(next.length > 0 ? next[next.length - 1].instanceId : null);
          if (next.length === 0) {
            setNavSection('all');
            setIsFullscreenRunner(false);
          }
        }
        return next;
      });
    },
    [activeInstanceId],
  );

  const handleReloadInstance = useCallback((instanceId: string) => {
    setRunning((prev) =>
      prev.map((r) => (r.instanceId === instanceId ? { ...r, reloadKey: r.reloadKey + 1 } : r)),
    );
  }, []);

  const handleTogglePin = async (app: LauncherApp) => {
    const updated = { ...app, pinned: !app.pinned };
    if (app.storageScope === 'cloud') {
      if (!isAdmin) return;
      await updateCloudApp(updated);
      return;
    }
    await saveApp(updated);
    await refreshLocalApps();
  };

  const handleDeleteApp = async (app: LauncherApp) => {
    if (app.storageScope === 'cloud' && !isAdmin) return;
    setRunning((prev) => {
      const next = prev.filter((r) => r.appId !== app.id);
      if (activeInstanceId && !next.some((r) => r.instanceId === activeInstanceId)) {
        setActiveInstanceId(next[0]?.instanceId ?? null);
      }
      return next;
    });
    if (app.storageScope === 'cloud') {
      await deleteCloudApp(app.id);
    } else {
      await deleteApp(app.id);
      await refreshLocalApps();
    }
    showToast(`"${app.name}" eliminada.`);
  };

  const materializeLocalPendingFiles = async (app: LauncherApp): Promise<LauncherApp> => {
    const next: LauncherApp = { ...app, storageScope: 'local' };
    delete next.pendingWasmFile;
    delete next.pendingHtmlFile;
    delete next.pendingBundleFile;
    if (next.downloads) {
      const dl = { ...next.downloads };
      for (const platform of ['desktop', 'android'] as const) {
        const art = dl[platform];
        if (art?.pendingFile) {
          const buf = await art.pendingFile.arrayBuffer();
          dl[platform] = {
            platform,
            label: art.label,
            fileName: art.fileName || art.pendingFile.name,
            fileSize: art.fileSize ?? art.pendingFile.size,
            fileContent: buf,
          };
        }
      }
      next.downloads = dl;
    }
    return next;
  };

  const handleAddApp = async (
    newApp: LauncherApp,
    launchImmediately: boolean,
    targetScope: 'cloud' | 'local',
    onProgress?: (label: string, percent: number) => void,
  ) => {
    if (targetScope === 'cloud' && isAdmin && currentUser) {
      const prepared = await createCloudApp(
        { ...newApp, storageScope: 'cloud', authorUid: currentUser.uid },
        currentUser.uid,
        onProgress,
      );
      setDroppedFiles(null);
      if (launchImmediately) {
        await handleLaunchApp(prepared);
      } else {
        showToast(`"${newApp.name}" publicada en la nube para todos.`);
      }
      return;
    }

    const localDoc = await materializeLocalPendingFiles(newApp);
    await saveApp(localDoc);
    await refreshLocalApps();
    setDroppedFiles(null);
    if (launchImmediately) {
      await handleLaunchApp(localDoc);
    } else {
      showToast(`"${newApp.name}" guardada en este navegador.`);
    }
  };

  const handleUpdateApp = async (
    updated: LauncherApp,
    onProgress?: (label: string, percent: number) => void,
  ) => {
    if (updated.storageScope === 'cloud') {
      if (!isAdmin) return;
      await updateCloudApp(updated, onProgress);
    } else {
      const localDoc = await materializeLocalPendingFiles(updated);
      await saveApp(localDoc);
      await refreshLocalApps();
    }
    const inst = running.find((r) => r.appId === updated.id);
    if (inst) {
      handleReloadInstance(inst.instanceId);
    }
    showToast(`Cambios guardados en "${updated.name}".`);
  };

  const handleExportBackup = () => {
    const json = exportAppsToJson(apps);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tokqen-launcher-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Respaldo exportado en formato JSON.');
  };

  const handleExportHostingCatalog = () => {
    const json = exportAppsToJson(apps);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'catalog.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('catalog.json descargado. Ponlo en public/ o dist/ de tu hosting.');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const count = await importAppsFromJson(text);
      await refreshApps();
      showToast(`Se importaron ${count} aplicaciones.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error al importar el respaldo.');
    }
  };

  const handleRestoreStarters = async () => {
    await resetStarterApps();
    await refreshApps();
    showToast('Aplicaciones de ejemplo restauradas.');
  };

  const filteredApps = useMemo(() => {
    let list = [...apps];
    if (navSection === 'pinned') {
      list = list.filter((a) => a.pinned);
    } else if (navSection === 'recent') {
      list = list.filter((a) => a.lastLaunchedAt !== null);
    }

    if (runtimeFilter !== 'all') {
      list = list.filter((a) => a.runtime === runtimeFilter);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.category.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q),
      );
    }

    list.sort((a, b) => {
      if (sortMode === 'pinned') {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.createdAt - a.createdAt;
      }
      if (sortMode === 'recent') {
        return (b.lastLaunchedAt ?? 0) - (a.lastLaunchedAt ?? 0);
      }
      if (sortMode === 'launches') {
        return b.launchCount - a.launchCount;
      }
      return a.name.localeCompare(b.name, 'es');
    });

    return list;
  }, [apps, navSection, runtimeFilter, searchQuery, sortMode]);

  const activeInstance = running.find((r) => r.instanceId === activeInstanceId) ?? null;
  const activeRunningApp = activeInstance
    ? apps.find((a) => a.id === activeInstance.appId) ?? null
    : null;

  const pinnedCount = apps.filter((a) => a.pinned).length;
  const recentCount = apps.filter((a) => a.lastLaunchedAt !== null).length;

  const breadcrumbLabel =
    navSection === 'running' && activeRunningApp
      ? `En ejecución / ${activeRunningApp.name}`
      : navSection === 'pinned'
        ? 'Biblioteca / Fijadas'
        : navSection === 'recent'
          ? 'Biblioteca / Recientes'
          : navSection === 'running'
            ? 'En ejecución'
            : 'Biblioteca';

  return (
    <div
      className="flex h-screen w-full overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsDraggingOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          setDroppedFiles(e.dataTransfer.files);
          setIsAddOpen(true);
        }
      }}
    >
      {/* Global Drag & Drop Overlay */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-blue-600/15 backdrop-blur-xs border-2 border-dashed border-blue-600 pointer-events-none">
          <div className="rounded-2xl border border-blue-300 dark:border-blue-800 bg-white dark:bg-slate-900 px-8 py-6 text-center shadow-xl">
            <p className="text-base font-semibold text-slate-900 dark:text-white">
              Suelta aquí tu aplicación
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Detecta automáticamente archivos .wasm, .html o paquetes .zip
            </p>
          </div>
        </div>
      )}

      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      {!isFullscreenRunner && (
        <aside
          className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-transform lg:static lg:translate-x-0 ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {/* Brand */}
          <div className="flex h-14 items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5">
            <button
              type="button"
              onClick={() => {
                setNavSection('all');
                setMobileMenuOpen(false);
              }}
              className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
            >
              Tokqen Launcher
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-md p-1 text-slate-500 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Primary Nav */}
          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setNavSection('all');
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  navSection === 'all'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Layers className="h-4 w-4" />
                  Biblioteca
                </span>
                <span className="text-xs text-slate-400 tabular-nums">{apps.length}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setNavSection('pinned');
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  navSection === 'pinned'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Star className="h-4 w-4" />
                  Fijadas
                </span>
                <span className="text-xs text-slate-400 tabular-nums">{pinnedCount}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setNavSection('recent');
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  navSection === 'recent'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Clock className="h-4 w-4" />
                  Recientes
                </span>
                <span className="text-xs text-slate-400 tabular-nums">{recentCount}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setNavSection('running');
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  navSection === 'running'
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Play className="h-4 w-4" />
                  En ejecución
                </span>
                <span className="text-xs tabular-nums font-medium">{running.length}</span>
              </button>
            </nav>

            {/* Runtime Filter */}
            <div>
              <div className="px-3 pb-2 text-xs font-medium text-slate-400 dark:text-slate-500">
                Entorno
              </div>
              <div className="space-y-0.5">
                {(
                  [
                    { id: 'all', label: 'Todos los entornos' },
                    { id: 'wasm', label: 'WebAssembly (.wasm)' },
                    { id: 'html', label: 'HTML / Código' },
                    { id: 'bundle', label: 'Paquetes ZIP / Carpeta' },
                    { id: 'url', label: 'Links / URL' },
                    { id: 'download', label: 'Descargables (PC/Android)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setRuntimeFilter(item.id);
                      if (navSection === 'running') setNavSection('all');
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center rounded-lg px-3 py-1.5 text-left text-xs font-medium transition-colors ${
                      runtimeFilter === item.id && navSection !== 'running'
                        ? 'text-blue-600 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Sidebar Footer: Backup & Hosting */}
          <div className="border-t border-slate-200 dark:border-slate-800 p-3 space-y-1">
            <button
              type="button"
              onClick={handleExportHostingCatalog}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
            >
              <Globe className="h-3.5 w-3.5" />
              Exportar catalog.json
            </button>
            <button
              type="button"
              onClick={handleExportBackup}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar respaldo
            </button>
            <button
              type="button"
              onClick={() => importBackupRef.current?.click()}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar respaldo
            </button>
            <button
              type="button"
              onClick={() => void handleRestoreStarters()}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restaurar ejemplos
            </button>
            <input
              ref={importBackupRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.[0]) {
                  void handleImportBackup(e.target.files[0]);
                  e.target.value = '';
                }
              }}
            />
          </div>
        </aside>
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Top Bar */}
        {!isFullscreenRunner && (
          <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-5">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-md p-1.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden"
                aria-label="Abrir menú"
              >
                <Menu className="h-5 w-5" />
              </button>
              <span className="truncate text-sm font-medium text-slate-700 dark:text-slate-200">
                {breadcrumbLabel}
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {currentUser ? (
                <div className="flex items-center gap-2">
                  <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    {isAdmin && <ShieldCheck className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />}
                    <span>{isAdmin ? 'Admin' : currentUser.email}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleAdminSignOut()}
                    title="Cerrar sesión"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Salir</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isAuthBusy}
                  onClick={() => void handleAdminSignIn()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Acceso Admin
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setDroppedFiles(null);
                  setIsAddOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                Añadir aplicación
              </button>
            </div>
          </header>
        )}

        {/* Library View */}
        {navSection !== 'running' && (
          <main className="flex-1 overflow-y-auto px-6 py-6 lg:px-8">
            <div className="mx-auto max-w-6xl space-y-6">
              {/* Hero / Intro row */}
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                    Tus aplicaciones en un solo lugar
                  </h1>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Ejecuta módulos WebAssembly (.wasm), paquetes HTML/ZIP o enlaces web sin salir del navegador.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isAdmin && cloudReady && cloudApps.length === 0 && (
                    <button
                      type="button"
                      onClick={() => void handlePublishStartersToCloud()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950 transition-colors whitespace-nowrap shrink-0"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      Publicar ejemplos en la nube
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsDark((d) => !d)}
                    aria-label="Cambiar tema claro u oscuro"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                    {isDark ? 'Modo claro' : 'Modo oscuro'}
                  </button>
                </div>
              </div>

              {/* Workspace Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="flex flex-1 items-center gap-2 min-w-[240px] max-w-md">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar aplicaciones..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-2 pl-9 pr-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsPaletteOpen(true)}
                    className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
                    title="Abrir lanzador rápido"
                  >
                    Ctrl+K
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <select
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    aria-label="Ordenar aplicaciones"
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="pinned">Fijadas primero</option>
                    <option value="recent">Usadas recientemente</option>
                    <option value="launches">Más ejecutadas</option>
                    <option value="name">Nombre (A–Z)</option>
                  </select>

                  <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="Vista en cuadrícula"
                      className={`rounded-md p-1.5 transition-colors ${
                        viewMode === 'grid'
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      aria-label="Vista en tabla"
                      className={`rounded-md p-1.5 transition-colors ${
                        viewMode === 'list'
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <List className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Loading / Empty / Populated */}
              {isLoading ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredApps.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/40 px-6 py-14 text-center">
                  <p className="text-base font-semibold text-slate-900 dark:text-white">
                    No hay aplicaciones que coincidan
                  </p>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Arrastra un archivo .wasm, .html o .zip a esta ventana, o crea una aplicación nueva.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setRuntimeFilter('all');
                      setNavSection('all');
                    }}
                    className="mt-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Limpiar filtros
                  </button>
                </div>
              ) : viewMode === 'grid' ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredApps.map((app) => {
                    const isOpenNow = running.some((r) => r.appId === app.id);
                    return (
                      <article
                        key={app.id}
                        className="group flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 transition-colors hover:border-slate-300 dark:hover:border-slate-700"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white font-display text-sm font-bold"
                              style={{ backgroundColor: app.accentColor }}
                            >
                              {app.name.slice(0, 2).toUpperCase()}
                            </div>

                            {(app.storageScope !== 'cloud' || isAdmin) && (
                              <div className="flex items-center gap-1">
                                {isAdmin && app.storageScope !== 'cloud' && (
                                  <button
                                    type="button"
                                    onClick={() => void handlePromoteLocalToCloud(app)}
                                    title="Publicar en la nube para todos"
                                    className="rounded-md p-1.5 text-slate-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                                  >
                                    <CloudUpload className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleTogglePin(app)}
                                  title={app.pinned ? 'Desfijar' : 'Fijar arriba'}
                                  className={`rounded-md p-1.5 transition-colors ${
                                    app.pinned
                                      ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                      : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                                  }`}
                                >
                                  <Pin className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setVersionModalApp(app)}
                                  title="Historial de versiones y notas"
                                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                                >
                                  <History className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingApp(app)}
                                  title="Editar"
                                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteApp(app)}
                                  title="Eliminar"
                                  className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="mt-4 flex items-center justify-between gap-2">
                            <h2 className="truncate text-base font-semibold text-slate-900 dark:text-white">
                              {app.name}
                            </h2>
                            <button
                              type="button"
                              onClick={() => setVersionModalApp(app)}
                              title="Ver historial de versiones"
                              className="shrink-0 inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800/80 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-600 dark:hover:text-blue-400 border border-slate-200/80 dark:border-slate-700/80 px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-600 dark:text-slate-300 transition-colors"
                            >
                              <GitBranch className="h-2.5 w-2.5" />
                              <span>{formatVersionTag(app.version)}</span>
                            </button>
                          </div>
                          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                            {app.description}
                          </p>
                        </div>

                        <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800/80 space-y-3">
                          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                            <RuntimeIcon runtime={app.runtime} className="h-3.5 w-3.5 shrink-0" />
                            <span>{RUNTIME_LABEL[app.runtime]}</span>
                            <span aria-hidden="true">·</span>
                            <span>{app.category}</span>
                            {app.storageScope === 'cloud' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <Cloud className="h-3 w-3 shrink-0 text-blue-500" />
                                <span>Nube</span>
                              </>
                            )}
                            {app.sizeBytes > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{formatBytes(app.sizeBytes)}</span>
                              </>
                            )}
                            {app.downloads?.desktop && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>PC</span>
                              </>
                            )}
                            {app.downloads?.android && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Android</span>
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            {app.runtime === 'url' &&
                            (app.urlOpenMode ?? 'external') === 'external' &&
                            app.url ? (
                              <a
                                href={app.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => void recordAppLaunch(app)}
                                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Abrir enlace
                              </a>
                            ) : app.runtime !== 'download' ? (
                              <button
                                type="button"
                                onClick={() => void handleLaunchApp(app)}
                                className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                                  isOpenNow
                                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-950'
                                    : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white'
                                }`}
                              >
                                <Play className="h-3.5 w-3.5" />
                                {isOpenNow ? 'Ir a la sesión abierta' : 'Ejecutar'}
                              </button>
                            ) : null}
                            <DownloadAppControl
                              app={app}
                              menuPlacement="top"
                              onDownloaded={(art) =>
                                showToast(`Descargando ${art.label || art.fileName || 'aplicación'}...`)
                              }
                            />
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3 font-medium">Aplicación</th>
                        <th className="px-4 py-3 font-medium">Versión</th>
                        <th className="px-4 py-3 font-medium">Entorno</th>
                        <th className="px-4 py-3 font-medium">Categoría</th>
                        <th className="px-4 py-3 text-right font-medium">Tamaño</th>
                        <th className="px-4 py-3 text-right font-medium">Usos</th>
                        <th className="px-4 py-3 text-right font-medium">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredApps.map((app) => (
                        <tr key={app.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-3">
                              <div
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] font-bold text-white"
                                style={{ backgroundColor: app.accentColor }}
                              >
                                {app.name.slice(0, 2).toUpperCase()}
                              </div>
                              <span className="font-medium text-slate-900 dark:text-white truncate max-w-[220px]">
                                {app.name}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() => setVersionModalApp(app)}
                              title="Ver historial de versiones"
                              className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-600 dark:hover:text-blue-400 border border-slate-200/70 dark:border-slate-700/70 px-2 py-0.5 text-xs font-mono font-medium text-slate-700 dark:text-slate-300 transition-colors"
                            >
                              <GitBranch className="h-3 w-3" />
                              <span>{formatVersionTag(app.version)}</span>
                            </button>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {RUNTIME_LABEL[app.runtime]}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                            {app.category}
                          </td>
                          <td className="px-4 py-2.5 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums font-mono">
                            {app.sizeBytes > 0 ? formatBytes(app.sizeBytes) : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums font-mono">
                            {app.launchCount}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <DownloadAppControl
                                app={app}
                                compact
                                menuPlacement="bottom"
                                onDownloaded={(art) =>
                                  showToast(`Descargando ${art.label || art.fileName || 'aplicación'}...`)
                                }
                              />
                              {app.runtime === 'url' &&
                              (app.urlOpenMode ?? 'external') === 'external' &&
                              app.url ? (
                                <a
                                  href={app.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => void recordAppLaunch(app)}
                                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-slate-100 px-3 py-1 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white whitespace-nowrap"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  Abrir
                                </a>
                              ) : app.runtime !== 'download' ? (
                                <button
                                  type="button"
                                  onClick={() => void handleLaunchApp(app)}
                                  className="rounded-md bg-slate-900 dark:bg-slate-100 px-3 py-1 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white whitespace-nowrap"
                                >
                                  Ejecutar
                                </button>
                              ) : null}
                              {(app.storageScope !== 'cloud' || isAdmin) && (
                                <>
                                  {isAdmin && app.storageScope !== 'cloud' && (
                                    <button
                                      type="button"
                                      onClick={() => void handlePromoteLocalToCloud(app)}
                                      className="rounded-md p-1.5 text-slate-400 hover:text-blue-600"
                                      title="Publicar en la nube"
                                    >
                                      <CloudUpload className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setEditingApp(app)}
                                    className="rounded-md p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                                    title="Editar"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteApp(app)}
                                    className="rounded-md p-1.5 text-slate-400 hover:text-red-600"
                                    title="Eliminar"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </main>
        )}

        {/* Running Stage (Mounted persistently whenever there are running apps) */}
        <section
          className={`flex-1 flex-col min-h-0 ${
            navSection === 'running' ? 'flex' : 'hidden'
          }`}
        >
          {running.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <p className="text-base font-semibold text-slate-900 dark:text-white">
                No hay aplicaciones ejecutándose ahora
              </p>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Abre cualquier módulo WebAssembly o aplicación web desde tu biblioteca para usarla aquí.
              </p>
              <button
                type="button"
                onClick={() => setNavSection('all')}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                <ArrowLeft className="h-4 w-4" />
                Volver a la biblioteca
              </button>
            </div>
          ) : (
            <>
              {/* Active Tabs Bar */}
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 px-4 py-2">
                <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsFullscreenRunner(false);
                      setNavSection('all');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Biblioteca
                  </button>

                  {running.map((inst) => {
                    const instApp = apps.find((a) => a.id === inst.appId);
                    if (!instApp) return null;
                    const isCurrent = inst.instanceId === activeInstanceId;
                    return (
                      <div
                        key={inst.instanceId}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors shrink-0 ${
                          isCurrent
                            ? 'border-blue-500/40 bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                            : 'border-transparent bg-slate-200/60 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveInstanceId(inst.instanceId)}
                          className="flex items-center gap-2 whitespace-nowrap"
                        >
                          <RuntimeIcon runtime={instApp.runtime} className="h-3.5 w-3.5" />
                          <span className="max-w-[160px] truncate">{instApp.name}</span>
                          <span className="text-[10px] font-mono text-slate-400">
                            {formatVersionTag(instApp.version)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCloseInstance(inst.instanceId)}
                          title="Cerrar instancia"
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeRunningApp && (
                    <>
                      <button
                        type="button"
                        onClick={() => setVersionModalApp(activeRunningApp)}
                        title="Ver historial de versiones y notas"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <GitBranch className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        <span>{formatVersionTag(activeRunningApp.version)}</span>
                      </button>
                      <DownloadAppControl
                        app={activeRunningApp}
                        menuPlacement="bottom"
                        onDownloaded={(art) =>
                          showToast(`Descargando ${art.label || art.fileName || 'aplicación'}...`)
                        }
                      />
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsFullscreenRunner((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {isFullscreenRunner ? (
                      <>
                        <Minimize2 className="h-3.5 w-3.5" />
                        Salir de pantalla completa
                      </>
                    ) : (
                      <>
                        <Maximize2 className="h-3.5 w-3.5" />
                        Pantalla completa
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Mounted Instance Viewports */}
              <div className="relative flex-1 min-h-0">
                {running.map((inst) => {
                  const instApp = apps.find((a) => a.id === inst.appId);
                  if (!instApp) return null;
                  const visible = inst.instanceId === activeInstanceId;
                  return (
                    <div
                      key={inst.instanceId}
                      className={`h-full w-full ${visible ? 'block' : 'hidden'}`}
                    >
                      {instApp.runtime === 'wasm' ? (
                        <WasmRunnerView app={instApp} reloadKey={inst.reloadKey} />
                      ) : (
                        <WebAppRunnerView
                          app={instApp}
                          reloadKey={inst.reloadKey}
                          onReload={() => handleReloadInstance(inst.instanceId)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Modals */}
      <AddAppModal
        isOpen={isAddOpen}
        isAdmin={isAdmin}
        onClose={() => {
          setIsAddOpen(false);
          setDroppedFiles(null);
        }}
        onAddApp={handleAddApp}
        initialDroppedFiles={droppedFiles}
      />

      <EditAppModal
        key={editingApp?.id ?? 'none'}
        app={editingApp}
        onClose={() => setEditingApp(null)}
        onSave={handleUpdateApp}
      />

      <VersionHistoryModal
        key={versionModalApp?.id ?? 'none'}
        app={versionModalApp}
        isAdmin={isAdmin}
        onClose={() => setVersionModalApp(null)}
        onEditApp={(targetApp) => setEditingApp(targetApp)}
      />

      <CommandPalette
        isOpen={isPaletteOpen}
        apps={apps}
        onClose={() => setIsPaletteOpen(false)}
        onLaunch={(app) => void handleLaunchApp(app)}
      />

      <AdminExportModal
        isOpen={isAdminExportOpen}
        apps={apps}
        onClose={() => setIsAdminExportOpen(false)}
        onDownloaded={(msg) => showToast(msg)}
      />

      {/* Corner Admin Source Export Button */}
      {!isFullscreenRunner && (
        <button
          type="button"
          onClick={() => setIsAdminExportOpen(true)}
          title="Exportar código fuente de Tokqen Launcher (Admin)"
          className="fixed bottom-4 right-4 z-30 inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 shadow-md backdrop-blur-xs hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          <Lock className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
          Código fuente
        </button>
      )}

      {/* Toast */}
      {toastMessage && (
        <div className="fixed bottom-16 right-4 z-50 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-white px-4 py-2.5 text-xs font-medium text-white dark:text-slate-900 shadow-lg">
          {toastMessage}
        </div>
      )}
    </div>
  );
}
