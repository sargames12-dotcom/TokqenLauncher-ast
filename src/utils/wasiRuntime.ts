import type { WasmMode } from '../types/app';

export interface WasmExportInfo {
  name: string;
  kind: WebAssembly.ImportExportKind;
  argCount?: number;
}

export interface WasmImportInfo {
  module: string;
  name: string;
  kind: WebAssembly.ImportExportKind;
}

export interface WasmInspection {
  exports: WasmExportInfo[];
  imports: WasmImportInfo[];
  suggestedMode: WasmMode;
  hasMemory: boolean;
  hasStart: boolean;
}

export async function inspectWasmModule(binary: ArrayBuffer): Promise<WasmInspection> {
  const mod = await WebAssembly.compile(binary);
  const rawExports = WebAssembly.Module.exports(mod);
  const rawImports = WebAssembly.Module.imports(mod);

  const exports: WasmExportInfo[] = rawExports.map((e) => ({
    name: e.name,
    kind: e.kind,
  }));

  const imports: WasmImportInfo[] = rawImports.map((i) => ({
    module: i.module,
    name: i.name,
    kind: i.kind,
  }));

  const hasWasiImport = imports.some(
    (i) => i.module === 'wasi_snapshot_preview1' || i.module === 'wasi_unstable',
  );
  const hasStart = exports.some((e) => e.name === '_start' && e.kind === 'function');
  const hasMemory = exports.some((e) => e.kind === 'memory');
  const hasRender = exports.some(
    (e) => e.kind === 'function' && (e.name === 'render' || e.name === 'draw' || e.name === 'frame'),
  );

  let suggestedMode: WasmMode = 'library';
  if (hasWasiImport || hasStart) {
    suggestedMode = 'wasi';
  } else if (hasMemory && hasRender) {
    suggestedMode = 'canvas';
  }

  return { exports, imports, suggestedMode, hasMemory, hasStart };
}

class WasiExitError extends Error {
  code: number;
  constructor(code: number) {
    super(`WASI proc_exit(${code})`);
    this.code = code;
  }
}

export interface WasiRunOptions {
  args?: string[];
  env?: Record<string, string>;
  stdinText?: string;
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
}

export interface WasiRunResult {
  exitCode: number;
  durationMs: number;
  instance: WebAssembly.Instance;
  memory: WebAssembly.Memory | null;
  exportedFunctions: Array<{ name: string; fn: (...args: number[]) => unknown; argCount: number }>;
}

