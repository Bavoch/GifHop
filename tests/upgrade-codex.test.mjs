import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CodexService } from '../desktop/codex.mjs';
import { upgradeSelectedCodex } from '../desktop/upgrade-codex.mjs';

async function fixture(t, relative) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gifhop-upgrade-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const binary = path.join(dir, relative);
  await fs.mkdir(path.dirname(binary), { recursive: true });
  await fs.writeFile(binary, 'fixture');
  return { dir, binary };
}

test('targets the verified global npm tree with a fixed package and bounded execution', async t => {
  const modules = process.platform === 'win32' ? 'node_modules' : 'lib/node_modules';
  const { binary, dir } = await fixture(t, `${modules}/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/test/bin/codex.exe`);
  const calls = [];
  const root = path.join(dir, modules);
  const options = {
    locateNpm: async () => ({ node: 'node', cli: 'npm-cli.js' }),
    execute: async (cmd, args, bounds) => { calls.push({ cmd, args, bounds }); return root; },
  };
  await upgradeSelectedCodex(binary, options);
  assert.deepEqual(calls.map(c => c.args), [
    ['npm-cli.js', 'root', '--global'],
    ['npm-cli.js', 'install', '--global', '--prefix', dir, '--ignore-scripts', '--no-audit', '--no-fund', '@openai/codex@latest'],
  ]);
  assert.ok(calls.every(c => c.bounds.timeout > 0 && c.bounds.cap > 0));
  const foreign = await fixture(t, `${modules}/@openai/codex/vendor/test/bin/codex.exe`);
  await assert.rejects(upgradeSelectedCodex(foreign.binary, options), /安装来源/);
  assert.equal(calls.filter(c => c.args.includes('install')).length, 1);
});

test('native updater verifies support and uses the exact executable without a terminal', async t => {
  const { binary } = await fixture(t, 'path with spaces/codex');
  const real = await fs.realpath(binary);
  const calls = [];
  const execute = async (cmd, args) => { assert.equal(cmd, real); calls.push(args); return 'Usage: codex update [OPTIONS]'; };
  await upgradeSelectedCodex(binary, { execute });
  assert.deepEqual(calls, [['update', '--help'], ['update']]);
  await assert.rejects(upgradeSelectedCodex(binary, { execute: async (_cmd, args) => {
    assert.deepEqual(args, ['update', '--help']); return 'Usage: codex [OPTIONS]';
  } }), /未提供内置更新命令/);
});

function service(upgradeBinary) {
  let version = 'codex-cli 0.144.4';
  const app = new CodexService({ command: 'configured-cli', resolve: async custom => {
    assert.equal(custom, 'configured-cli'); return '/selected/codex';
  }, execute: async (_cmd, args) => args[0] === '--version' ? version : 'Not logged in',
  upgradeBinary: (command, options) => upgradeBinary(v => { version = v; }, command, options) });
  return app;
}

test('duplicate clicks share one upgrade, jobs exclude it, and success returns the active status', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let installs = 0;
  const app = service(async (setVersion, command) => {
    assert.equal(command, '/selected/codex'); installs++; await gate; setVersion('codex-cli 0.164.0');
  });
  app.jobs.set('busy', new AbortController());
  await assert.rejects(app.upgrade(), /当前 Codex 任务/);
  app.jobs.clear();
  const first = app.upgrade();
  assert.equal(app.upgrade(), first);
  await assert.rejects(app.run('ask', {}), /正在升级/);
  release();
  const status = await first;
  assert.equal(status.version, 'codex-cli 0.164.0');
  assert.equal(status.compatible, true);
  assert.equal(status.loggedIn, false);
  await app.upgrade();
  assert.equal(installs, 1);
});

test('shutdown aborts the installer and a version probe must identify Codex before upgrading', async () => {
  let started;
  const running = new Promise(resolve => { started = resolve; });
  const app = service(async (_setVersion, _command, { signal }) => {
    started();
    await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('已取消。')), { once: true }));
  });
  const task = app.upgrade();
  await running;
  app.cancelAll();
  await assert.rejects(task, /已取消/);
  app.execute = async () => 'unrecognized launcher';
  await assert.rejects(app.upgrade(), /无法确认所选程序/);
});

test('installer success with stale selected CLI fails verification, installer errors allow retry', async () => {
  let attempt = 0;
  const app = service(setVersion => {
    if (++attempt === 1) throw new Error('网络不可用');
    if (attempt === 3) setVersion('codex-cli 0.165.1');
  });
  await assert.rejects(app.upgrade(), /升级失败：网络不可用/);
  await assert.rejects(app.upgrade(), /0.144.4.*仍需 0.164.0/);
  assert.equal((await app.upgrade()).compatible, true);
});
