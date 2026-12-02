import { spawn } from 'node:child_process';

// Fixed install commands only. No renderer input ever reaches here:
// the renderer can only ask for an install, never supply a command.
export const INSTALL_COMMANDS = {
  darwin: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh; codex login',
  win32: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"; codex login',
};

export function installTerminalSpec(platform = process.platform) {
  const command = INSTALL_COMMANDS[platform];
  if (!command) throw new Error('当前系统不支持一键打开终端安装 Codex，请手动安装后返回应用。');
  if (platform === 'darwin') {
    return {
      command: 'osascript',
      args: [
        '-e', 'tell application "Terminal" to activate',
        '-e', `tell application "Terminal" to do script "${command}"`,
      ],
    };
  }
  if (platform === 'win32') {
    return { command: 'cmd.exe', args: ['/c', 'start', '', 'cmd.exe', '/k', command] };
  }
  // 不支持的系统在函数入口已拦截，这里只防御新平台被误加入映射表。
  throw new Error('当前系统不支持一键打开终端安装 Codex，请手动安装后返回应用。');
}

export function launchInstallTerminal({ platform = process.platform, spawnProcess = spawn } = {}) {
  const spec = installTerminalSpec(platform);
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnProcess(spec.command, spec.args, { detached: true, stdio: 'ignore' });
    } catch {
      reject(new Error(`无法打开终端安装 Codex，请手动在终端运行 ${INSTALL_COMMANDS[platform]}。`));
      return;
    }
    let settled = false;
    // Give a failed spawn (for example a missing terminal) one tick to
    // report before reporting success: resolving immediately would hide it.
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.unref?.();
      resolve(true);
    }, 100);
    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`无法打开终端安装 Codex，请手动在终端运行 ${INSTALL_COMMANDS[platform]}。`));
    });
  });
}