export async function runWasiOrWasm(
  binary: ArrayBuffer,
  options: WasiRunOptions = {},
): Promise<WasiRunResult> {
  const startTime = performance.now();
  const mod = await WebAssembly.compile(binary);
  const importsMeta = WebAssembly.Module.imports(mod);

  let memoryRef: WebAssembly.Memory | null = null;
  const fallbackMemory = new WebAssembly.Memory({ initial: 16, maximum: 256 });

  const getMemory = (): WebAssembly.Memory => memoryRef ?? fallbackMemory;
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder('utf-8');

  const args = ['app.wasm', ...(options.args ?? [])];
  const envEntries = Object.entries(options.env ?? { LANG: 'es_ES.UTF-8', RUNNER: 'Tokqen Launcher' }).map(
    ([k, v]) => `${k}=${v}`,
  );

  const stdinBytes = textEncoder.encode(options.stdinText ?? '');
  let stdinOffset = 0;

  const ESUCCESS = 0;
  const EBADF = 8;
  const EINVAL = 28;
  const ENOSYS = 52;

  const wasiImpl: Record<string, (...params: number[]) => number | bigint> = {
    args_sizes_get: (argcPtr: number, argvBufSizePtr: number) => {
      const view = new DataView(getMemory().buffer);
      view.setUint32(argcPtr, args.length, true);
      const totalBytes = args.reduce((acc, a) => acc + textEncoder.encode(a).length + 1, 0);
      view.setUint32(argvBufSizePtr, totalBytes, true);
      return ESUCCESS;
    },
    args_get: (argvPtr: number, argvBufPtr: number) => {
      const mem = getMemory();
      const view = new DataView(mem.buffer);
      const u8 = new Uint8Array(mem.buffer);
      let cursor = argvBufPtr;
      args.forEach((arg, idx) => {
        view.setUint32(argvPtr + idx * 4, cursor, true);
        const encoded = textEncoder.encode(arg);
        u8.set(encoded, cursor);
        u8[cursor + encoded.length] = 0;
        cursor += encoded.length + 1;
      });
      return ESUCCESS;
    },
    environ_sizes_get: (countPtr: number, bufSizePtr: number) => {
      const view = new DataView(getMemory().buffer);
      view.setUint32(countPtr, envEntries.length, true);
      const totalBytes = envEntries.reduce((acc, e) => acc + textEncoder.encode(e).length + 1, 0);
      view.setUint32(bufSizePtr, totalBytes, true);
      return ESUCCESS;
    },
    environ_get: (environPtr: number, environBufPtr: number) => {
      const mem = getMemory();
      const view = new DataView(mem.buffer);
      const u8 = new Uint8Array(mem.buffer);
      let cursor = environBufPtr;
      envEntries.forEach((entry, idx) => {
        view.setUint32(environPtr + idx * 4, cursor, true);
        const encoded = textEncoder.encode(entry);
        u8.set(encoded, cursor);
        u8[cursor + encoded.length] = 0;
        cursor += encoded.length + 1;
      });
      return ESUCCESS;
    },
    fd_write: (fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number) => {
      const mem = getMemory();
      const view = new DataView(mem.buffer);
      const u8 = new Uint8Array(mem.buffer);
      let written = 0;
      let output = '';

      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        const slice = u8.subarray(ptr, ptr + len);
        output += textDecoder.decode(slice, { stream: true });
        written += len;
      }
      output += textDecoder.decode();

      view.setUint32(nwrittenPtr, written, true);

      if (fd === 1) {
        options.onStdout?.(output);
      } else if (fd === 2) {
        options.onStderr?.(output);
      } else {
        return EBADF;
      }
      return ESUCCESS;
    },
    fd_read: (fd: number, iovsPtr: number, iovsLen: number, nreadPtr: number) => {
      if (fd !== 0) return EBADF;
      const mem = getMemory();
      const view = new DataView(mem.buffer);
      const u8 = new Uint8Array(mem.buffer);
      let totalRead = 0;

      for (let i = 0; i < iovsLen; i++) {
        const ptr = view.getUint32(iovsPtr + i * 8, true);
        const len = view.getUint32(iovsPtr + i * 8 + 4, true);
        const remaining = stdinBytes.length - stdinOffset;
        if (remaining <= 0) break;
        const count = Math.min(len, remaining);
        u8.set(stdinBytes.subarray(stdinOffset, stdinOffset + count), ptr);
        stdinOffset += count;
        totalRead += count;
      }
      view.setUint32(nreadPtr, totalRead, true);
      return ESUCCESS;
    },
    fd_close: () => ESUCCESS,
    fd_seek: () => ENOSYS,
    fd_fdstat_get: (fd: number, bufPtr: number) => {
      if (fd > 2) return EBADF;
      const view = new DataView(getMemory().buffer);
      view.setUint8(bufPtr, 2); // FILETYPE_CHARACTER_DEVICE
      view.setUint16(bufPtr + 2, 0, true);
      view.setBigUint64(bufPtr + 8, 0n, true);
      view.setBigUint64(bufPtr + 16, 0n, true);
      return ESUCCESS;
    },
    fd_fdstat_set_flags: () => ESUCCESS,
    fd_prestat_get: () => EBADF,
    fd_prestat_dir_name: () => EBADF,
    path_open: () => ENOSYS,
    clock_time_get: (_id: number, _precision: number, timePtr: number) => {
      const view = new DataView(getMemory().buffer);
      const ns = BigInt(Math.floor(performance.now() * 1_000_000)) + BigInt(Date.now()) * 1_000_000n;
      view.setBigUint64(timePtr, ns, true);
      return ESUCCESS;
    },
    clock_res_get: (_id: number, resPtr: number) => {
      const view = new DataView(getMemory().buffer);
      view.setBigUint64(resPtr, 1_000_000n, true);
      return ESUCCESS;
    },
    random_get: (bufPtr: number, bufLen: number) => {
      const u8 = new Uint8Array(getMemory().buffer, bufPtr, bufLen);
      crypto.getRandomValues(u8);
      return ESUCCESS;
    },
    sched_yield: () => ESUCCESS,
    poll_oneoff: () => EINVAL,
    proc_exit: (code: number) => {
      throw new WasiExitError(code);
    },
  };

  // Build importObject dynamically so custom env imports don't crash instantiation
  const importObject: WebAssembly.Imports = {
    wasi_snapshot_preview1: wasiImpl,
    wasi_unstable: wasiImpl,
  };

  for (const imp of importsMeta) {
    if (!importObject[imp.module]) {
      importObject[imp.module] = {};
    }
    const modBag = importObject[imp.module] as Record<string, unknown>;
    if (modBag[imp.name] === undefined) {
      if (imp.kind === 'memory') {
        modBag[imp.name] = fallbackMemory;
      } else if (imp.kind === 'table') {
        modBag[imp.name] = new WebAssembly.Table({ initial: 16, element: 'anyfunc' });
      } else if (imp.kind === 'global') {
        modBag[imp.name] = new WebAssembly.Global({ value: 'i32', mutable: true }, 0);
      } else {
        modBag[imp.name] = (...callArgs: unknown[]) => {
          options.onStderr?.(`[env.${imp.name}] (${callArgs.join(', ')})\n`);
          return 0;
        };
      }
    }
  }

  const instance = await WebAssembly.instantiate(mod, importObject);
  if (instance.exports.memory instanceof WebAssembly.Memory) {
    memoryRef = instance.exports.memory;
  }

  let exitCode = 0;
  if (typeof instance.exports._start === 'function') {
    try {
      (instance.exports._start as () => void)();
    } catch (err) {
      if (err instanceof WasiExitError) {
        exitCode = err.code;
      } else {
        throw err;
      }
    }
  } else if (typeof instance.exports.main === 'function') {
    const res = (instance.exports.main as () => number | void)();
    if (typeof res === 'number') exitCode = res;
  }

  const exportedFunctions: Array<{
    name: string;
    fn: (...args: number[]) => unknown;
    argCount: number;
  }> = [];

  for (const [name, val] of Object.entries(instance.exports)) {
    if (typeof val === 'function') {
      exportedFunctions.push({
        name,
        fn: val as (...args: number[]) => unknown,
        argCount: val.length,
      });
    }
  }

  const durationMs = performance.now() - startTime;
  return {
    exitCode,
    durationMs,
    instance,
    memory: memoryRef,
    exportedFunctions,
  };
}
