import type { LauncherApp } from '../types/app';

function uleb128(value: number): number[] {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (v !== 0);
  return bytes;
}

function sleb128(value: number): number[] {
  const bytes: number[] = [];
  let v = value | 0;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) {
      more = false;
    } else {
      byte |= 0x80;
    }
    bytes.push(byte);
  }
  return bytes;
}

function strBytes(s: string): number[] {
  const encoded = new TextEncoder().encode(s);
  return [...uleb128(encoded.length), ...Array.from(encoded)];
}

function section(id: number, payload: number[]): number[] {
  return [id, ...uleb128(payload.length), ...payload];
}

function wasmModule(sections: number[][]): ArrayBuffer {
  const bytes = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...sections.flat()];
  return new Uint8Array(bytes).buffer;
}

const I32 = 0x7f;

/**
 * Starter WASM 1: Math & Algorithm Toolkit
 * Exports: fib(n), factorial(n), gcd(a, b), is_prime(n)
 */
export function buildMathWasmBinary(): ArrayBuffer {
  // Type 0: (i32) -> i32
  // Type 1: (i32, i32) -> i32
  const typeSec = section(1, [
    2,
    0x60, 1, I32, 1, I32,
    0x60, 2, I32, I32, 1, I32,
  ]);

  const funcSec = section(3, [4, 0, 0, 1, 0]);

  const exportSec = section(7, [
    4,
    ...strBytes('fib'), 0x00, 0,
    ...strBytes('factorial'), 0x00, 1,
    ...strBytes('gcd'), 0x00, 2,
    ...strBytes('is_prime'), 0x00, 3,
  ]);

  // fib(n: i32) -> i32: iterative
  // locals: 1=a, 2=b, 3=i, 4=tmp
  const fibBody = [
    1, 4, I32, // 4 locals of i32
    // if n <= 1 return max(0, n)
    0x20, 0, 0x41, 0x01, 0x4c, // local.get 0, i32.const 1, i32.le_s
    0x04, I32, // if -> i32
      0x20, 0, 0x41, 0x00, 0x48, // n < 0
      0x04, I32,
        0x41, 0x00,
      0x05,
        0x20, 0,
      0x0b,
    0x05,
      0x41, 0x00, 0x21, 1, // a = 0
      0x41, 0x01, 0x21, 2, // b = 1
      0x41, 0x02, 0x21, 3, // i = 2
      0x03, 0x40, // loop
        0x20, 1, 0x20, 2, 0x6a, 0x21, 4, // tmp = a + b
        0x20, 2, 0x21, 1, // a = b
        0x20, 4, 0x21, 2, // b = tmp
        0x20, 3, 0x41, 0x01, 0x6a, 0x21, 3, // i = i + 1
        0x20, 3, 0x20, 0, 0x4c, // i <= n
        0x0d, 0x00, // br_if 0
      0x0b,
      0x20, 2, // return b
    0x0b,
    0x0b,
  ];

  // factorial(n: i32) -> i32
  // locals: 1=acc, 2=i
  const factBody = [
    1, 2, I32,
    0x41, 0x01, 0x21, 1, // acc = 1
    0x41, 0x02, 0x21, 2, // i = 2
    0x02, 0x40, // block
      0x03, 0x40, // loop
        0x20, 2, 0x20, 0, 0x4a, // i > n
        0x0d, 0x01, // br_if 1 (exit block)
        0x20, 1, 0x20, 2, 0x6c, 0x21, 1, // acc *= i
        0x20, 2, 0x41, 0x01, 0x6a, 0x21, 2, // i++
        0x0c, 0x00, // br 0
      0x0b,
    0x0b,
    0x20, 1,
    0x0b,
  ];

  // gcd(a: i32, b: i32) -> i32
  // local 2 = tmp
  const gcdBody = [
    1, 1, I32,
    0x02, 0x40, // block
      0x03, 0x40, // loop
        0x20, 1, 0x45, // b == 0 (i32.eqz)
        0x0d, 0x01, // br_if 1
        0x20, 0, 0x20, 1, 0x6f, 0x21, 2, // tmp = a % b (rem_s)
        0x20, 1, 0x21, 0, // a = b
        0x20, 2, 0x21, 1, // b = tmp
        0x0c, 0x00, // br 0
      0x0b,
    0x0b,
    0x20, 0,
    0x0b,
  ];

  // is_prime(n: i32) -> i32
  // local 1 = i
  const primeBody = [
    1, 1, I32,
    0x20, 0, 0x41, 0x02, 0x48, // n < 2
    0x04, 0x40,
      0x41, 0x00, 0x0f, // return 0
    0x0b,
    0x41, 0x02, 0x21, 1, // i = 2
    0x02, 0x40, // block
      0x03, 0x40, // loop
        0x20, 1, 0x20, 1, 0x6c, 0x20, 0, 0x4a, // i * i > n
        0x0d, 0x01, // br_if 1 (break -> prime)
        0x20, 0, 0x20, 1, 0x6f, 0x45, // (n % i) == 0
        0x04, 0x40,
          0x41, 0x00, 0x0f, // return 0
        0x0b,
        0x20, 1, 0x41, 0x01, 0x6a, 0x21, 1, // i++
        0x0c, 0x00, // br 0
      0x0b,
    0x0b,
    0x41, 0x01, // return 1
    0x0b,
  ];

  const bodies = [fibBody, factBody, gcdBody, primeBody];
  const codePayload = [
    bodies.length,
    ...bodies.flatMap((b) => [...uleb128(b.length), ...b]),
  ];
  const codeSec = section(10, codePayload);

  return wasmModule([typeSec, funcSec, exportSec, codeSec]);
}

