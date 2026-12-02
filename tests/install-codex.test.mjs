import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installTerminalSpec, launchInstallTerminal } from '../desktop/install-codex.mjs';

test('macOS install opens Terminal with the fixed installer, never a shell', () => {
  const spec = installTerminalSpec('darwin');
  assert.equal(spec.command, 'osascript');
  const script = spec.args.join(' ');
  assert.match(script, /curl -fsSL https:\/\/chatgpt\.com\/codex\/install\.sh \| sh/);
  assert.match(script, /codex login/);
  assert.doesNotMatch(script, /npm install/);
});

test('Windows install opens a terminal with the fixed PowerShell installer', () => {
  const spec = installTerminalSpec('win32');
  assert.equal(spec.command, 'cmd.exe');
  const joined = spec.args.join(' ');
  assert.match(joined, /install\.ps1/);
  assert.match(joined, /codex login/);
});

test('unsupported platforms are rejected instead of guessing a terminal', () => {
  for (const platform of ['linux', 'freebsd']) {
    assert.throws(() => installTerminalSpec(platform), /不支持一键打开终端/);
  }
});

test('launch resolves once the terminal spawns and detaches', async () => {
  let unrefed = false;
  const calls = [];
  const result = await launchInstallTerminal({
    platform: 'darwin',
    spawnProcess: (command, args, options) => {
      calls.push([command, args, options]);
      return { on: () => {}, unref: () => { unrefed = true; } };
    },
  });
  assert.equal(result, true);
  assert.equal(calls[0][0], 'osascript');
  assert.equal(calls[0][2].detached, true);
  assert.equal(calls[0][2].shell, undefined);
  assert.equal(unrefed, true);
});

test('launch reports the manual command when no terminal can be opened', async () => {
  await assert.rejects(
    launchInstallTerminal({
      platform: 'darwin',
      spawnProcess: () => ({ on: (_event, callback) => callback(new Error('spawn ENOENT')), unref: () => {} }),
    }),
    /手动在终端运行.*codex login/,
  );
  assert.throws(() => installTerminalSpec('freebsd'), /不支持一键打开终端/);
});
