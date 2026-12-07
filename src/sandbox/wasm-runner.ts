import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { lstatSync, mkdtempSync, readlinkSync, rmSync } from 'node:fs';
import { CodeRunner } from '../core/question-types/handler';

const MAX_OUTPUT = 65536;
const CHILD =
  String.raw`
const fs = require('node:fs');
const hostProcess = process;
const request = JSON.parse(fs.readFileSync(0, 'utf8'));
let output = ''; let executing = false;
function emit(value) {
  output += value + '\n';
  if (Buffer.byteLength(output) > 65536) throw Error('Output limit exceeded');
}
(async () => {
  try {
    if (request.language === 'javascript') {
      const { getQuickJS } = require(request.quickjs);
      const q = await getQuickJS();
      const runtime = q.newRuntime();
      runtime.setMemoryLimit(request.memory * 1024 * 1024);
      const vm = runtime.newContext();
      const lines = request.input.split(/\r?\n/); let index = 0;
      const read = vm.newFunction('input', () => vm.newString(lines[index++] ?? ''));
      const print = vm.newFunction('print', (...args) => { emit(args.map(x => String(vm.dump(x))).join(' ')); });
      vm.setProp(vm.global, 'input', read); vm.setProp(vm.global, 'readline', read);
      vm.setProp(vm.global, 'print', print);
      const consoleObj = vm.newObject(); vm.setProp(consoleObj, 'log', print); vm.setProp(vm.global, 'console', consoleObj);
      read.dispose(); print.dispose(); consoleObj.dispose();
      executing = true;
      hostProcess.stdout.write('\0');
      const result = vm.evalCode(request.source);
      if (result.error) { const error = vm.dump(result.error); result.error.dispose(); throw Error(String(error.message || error)); }
      result.value.dispose(); vm.dispose(); runtime.dispose();
    } else {
      process.binding = (name) => { if (name === 'constants') return { fs: fs.constants }; throw Error('Unavailable'); };
      const { loadPyodide } = require(request.pyodide);
      const py = await loadPyodide();
      for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'Worker', 'process', 'require']) globalThis[name] = undefined;
      py.setStdout({ batched: emit });
      let index = 0; const lines = request.input ? request.input.split(/\r?\n/) : [];
      if (lines[lines.length - 1] === '') lines.pop();
      py.setStdin({ stdin: () => index < lines.length ? lines[index++] : null });
      py.globals.set('_qml_source', request.source);
      executing = true;
      hostProcess.stdout.write('\0');
      py.runPython(` +
  '`' +
  String.raw`
import builtins as _builtins
_safe = dict(vars(_builtins))
_import = _safe['__import__']
def _guard(name, *args, **kwargs):
    if name.split('.')[0] in ('js', 'pyodide_js', 'os', 'subprocess', 'socket', 'ctypes'):
        raise ImportError('Module unavailable')
    return _import(name, *args, **kwargs)
def _no_open(*args, **kwargs):
    raise PermissionError('File access unavailable')
_safe['__import__'] = _guard
_safe['open'] = _no_open
exec(_qml_source, {'__builtins__': _safe, '__name__': '__main__'})
` +
  '`' +
  String.raw`);
    }
    hostProcess.stdout.write(JSON.stringify({ output }));
  } catch (error) {
    hostProcess.stdout.write(JSON.stringify({ error: String(error && error.message || error).slice(0, 1000), output, fatal: !executing }));
  }
})().catch(() => hostProcess.exit(1));
`;

type Result = { passed: boolean; output?: string; error?: string };
const normalize = (s: string) =>
  s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();

class SandboxStartupError extends Error {}

export function isolationCommand(script: string, memoryMb: number, timeoutMs: number): string[] {
  const node = process.execPath;
  const modules = resolve(dirname(require.resolve('quickjs-emscripten')), '../..');
  const paths = [
    join(modules, 'quickjs-emscripten'),
    join(modules, 'quickjs-emscripten-core'),
    join(modules, '@jitl'),
    join(modules, 'pyodide'),
  ];
  const args = [
    '--unshare-all',
    '--die-with-parent',
    '--new-session',
    '--clearenv',
    // Mirror the host's loader layout: merged-/usr symlinks (Arch, Debian) or real dirs (Alpine).
    ...['/usr/lib', '/usr/lib64', '/usr/lib32', '/lib', '/lib64', '/lib32'].flatMap((path) => {
      try {
        return lstatSync(path).isSymbolicLink()
          ? ['--symlink', readlinkSync(path), path]
          : ['--ro-bind', path, path];
      } catch {
        return [];
      }
    }),
    '--ro-bind',
    node,
    node,
  ];
  for (const path of paths) args.push('--ro-bind', path, path);
  args.push(
    '--ro-bind',
    '/usr/bin/prlimit',
    '/usr/bin/prlimit',
    '--ro-bind',
    '/usr/bin/nice',
    '/usr/bin/nice',
    '--tmpfs',
    '/tmp',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--chdir',
    '/tmp',
    '--',
    '/usr/bin/nice',
    '-n',
    '10',
    '/usr/bin/prlimit',
    `--as=${(2048 + memoryMb) * 1024 * 1024}`,
    `--cpu=${15 + Math.max(2, Math.ceil(timeoutMs / 1000))}`,
    '--fsize=0',
    '--nproc=32',
    '--',
    node,
    '--disable-wasm-trap-handler',
    `--max-old-space-size=${memoryMb}`,
    '--permission',
    ...paths.map((path) => `--allow-fs-read=${path}`),
    '-e',
    script,
  );
  return args;
}