/**
 * Starter WASM 2: WASI CLI App
 * Imports wasi_snapshot_preview1.fd_write and args_sizes_get/args_get
 * Prints greeting + runtime info to stdout via WASI fd_write.
 */
export function buildWasiHelloBinary(): ArrayBuffer {
  // Type 0: (i32, i32, i32, i32) -> i32  (fd_write)
  // Type 1: (i32, i32) -> i32            (args_sizes_get, args_get)
  // Type 2: () -> ()                     (_start)
  const typeSec = section(1, [
    3,
    0x60, 4, I32, I32, I32, I32, 1, I32,
    0x60, 2, I32, I32, 1, I32,
    0x60, 0, 0,
  ]);

  const importSec = section(2, [
    3,
    ...strBytes('wasi_snapshot_preview1'), ...strBytes('fd_write'), 0x00, 0,
    ...strBytes('wasi_snapshot_preview1'), ...strBytes('args_sizes_get'), 0x00, 1,
    ...strBytes('wasi_snapshot_preview1'), ...strBytes('args_get'), 0x00, 1,
  ]);

  // Function 3 is _start (type 2)
  const funcSec = section(3, [1, 2]);

  // Memory: 1 page (64KB)
  const memSec = section(5, [1, 0x00, 1]);

  const exportSec = section(7, [
    2,
    ...strBytes('memory'), 0x02, 0,
    ...strBytes('_start'), 0x00, 3,
  ]);

  const msg1 = 'Tokqen Launcher WASI Runtime inicializado correctamente.\n';
  const msg2 = 'Salida estandar (fd=1) transmitida desde memoria lineal WebAssembly.\n';
  const fullMsg = new TextEncoder().encode(msg1 + msg2);

  // Memory layout:
  // 0..7: iovec { ptr: 100, len: fullMsg.length }
  // 16..19: nwritten
  // 20..23: argc
  // 24..27: argv_buf_size
  // 100..: fullMsg bytes
  const startBody = [
    0, // 0 locals
    // iovec.ptr = 100
    0x41, 0x00, // i32.const 0
    0x41, ...sleb128(100), // i32.const 100
    0x36, 0x02, 0x00, // i32.store
    // iovec.len = fullMsg.length
    0x41, 0x04, // i32.const 4
    0x41, ...sleb128(fullMsg.length),
    0x36, 0x02, 0x00, // i32.store
    // call fd_write(1, 0, 1, 16)
    0x41, 0x01, // fd = 1 (stdout)
    0x41, 0x00, // iovs = 0
    0x41, 0x01, // iovs_len = 1
    0x41, 0x10, // nwritten = 16
    0x10, 0x00, // call 0 (fd_write)
    0x1a, // drop return value
    // Also query args_sizes_get(20, 24)
    0x41, 0x14,
    0x41, 0x18,
    0x10, 0x01,
    0x1a,
    0x0b,
  ];

  const codeSec = section(10, [1, ...uleb128(startBody.length), ...startBody]);

  // Data segment: offset 100 -> fullMsg
  const dataSec = section(11, [
    1,
    0x00, // memory index 0, active
    0x41, ...sleb128(100), 0x0b, // offset expr: i32.const 100, end
    ...uleb128(fullMsg.length),
    ...Array.from(fullMsg),
  ]);

  return wasmModule([typeSec, importSec, funcSec, memSec, exportSec, codeSec, dataSec]);
}

