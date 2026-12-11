import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  Terminal,
  FunctionSquare,
  Grid2x2,
  Cpu,
  Trash2,
  Download,
} from 'lucide-react';
import type { LauncherApp, WasmMode } from '../types/app';
import { inspectWasmModule, runWasiOrWasm, type WasmInspection } from '../utils/wasiRuntime';
import { formatBytes } from '../utils/storage';
import { fetchRemoteAssetWithFallback } from '../utils/fileUploader';

interface WasmRunnerViewProps {
  app: LauncherApp;
  reloadKey: number;
}

type RunnerTab = 'wasi' | 'functions' | 'canvas' | 'memory';

interface CallHistoryItem {
  id: string;
  fnName: string;
  args: number[];
  result: string;
  durationMs: number;
}

export function WasmRunnerView({ app, reloadKey }: WasmRunnerViewProps) {
  const initialTab: RunnerTab =
    app.wasmMode === 'canvas' ? 'canvas' : app.wasmMode === 'library' ? 'functions' : 'wasi';

  const [activeTab, setActiveTab] = useState<RunnerTab>(initialTab);
  const [inspection, setInspection] = useState<WasmInspection | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // WASI state
  const [argsInput, setArgsInput] = useState('');
  const [stdinInput, setStdinInput] = useState('');
  const [stdoutLines, setStdoutLines] = useState<string[]>([]);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [lastDurationMs, setLastDurationMs] = useState<number | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  // Function caller state
  const [exportedFns, setExportedFns] = useState<
    Array<{ name: string; fn: (...args: number[]) => unknown; argCount: number }>
  >([]);
  const [selectedFn, setSelectedFn] = useState<string>('');
  const [fnArgs, setFnArgs] = useState<string[]>(['10', '0', '0', '0']);
  const [callHistory, setCallHistory] = useState<CallHistoryItem[]>([]);

  // Memory & Canvas state
  const [memoryRef, setMemoryRef] = useState<WebAssembly.Memory | null>(null);
  const [memoryOffset, setMemoryOffset] = useState(0);
  const [canvasSeed, setCanvasSeed] = useState(12);
  const [isAnimatingCanvas, setIsAnimatingCanvas] = useState(false);
  const [canvasFnName, setCanvasFnName] = useState<string>('render');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const resolvedBinaryRef = useRef<ArrayBuffer | null>(app.wasmBinary ?? null);

  const bootModule = useCallback(async () => {
    let binary = app.wasmBinary ?? resolvedBinaryRef.current;
    if (!binary && app.wasmUrl) {
      setIsRunning(true);
      setErrorMsg(null);
      try {
        const res = await fetchRemoteAssetWithFallback(app.wasmUrl);
        if (!res.ok) {
          throw new Error(`No se pudo descargar el binario WASM (${res.status}).`);
        }
        binary = await res.arrayBuffer();
        resolvedBinaryRef.current = binary;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar el binario WebAssembly.');
        setIsRunning(false);
        return;
      }
    }

    if (!binary) {
      setErrorMsg('Este módulo no contiene datos binarios .wasm.');
      return;
    }
    setErrorMsg(null);
    setIsRunning(true);
    setStdoutLines([]);

    try {
      const info = await inspectWasmModule(binary);
      setInspection(info);

      const parsedArgs = argsInput.trim() ? argsInput.trim().split(/\s+/) : [];
      const outChunks: string[] = [];

      const res = await runWasiOrWasm(binary, {
        args: parsedArgs,
        stdinText: stdinInput,
        onStdout: (txt) => outChunks.push(txt),
        onStderr: (txt) => outChunks.push(`[stderr] ${txt}`),
      });

      setStdoutLines(outChunks.length ? outChunks : []);
      setExitCode(res.exitCode);
      setLastDurationMs(res.durationMs);
      setMemoryRef(res.memory);
      setExportedFns(res.exportedFunctions);

      if (res.exportedFunctions.length > 0) {
        const preferred =
          res.exportedFunctions.find((f) => f.name === app.wasmDefaultFn) ??
          res.exportedFunctions.find((f) => f.name !== '_start') ??
          res.exportedFunctions[0];
        setSelectedFn((prev) =>
          res.exportedFunctions.some((f) => f.name === prev) ? prev : preferred.name,
        );

        const renderCandidate = res.exportedFunctions.find((f) =>
          ['render', 'draw', 'frame'].includes(f.name),
        );
        if (renderCandidate) {
          setCanvasFnName(renderCandidate.name);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al ejecutar el módulo WebAssembly.');
    } finally {
      setIsRunning(false);
    }
  }, [app.wasmBinary, app.wasmUrl, app.wasmDefaultFn, argsInput, stdinInput]);

  useEffect(() => {
    resolvedBinaryRef.current = app.wasmBinary ?? null;
    void bootModule();
  }, [app.id, app.wasmBinary, app.wasmUrl, reloadKey]);

  const paintCanvasFrame = useCallback(
    (seedValue: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !memoryRef) return;
      const fnObj = exportedFns.find((f) => f.name === canvasFnName);
      if (!fnObj) return;

      const width = canvas.width;
      const height = canvas.height;
      const t0 = performance.now();
      const ret = fnObj.fn(width, height, seedValue);
      const dt = performance.now() - t0;
      setLastDurationMs(dt);

      const ptr = typeof ret === 'number' && ret >= 0 ? ret : 0;
      const byteLength = width * height * 4;
      if (ptr + byteLength <= memoryRef.buffer.byteLength) {
        const pixels = new Uint8ClampedArray(memoryRef.buffer, ptr, byteLength);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const imgData = new ImageData(new Uint8ClampedArray(pixels), width, height);
          ctx.putImageData(imgData, 0, 0);
        }
      }
    },
    [canvasFnName, exportedFns, memoryRef],
  );

  useEffect(() => {
    if (activeTab === 'canvas' && memoryRef && exportedFns.some((f) => f.name === canvasFnName)) {
      paintCanvasFrame(canvasSeed);
    }
  }, [activeTab, canvasSeed, canvasFnName, exportedFns, memoryRef, paintCanvasFrame]);

  useEffect(() => {
    if (!isAnimatingCanvas || activeTab !== 'canvas') return;
    let raf = 0;
    const tick = () => {
      setCanvasSeed((s) => (s + 1) % 10000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isAnimatingCanvas, activeTab]);

  const handleInvokeFunction = () => {
    const fnEntry = exportedFns.find((f) => f.name === selectedFn);
    if (!fnEntry) return;
    const numericArgs = Array.from({ length: fnEntry.argCount }, (_, idx) => {
      const n = Number(fnArgs[idx] ?? 0);
      return Number.isFinite(n) ? n : 0;
    });
    const t0 = performance.now();
    try {
      const result = fnEntry.fn(...numericArgs);
      const dt = performance.now() - t0;
      setCallHistory((prev) => [
        {
          id: crypto.randomUUID(),
          fnName: fnEntry.name,
          args: numericArgs,
          result: String(result ?? 'void'),
          durationMs: dt,
        },
        ...prev.slice(0, 29),
      ]);
    } catch (err) {
      setCallHistory((prev) => [
        {
          id: crypto.randomUUID(),
          fnName: fnEntry.name,
          args: numericArgs,
          result: `Error: ${err instanceof Error ? err.message : String(err)}`,
          durationMs: performance.now() - t0,
        },
        ...prev.slice(0, 29),
      ]);
    }
  };

  const handleDownloadWasm = () => {
    const binary = app.wasmBinary ?? resolvedBinaryRef.current;
    if (binary) {
      const blob = new Blob([binary], { type: 'application/wasm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${app.name.toLowerCase().replace(/\s+/g, '-')}.wasm`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    if (app.wasmUrl) {
      const a = document.createElement('a');
      a.href = app.wasmUrl;
      a.download = `${app.name.toLowerCase().replace(/\s+/g, '-')}.wasm`;
      a.click();
    }
  };

  const currentFn = exportedFns.find((f) => f.name === selectedFn);

  const renderHexDump = () => {
    if (!memoryRef) {
      return (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Este módulo no exporta memoria lineal.
        </p>
      );
    }
    const bytes = new Uint8Array(memoryRef.buffer);
    const safeOffset = Math.min(Math.max(0, memoryOffset), Math.max(0, bytes.length - 256));
    const slice = bytes.subarray(safeOffset, safeOffset + 256);
    const rows: string[] = [];
    for (let i = 0; i < slice.length; i += 16) {
      const addr = (safeOffset + i).toString(16).padStart(6, '0');
      const chunk = slice.subarray(i, i + 16);
      const hex = Array.from(chunk)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(' ')
        .padEnd(47, ' ');
      const ascii = Array.from(chunk)
        .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
        .join('');
      rows.push(`${addr}  ${hex}  |${ascii}|`);
    }
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            Total asignado: {formatBytes(bytes.byteLength)} ({bytes.byteLength / 65536} páginas de 64 KB)
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-600 dark:text-slate-400">Desplazamiento (bytes):</label>
            <input
              type="number"
              step={256}
              min={0}
              max={Math.max(0, bytes.length - 256)}
              value={safeOffset}
              onChange={(e) => setMemoryOffset(Number(e.target.value) || 0)}
              className="w-28 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
        <pre className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 p-4 text-xs leading-relaxed text-slate-200 font-mono">
          {rows.join('\n')}
        </pre>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      {/* Sub-toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3 bg-slate-50/70 dark:bg-slate-900/60">
        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('wasi')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'wasi'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            Consola WASI
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('functions')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'functions'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FunctionSquare className="h-3.5 w-3.5" />
            Funciones ({exportedFns.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('canvas')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'canvas'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Grid2x2 className="h-3.5 w-3.5" />
            Lienzo Pixel
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('memory')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'memory'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            Memoria e Inspección
          </button>
        </div>

        <div className="flex items-center gap-3">
          {lastDurationMs !== null && (
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums font-mono">
              {lastDurationMs.toFixed(2)} ms
              {exitCode !== null ? ` · Código salida: ${exitCode}` : ''}
            </span>
          )}
          <button
            type="button"
            onClick={handleDownloadWasm}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Descargar .wasm
          </button>
          <button
            type="button"
            onClick={() => void bootModule()}
            disabled={isRunning}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reejecutar
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="m-5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {activeTab === 'wasi' && (
          <div className="mx-auto max-w-4xl space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Argumentos CLI (separados por espacio)
                </label>
                <input
                  type="text"
                  value={argsInput}
                  onChange={(e) => setArgsInput(e.target.value)}
                  placeholder="Ej: --modo=rapido archivo.txt"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Entrada estándar (stdin)
                </label>
                <input
                  type="text"
                  value={stdinInput}
                  onChange={(e) => setStdinInput(e.target.value)}
                  placeholder="Texto disponible para fd_read..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
                <span className="text-xs font-medium text-slate-300">Salida del proceso (stdout / stderr)</span>
                <button
                  type="button"
                  onClick={() => setStdoutLines([])}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Limpiar
                </button>
              </div>
              <pre className="min-h-[260px] max-h-[420px] overflow-y-auto p-4 text-xs leading-relaxed text-emerald-300 font-mono whitespace-pre-wrap">
                {stdoutLines.length > 0
                  ? stdoutLines.join('')
                  : inspection?.hasStart
                    ? '(El programa terminó sin emitir texto en stdout.)'
                    : 'Este módulo es una librería de funciones exportadas (sin punto de entrada _start). Cambia a la pestaña "Funciones" o "Lienzo Pixel" para interactuar con él.'}
              </pre>
            </div>
          </div>
        )}

        {activeTab === 'functions' && (
          <div className="mx-auto max-w-4xl space-y-6">
            {exportedFns.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No se detectaron funciones exportadas en este binario WebAssembly.
              </p>
            ) : (
              <>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 p-5 space-y-4">
                  <div className="flex flex-wrap items-end gap-4">
                    <div className="min-w-[220px] flex-1">
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Función exportada
                      </label>
                      <select
                        value={selectedFn}
                        onChange={(e) => setSelectedFn(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        {exportedFns.map((f) => (
                          <option key={f.name} value={f.name}>
                            {f.name}({Array.from({ length: f.argCount }, (_, i) => `arg${i}`).join(', ')})
                          </option>
                        ))}
                      </select>
                    </div>

                    {currentFn &&
                      Array.from({ length: currentFn.argCount }, (_, idx) => (
                        <div key={idx} className="w-28">
                          <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400 font-mono">
                            arg{idx}
                          </label>
                          <input
                            type="number"
                            value={fnArgs[idx] ?? '0'}
                            onChange={(e) => {
                              const next = [...fnArgs];
                              next[idx] = e.target.value;
                              setFnArgs(next);
                            }}
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                        </div>
                      ))}

                    <button
                      type="button"
                      onClick={handleInvokeFunction}
                      className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Play className="h-4 w-4" />
                      Ejecutar
                    </button>
                  </div>
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
                  <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-4 py-2.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Historial de llamadas
                    </span>
                    {callHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCallHistory([])}
                        className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                  {callHistory.length === 0 ? (
                    <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                      Selecciona una función arriba y pulsa Ejecutar para ver el resultado y su latencia real.
                    </div>
                  ) : (
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 text-xs text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Llamada</th>
                          <th className="px-4 py-2.5 font-medium">Resultado</th>
                          <th className="px-4 py-2.5 text-right font-medium">Tiempo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono text-xs">
                        {callHistory.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                            <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">
                              {item.fnName}({item.args.join(', ')})
                            </td>
                            <td className="px-4 py-2.5 font-semibold text-blue-600 dark:text-blue-400">
                              {item.result}
                            </td>
                            <td className="px-4 py-2.5 text-right text-slate-500 dark:text-slate-400 tabular-nums">
                              {item.durationMs.toFixed(3)} ms
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'canvas' && (
          <div className="mx-auto max-w-3xl space-y-5">
            {!memoryRef || !exportedFns.some((f) => ['render', 'draw', 'frame'].includes(f.name)) ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-6 text-sm text-slate-600 dark:text-slate-400">
                Para usar el lienzo directo, el módulo WebAssembly debe exportar <code className="font-mono">memory</code> y una función <code className="font-mono">render(width, height, seed)</code> que escriba píxeles RGBA en memoria lineal.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4">
                  <div className="flex items-center gap-3">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Semilla / Cuadro:
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={300}
                      value={canvasSeed % 301}
                      onChange={(e) => setCanvasSeed(Number(e.target.value))}
                      className="w-40 accent-blue-600"
                    />
                    <span className="w-10 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {canvasSeed}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsAnimatingCanvas((v) => !v)}
                      className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isAnimatingCanvas
                          ? 'bg-amber-600 text-white hover:bg-amber-700'
                          : 'bg-blue-600 text-white hover:bg-blue-700'
                      }`}
                    >
                      {isAnimatingCanvas ? 'Pausar animación' : 'Animar en vivo'}
                    </button>
                  </div>
                </div>
                <div className="flex justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 p-6">
                  <canvas
                    ref={canvasRef}
                    width={256}
                    height={256}
                    className="h-80 w-80 rounded-lg border border-slate-800"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'memory' && (
          <div className="mx-auto max-w-5xl space-y-6">
            {inspection && (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                  <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                    Exportaciones ({inspection.exports.length})
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono">
                    {inspection.exports.map((exp, i) => (
                      <div key={i} className="flex items-center justify-between py-2">
                        <span className="text-slate-800 dark:text-slate-200">{exp.name}</span>
                        <span className="text-slate-500 dark:text-slate-400">{exp.kind}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                  <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                    Importaciones ({inspection.imports.length})
                  </h3>
                  {inspection.imports.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Sin importaciones externas (módulo autónomo).
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono">
                      {inspection.imports.map((imp, i) => (
                        <div key={i} className="flex items-center justify-between py-2">
                          <span className="text-slate-800 dark:text-slate-200">
                            {imp.module}.{imp.name}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">{imp.kind}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div>
              <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">
                Inspector de memoria lineal
              </h3>
              {renderHexDump()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
