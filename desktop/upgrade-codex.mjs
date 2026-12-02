import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const manual = '无法确认当前 Codex CLI 的安装来源。请使用原安装方式升级，再返回 GifHop。';

async function regularFile(file) {
  try { return (await fs.stat(file)).isFile(); } catch { return false; }
}

async function findNpm() {
  const win = process.platform === 'win32';
  const dirs = [...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const dir of dirs.filter(dir => path.isAbsolute(dir))) {
    const node = path.join(dir, win ? 'node.exe' : 'node');
    if (!await regularFile(node)) continue;
    const npm = win ? path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js') : path.join(dir, 'npm');
    try {
      const cli = await fs.realpath(npm);
      if (path.basename(cli) === 'npm-cli.js' && await regularFile(cli)) return { node, cli };
    } catch { /* Node installations need not include npm. */ }
  }
  throw new Error('找不到可用的 Node.js 和 npm，请使用原安装方式升级 Codex CLI。');
}

// Only upgrade an npm global if its actual native payload is the one GifHop selected.
export async function upgradeSelectedCodex(binary, { execute, signal, locateNpm = findNpm }) {
  const real = await fs.realpath(binary);
  const parts = real.split(path.sep);
  const options = { cwd: os.homedir(), timeout: 120_000, cap: 256 * 1024, signal };
  if (parts.includes('node_modules')) {
    const { node, cli } = await locateNpm();
    const root = (await execute(node, [cli, 'root', '--global'], { ...options, timeout: 8000 })).trim();
    if (!path.isAbsolute(root)) throw new Error(manual);
    const globalModules = await fs.realpath(root);
    const payload = path.relative(globalModules, real).split(path.sep).join('/');
    if (!/^@openai\/(?:codex\/node_modules\/@openai\/)?codex(?:-(?:win32|darwin|linux)-(?:arm64|x64))?\/vendor\/[^/]+\/(?:bin\/|codex\/)?codex(?:\.exe)?$/u.test(payload)) throw new Error(manual);
    const prefix = process.platform === 'win32' ? path.dirname(root) : path.dirname(path.dirname(root));
    await execute(node, [cli, 'install', '--global', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', '@openai/codex@latest'], options);
  } else {
    // Native distributions provide their own updater. An old CLI might interpret an
    // unknown subcommand as a prompt; verify the subcommand's own usage before running it.
    const help = await execute(real, ['update', '--help'], { ...options, timeout: 5000 });
    if (!/^Usage:\s+codex update\b/im.test(help)) throw new Error('此 Codex CLI 未提供内置更新命令，请使用原安装方式升级。');
    await execute(real, ['update'], options);
  }
}