/**
 * Starter WASM 3: Pixel Buffer Pattern Generator (Canvas mode)
 * Exports: memory (8 pages = 512KB), render(width, height, seed) -> ptr (0)
 * Writes RGBA pixels to memory[0 .. width*height*4]
 */
export function buildCanvasPatternWasmBinary(): ArrayBuffer {
  // Type 0: (i32, i32, i32) -> i32
  const typeSec = section(1, [
    1,
    0x60, 3, I32, I32, I32, 1, I32,
  ]);
  const funcSec = section(3, [1, 0]);
  const memSec = section(5, [1, 0x00, 8]); // 8 pages = 512KB (supports up to 320x320+)
  const exportSec = section(7, [
    2,
    ...strBytes('memory'), 0x02, 0,
    ...strBytes('render'), 0x00, 0,
  ]);

  // render(w=0, h=1, seed=2) -> i32 (returns 0)
  // locals: 3=x, 4=y, 5=offset, 6=r, 7=g, 8=b, 9=val
  const renderBody = [
    1, 7, I32,
    0x41, 0x00, 0x21, 4, // y = 0
    0x02, 0x40, // block y
      0x03, 0x40, // loop y
        0x20, 4, 0x20, 1, 0x4e, // y >= h? wait: i32.ge_s is 0x4e (gt_s) -> let's use 0x4c? Actually: y >= h is !(y < h) -> use ge_s = 0x4e? No: 0x4d is lt_u, 0x4e is gt_s, 0x4f is gt_u, 0x4c is le_s, 0x48 is lt_s, 0x4a is gt_s? Wait:
        // Standard WASM opcodes:
        // 0x48 = i32.lt_s, 0x4a = i32.gt_s, 0x4c = i32.le_s, 0x4e = i32.ge_s
        // Let's use: y >= h (0x4e) -> break outer block
        0x20, 4, 0x20, 1, 0x4e,
        0x0d, 0x01,
        0x41, 0x00, 0x21, 3, // x = 0
        0x02, 0x40, // block x
          0x03, 0x40, // loop x
            0x20, 3, 0x20, 0, 0x4e, // x >= w
            0x0d, 0x01,
            // offset = (y * w + x) * 4
            0x20, 4, 0x20, 0, 0x6c, 0x20, 3, 0x6a, 0x41, 0x04, 0x6c, 0x21, 5,
            // val = (x ^ y) + seed
            0x20, 3, 0x20, 4, 0x73, 0x20, 2, 0x6a, 0x21, 9,
            // r = (val * 3 + x) & 255
            0x20, 9, 0x41, 0x03, 0x6c, 0x20, 3, 0x6a, 0x41, ...sleb128(255), 0x71, 0x21, 6,
            // g = (val * 2 + y) & 255
            0x20, 9, 0x41, 0x02, 0x6c, 0x20, 4, 0x6a, 0x41, ...sleb128(255), 0x71, 0x21, 7,
            // b = ((x + y + seed) * 2) & 255
            0x20, 3, 0x20, 4, 0x6a, 0x20, 2, 0x6a, 0x41, 0x02, 0x6c, 0x41, ...sleb128(255), 0x71, 0x21, 8,
            // pixel = (255 << 24) | (b << 16) | (g << 8) | r
            0x20, 5, // addr
            0x41, ...sleb128(-16777216), // 0xFF000000 as signed i32
            0x20, 8, 0x41, 0x10, 0x74, 0x72, // | (b << 16)
            0x20, 7, 0x41, 0x08, 0x74, 0x72, // | (g << 8)
            0x20, 6, 0x72, // | r
            0x36, 0x02, 0x00, // i32.store
            // x++
            0x20, 3, 0x41, 0x01, 0x6a, 0x21, 3,
            0x0c, 0x00,
          0x0b,
        0x0b,
        // y++
        0x20, 4, 0x41, 0x01, 0x6a, 0x21, 4,
        0x0c, 0x00,
      0x0b,
    0x0b,
    0x41, 0x00, // return 0
    0x0b,
  ];

  const codeSec = section(10, [1, ...uleb128(renderBody.length), ...renderBody]);
  return wasmModule([typeSec, funcSec, memSec, exportSec, codeSec]);
}