export class WasmCodeRunner implements CodeRunner {
  private readonly timeoutMs: number;
  private readonly memoryMb: number;
  private readonly concurrency: number;
  private readonly directory = mkdtempSync(join(tmpdir(), 'qml-sandbox-'));
  private readonly active = new Set<ReturnType<typeof spawn>>();
  private readonly queue: Array<() => void> = [];
  private running = 0;
  private closed = false;
  private readonly quickjs = require.resolve('quickjs-emscripten');
  private readonly pyodide = require.resolve('pyodide');
  private readonly bubblewrap =
    spawnSync(
      'bwrap',
      ['--unshare-all', '--die-with-parent', '--ro-bind', '/', '/', '--', '/bin/true'],
      { timeout: 5000, stdio: 'ignore' },
    ).status === 0;
  private readonly limits =
    spawnSync('prlimit', ['--fsize=0', '--', '/bin/true'], { timeout: 5000, stdio: 'ignore' })
      .status === 0;
  private readonly permissions =
    spawnSync(process.execPath, ['--permission', '-e', ''], { timeout: 5000, stdio: 'ignore' })
      .status === 0;

  constructor(options: { timeoutMs?: number; memoryMb?: number } = {}) {
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.memoryMb = options.memoryMb ?? 256;
    const configured = Number(process.env.CODE_SANDBOX_CONCURRENCY);
    this.concurrency =
      Number.isInteger(configured) && configured > 0
        ? configured
        : Math.max(1, Math.floor(availableParallelism() / 2));
  }

  isolation() {
    return {
      bubblewrap: this.bubblewrap,
      resourceLimits: this.limits,
      nodePermissions: this.permissions,
      networkNamespace: this.bubblewrap,
    };
  }

  async run(request: Parameters<CodeRunner['run']>[0]): ReturnType<CodeRunner['run']> {
    if (request.language !== 'javascript' && request.language !== 'python')
      throw new Error(`Unsupported language: ${request.language}`);
    if (!this.bubblewrap || !this.limits || !this.permissions)
      throw new Error('Local code sandbox requires bubblewrap, prlimit and Node permissions');
    if (this.closed) throw new Error('Sandbox is closed');
    const results = await Promise.all(
      request.tests.map((test) =>
        this.schedule(() =>
          this.execute(request.language, request.source, test.input, test.output),
        ),
      ),
    );
    return { results };
  }

  private async schedule<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    } else {
      this.running++;
    }
    if (this.closed) throw new Error('Sandbox is closed');
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    }
  }

  private async execute(
    language: string,
    source: string,
    input: string,
    expected: string,
  ): Promise<Result> {
    try {
      return await this.executeOnce(language, source, input, expected);
    } catch (error) {
      if (!(error instanceof SandboxStartupError) || this.closed) throw error;
      return this.executeOnce(language, source, input, expected);
    }
  }

  private executeOnce(
    language: string,
    source: string,
    input: string,
    expected: string,
  ): Promise<Result> {
    const args = isolationCommand(CHILD, this.memoryMb, this.timeoutMs);
    return new Promise((resolveResult, reject) => {
      const child = spawn('bwrap', args, {
        cwd: this.directory,
        env: { PATH: '/usr/bin:/bin' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.active.add(child);
      let stdout = '';
      let stderr = '';
      let reason = '';
      const stop = () => {
        reason = 'Execution timed out';
        child.kill('SIGKILL');
      };
      let timer = setTimeout(stop, 15_000);
      child.stdout.on('data', (data: Buffer) => {
        const wasReady = stdout.startsWith('\0');
        stdout += data.toString();
        if (!wasReady && stdout.startsWith('\0')) {
          clearTimeout(timer);
          timer = setTimeout(stop, this.timeoutMs);
        }
        if (Buffer.byteLength(stdout) > MAX_OUTPUT * 6 + 2048) {
          reason = 'Output limit exceeded';
          child.kill('SIGKILL');
        }
      });
      child.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
        if (Buffer.byteLength(stderr) > MAX_OUTPUT) {
          reason = 'Output limit exceeded';
          child.kill('SIGKILL');
        }
      });
      child.on('error', () => {
        reason = 'Sandbox unavailable';
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        this.active.delete(child);
        if (!stdout.startsWith('\0'))
          return reject(new SandboxStartupError('Sandbox initialization failed'));
        if (reason || code !== 0)
          return resolveResult({ passed: false, error: reason || 'Execution failed' });
        try {
          const result = JSON.parse(stdout.slice(1)) as {
            output?: string;
            error?: string;
            fatal?: boolean;
          };
          if (result.fatal) return reject(new SandboxStartupError('Sandbox initialization failed'));
          resolveResult({
            output: result.output,
            error: result.error,
            passed: !result.error && normalize(result.output ?? '') === normalize(expected),
          });
        } catch {
          resolveResult({ passed: false, error: 'Invalid sandbox response' });
        }
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(
        JSON.stringify({
          language,
          source,
          input,
          quickjs: this.quickjs,
          pyodide: this.pyodide,
          memory: this.memoryMb,
        }),
      );
    });
  }

  async close() {
    this.closed = true;
    for (const child of this.active) child.kill('SIGKILL');
    while (this.queue.length) this.queue.shift()?.();
    rmSync(this.directory, { recursive: true, force: true });
  }
}
