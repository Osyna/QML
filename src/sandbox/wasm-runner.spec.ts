import { spawnSync } from 'node:child_process';
import childProcess = require('node:child_process');
import { isolationCommand, WasmCodeRunner } from './wasm-runner';

jest.setTimeout(60000);

describe('isolation command', () => {
  const raw = (script: string) =>
    spawnSync('bwrap', isolationCommand(script, 256, 5000), {
      env: { PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
      timeout: 10000,
    });

  // Node < 25 has no network permission; the empty network namespace refuses the connection instead.
  const network = /ERR_ACCESS_DENIED|ECONNREFUSED|ENETUNREACH/;
  it.each([
    [
      'filesystem read',
      "require('node:fs').readFileSync('/usr/lib/libc.so.6')",
      /ERR_ACCESS_DENIED/,
    ],
    [
      'filesystem write',
      "require('node:fs').writeFileSync('/tmp/escape', 'x')",
      /ERR_ACCESS_DENIED/,
    ],
    [
      'network socket',
      "await new Promise((resolve, reject) => { const socket = require('node:net').connect(80, '127.0.0.1'); socket.once('error', reject); socket.once('connect', resolve); })",
      network,
    ],
    ['fetch', "await fetch('http://127.0.0.1:80')", network],
    ['child process', "require('node:child_process').spawn('/usr/bin/nice')", /ERR_ACCESS_DENIED/],
    [
      'worker',
      "new (require('node:worker_threads').Worker)('0', {eval:true})",
      /ERR_ACCESS_DENIED/,
    ],
  ])('denies %s independently of the interpreter', (_name, operation, denied) => {
    const result = raw(`(async () => {
      try { ${operation}; console.log('allowed'); }
      catch (error) { console.log(error.code || error.cause?.code || error.name); }
    })()`);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(denied);
  });

  it('rejects WebAssembly allocation beyond the address space limit', () => {
    const result = raw('new WebAssembly.Memory({initial: 50000})');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/RangeError|memory|alloc/i);
  });
});

describe('WasmCodeRunner', () => {
  const runner = new WasmCodeRunner({ timeoutMs: 3000, memoryMb: 256 });
  afterAll(() => runner.close());
  const run = async (language: string, source: string, input = '', output = '') =>
    (await runner.run({ language, source, tests: [{ input, output }] })).results[0];

  it('retries an interpreter startup failure once', async () => {
    const spawn = childProcess.spawn;
    const spy = jest
      .spyOn(childProcess, 'spawn')
      .mockImplementationOnce((_command, _args, options) =>
        spawn('bwrap', ['--invalid-option'], options),
      );
    try {
      expect((await run('python', 'print(1)', '', '1')).passed).toBe(true);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('executes JavaScript and compares normalized output', async () => {
    expect((await run('javascript', 'print(input())', 'hello', 'hello\r\n')).passed).toBe(true);
    expect((await run('javascript', 'print(1)', '', '2')).passed).toBe(false);
  });

  it('executes Python with stdin', async () => {
    expect((await run('python', 'print(input())', 'hello', 'hello')).passed).toBe(true);
  });

  it('stops infinite loops', async () => {
    expect((await run('javascript', 'while (true) {}')).passed).toBe(false);
  });

  it('isolates concurrent submissions', async () => {
    const results = await Promise.all([
      run('javascript', 'globalThis.x = 1; print(x)', '', '1'),
      run('javascript', 'print(typeof x)', '', 'undefined'),
    ]);
    expect(results.every((result) => result.passed)).toBe(true);
  });

  it.each([
    "import js; js.fetch('https://example.com')",
    'import pyodide_js',
    "import os; os.system('id')",
    "open('/etc/passwd').read()",
  ])('blocks Python escape %s', async (source) => {
    expect((await run('python', source)).passed).toBe(false);
  });

  it.each([
    ['javascript', 'let a=[]; while(true) a.push(new Array(100000).fill(1))'],
    ['python', "a=[]\nwhile True: a.append('x' * 10000000)"],
  ])('stops memory exhaustion in %s', async (language, source) => {
    const result = await run(language, source);
    expect(result.passed).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it('caps output', async () => {
    const result = await run('javascript', "print('x'.repeat(100000))");
    expect(result.passed).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it.each([
    "import importlib; js=importlib.import_module('js'); print(js.process.getBuiltinModule('fs').readFileSync('/etc/passwd', 'utf8'))",
    "import importlib; js=importlib.import_module('js'); js.process.getBuiltinModule('fs').writeFileSync('/tmp/escape', 'x')",
    "import importlib; js=importlib.import_module('js'); js.process.getBuiltinModule('child_process').execSync('id')",
    "import importlib; js=importlib.import_module('js'); js.process.getBuiltinModule('net').connect(80, '1.1.1.1')",
  ])('contains Python bridge escape %s', async (source) => {
    const result = await run('python', source);
    expect(result.passed).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it('does not expose the host to JavaScript', async () => {
    expect(
      (await run('javascript', "this.constructor.constructor('return process')()")).passed,
    ).toBe(false);
  });
});