const STARTER_NOTES_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Bloc Rápido</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; display: flex; flex-direction: column; height: 100vh; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 12px 18px; background: #ffffff; border-bottom: 1px solid #e2e8f0; }
  header h1 { font-size: 15px; margin: 0; font-weight: 600; }
  .actions { display: flex; gap: 8px; }
  button { border: 1px solid #cbd5e1; background: #fff; color: #0f172a; padding: 6px 12px; border-radius: 6px; font-size: 13px; cursor: pointer; }
  button:hover { background: #f1f5f9; }
  main { flex: 1; display: grid; grid-template-columns: 1fr 1fr; min-height: 0; }
  textarea { border: none; border-right: 1px solid #e2e8f0; padding: 18px; font-family: ui-monospace, monospace; font-size: 13.5px; line-height: 1.6; resize: none; outline: none; background: #ffffff; color: #0f172a; }
  #preview { padding: 20px 24px; overflow-y: auto; line-height: 1.65; font-size: 14.5px; }
  #preview h1, #preview h2 { margin-top: 0.4em; }
  #preview code { background: #e2e8f0; padding: 2px 5px; border-radius: 4px; font-size: 0.9em; }
</style>
</head>
<body>
  <header>
    <h1>Bloc Rápido</h1>
    <div class="actions">
      <button id="copyBtn">Copiar texto</button>
      <button id="clearBtn">Limpiar</button>
    </div>
  </header>
  <main>
    <textarea id="editor" spellcheck="false"># Mis notas rápidas

Escribe aquí tus apuntes, comandos o ideas mientras pruebas otras apps en el lanzador.

- Todo se guarda en tu navegador automáticamente.
- Usa **negritas**, \`código\` o títulos con \`#\`.
</textarea>
    <div id="preview"></div>
  </main>
  <script>
    const editor = document.getElementById('editor');
    const preview = document.getElementById('preview');
    const saved = localStorage.getItem('appdeck_starter_notes');
    if (saved !== null) editor.value = saved;

    function renderMd(txt) {
      const esc = txt.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      return esc
        .replace(/^### (.+)$/gm, '<h3>$1</h3>')
        .replace(/^## (.+)$/gm, '<h2>$1</h2>')
        .replace(/^# (.+)$/gm, '<h1>$1</h1>')
        .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
        .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
        .replace(/^- (.+)$/gm, '<li>$1</li>')
        .replace(/\\n/g, '<br/>');
    }
    function update() {
      preview.innerHTML = renderMd(editor.value);
      localStorage.setItem('appdeck_starter_notes', editor.value);
    }
    editor.addEventListener('input', update);
    document.getElementById('copyBtn').onclick = () => {
      navigator.clipboard?.writeText(editor.value);
      console.log('Nota copiada al portapapeles');
    };
    document.getElementById('clearBtn').onclick = () => {
      editor.value = '';
      update();
    };
    update();
  </script>
</body>
</html>`;

const STARTER_SYNTH_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Sintetizador WebAudio</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; gap: 20px; }
  h1 { font-size: 18px; font-weight: 600; margin: 0; }
  canvas { width: min(640px, 90vw); height: 150px; background: #020617; border: 1px solid #1e293b; border-radius: 10px; }
  .controls { display: flex; gap: 12px; align-items: center; font-size: 13px; color: #94a3b8; }
  select { background: #1e293b; color: #f8fafc; border: 1px solid #334155; padding: 6px 10px; border-radius: 6px; }
  .keys { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
  .key { width: 54px; height: 120px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #f8fafc; font-weight: 600; cursor: pointer; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; padding-bottom: 12px; transition: transform 0.08s, background 0.1s; }
  .key:active, .key.active { background: #2563eb; border-color: #60a5fa; transform: translateY(2px); }
</style>
</head>
<body>
  <h1>Sintetizador & Osciloscopio</h1>
  <canvas id="scope" width="640" height="150"></canvas>
  <div class="controls">
    <label>Onda:
      <select id="wave">
        <option value="sine">Senoidal</option>
        <option value="triangle" selected>Triangular</option>
        <option value="sawtooth">Diente de sierra</option>
        <option value="square">Cuadrada</option>
      </select>
    </label>
    <span>Haz clic en las teclas o usa A–K</span>
  </div>
  <div class="keys" id="keys"></div>
  <script>
    const notes = [
      { label: 'Do', key: 'a', freq: 261.63 },
      { label: 'Re', key: 's', freq: 293.66 },
      { label: 'Mi', key: 'd', freq: 329.63 },
      { label: 'Fa', key: 'f', freq: 349.23 },
      { label: 'Sol', key: 'g', freq: 392.00 },
      { label: 'La', key: 'h', freq: 440.00 },
      { label: 'Si', key: 'j', freq: 493.88 },
      { label: 'Do5', key: 'k', freq: 523.25 },
    ];
    let ctx, analyser;
    function ensureAudio() {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.connect(ctx.destination);
        draw();
      }
      if (ctx.state === 'suspended') ctx.resume();
    }
    function play(freq, btn) {
      ensureAudio();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = document.getElementById('wave').value;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
      osc.connect(gain);
      gain.connect(analyser);
      osc.start();
      osc.stop(ctx.currentTime + 0.56);
      btn?.classList.add('active');
      setTimeout(() => btn?.classList.remove('active'), 160);
    }
    const keysEl = document.getElementById('keys');
    notes.forEach(n => {
      const b = document.createElement('button');
      b.className = 'key';
      b.innerHTML = '<span>' + n.label + '</span><small style="opacity:.6;font-size:11px">' + n.key.toUpperCase() + '</small>';
      b.onmousedown = () => play(n.freq, b);
      n.el = b;
      keysEl.appendChild(b);
    });
    window.addEventListener('keydown', (e) => {
      const found = notes.find(n => n.key === e.key.toLowerCase());
      if (found && !e.repeat) play(found.freq, found.el);
    });
    const canvas = document.getElementById('scope');
    const c = canvas.getContext('2d');
    function draw() {
      requestAnimationFrame(draw);
      const buf = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(buf);
      c.fillStyle = '#020617';
      c.fillRect(0, 0, canvas.width, canvas.height);
      c.strokeStyle = '#3b82f6';
      c.lineWidth = 2;
      c.beginPath();
      for (let i = 0; i < buf.length; i++) {
        const x = (i / buf.length) * canvas.width;
        const y = (buf[i] / 128.0) * (canvas.height / 2);
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.stroke();
    }
  </script>
</body>
</html>`;

export function createStarterApps(): LauncherApp[] {
  const now = Date.now();
  const mathBin = buildMathWasmBinary();
  const wasiBin = buildWasiHelloBinary();
  const canvasBin = buildCanvasPatternWasmBinary();

  return [
    {
      id: 'starter-wasm-math',
      name: 'Motor Matemático WASM',
      description: 'Módulo WebAssembly binario con funciones exportadas (Fibonacci, factorial, MCD y test de primalidad).',
      runtime: 'wasm',
      category: 'Utilidades',
      pinned: true,
      createdAt: now - 50000,
      lastLaunchedAt: null,
      launchCount: 0,
      sizeBytes: mathBin.byteLength,
      accentColor: '#2563EB',
      version: '1.0.0',
      versionNotes: 'Módulo de cálculo algorítmico autónomo en WebAssembly.',
      wasmBinary: mathBin,
      wasmMode: 'library',
      wasmDefaultFn: 'fib',
      isStarter: true,
    },
    {
      id: 'starter-wasm-canvas',
      name: 'Generador Pixel Buffer WASM',
      description: 'Renderizado directo desde memoria lineal WebAssembly hacia un lienzo Canvas RGBA.',
      runtime: 'wasm',
      category: 'Gráficos',
      pinned: true,
      createdAt: now - 40000,
      lastLaunchedAt: null,
      launchCount: 0,
      sizeBytes: canvasBin.byteLength,
      accentColor: '#7C3AED',
      version: '1.0.0',
      versionNotes: 'Renderizado de patrones procedimentales en memoria lineal.',
      wasmBinary: canvasBin,
      wasmMode: 'canvas',
      wasmDefaultFn: 'render',
      isStarter: true,
    },
    {
      id: 'starter-wasm-wasi',
      name: 'Consola WASI Preview 1',
      description: 'Programa binario compatible con wasi_snapshot_preview1 que escribe en salida estándar.',
      runtime: 'wasm',
      category: 'Desarrollo',
      pinned: false,
      createdAt: now - 30000,
      lastLaunchedAt: null,
      launchCount: 0,
      sizeBytes: wasiBin.byteLength,
      accentColor: '#0D9488',
      version: '1.0.0',
      versionNotes: 'Entorno de consola CLI WASI.',
      wasmBinary: wasiBin,
      wasmMode: 'wasi',
      isStarter: true,
    },
    {
      id: 'starter-html-notes',
      name: 'Bloc Rápido Markdown',
      description: 'Aplicación web autocontenida para tomar notas rápidas con vista previa en tiempo real.',
      runtime: 'html',
      category: 'Productividad',
      pinned: true,
      createdAt: now - 20000,
      lastLaunchedAt: null,
      launchCount: 0,
      sizeBytes: new Blob([STARTER_NOTES_HTML]).size,
      accentColor: '#059669',
      version: '1.0.0',
      versionNotes: 'Editor ligero de notas Markdown en HTML5.',
      htmlContent: STARTER_NOTES_HTML,
      isStarter: true,
    },
    {
      id: 'starter-html-synth',
      name: 'Sintetizador & Osciloscopio',
      description: 'Teclado musical interactivo con Web Audio API y visualización de onda en tiempo real.',
      runtime: 'html',
      category: 'Audio',
      pinned: false,
      createdAt: now - 10000,
      lastLaunchedAt: null,
      launchCount: 0,
      sizeBytes: new Blob([STARTER_SYNTH_HTML]).size,
      accentColor: '#D97706',
      version: '1.0.0',
      versionNotes: 'Sintetizador polifónico interactivo Web Audio.',
      htmlContent: STARTER_SYNTH_HTML,
      isStarter: true,
    },
  ];
}
