import React, { useEffect, useRef, useState } from "react";
import { Check, Plug } from "lucide-react";
import { desktop } from "../desktop-client";

export function ConnectionStatus({ status, onStatus, busy }) {
  const [checking, setChecking] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [installLaunched, setInstallLaunched] = useState(false);
  const [installError, setInstallError] = useState('');
  const [upgrading, setUpgrading] = useState(false);
  const [upgradeError, setUpgradeError] = useState('');
  const [upgradedVersion, setUpgradedVersion] = useState('');
  const upgradePending = useRef(false);
  const generation = useRef(0);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    let alive = true;
    let pending = false;
    const refresh = async () => {
      if (!alive || pending || upgradePending.current || busyRef.current || document.visibilityState === "hidden") return;
      const current = generation.current;
      pending = true;
      setChecking(true);
      try {
        const value = await desktop.status();
        if (alive && current === generation.current) {
          if (value.compatible !== false) setUpgradeError('');
          onStatus(value);
        }
      } catch (error) {
        if (alive && current === generation.current) onStatus({ ready: false, message: error.message || "Codex 检测失败，请检查本机安装和登录。" });
      } finally {
        pending = false;
        if (alive) setChecking(false);
      }
    };
    // Recheck after external installation/login without polling or duplicate requests.
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    refresh();
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [onStatus]);
  useEffect(() => () => { generation.current++; }, []);
  useEffect(() => {
    if (!upgradedVersion) return;
    const timer = setTimeout(() => setUpgradedVersion(''), 3000);
    return () => clearTimeout(timer);
  }, [upgradedVersion]);

  const handleUpgrade = async () => {
    if (upgradePending.current || busyRef.current) return;
    upgradePending.current = true;
    // Discard any status probe that began before the upgrade.
    const current = ++generation.current;
    setUpgrading(true);
    setChecking(false);
    setUpgradeError('');
    try {
      const updated = await desktop.upgradeCodex();
      if (current !== generation.current) return;
      if (!updated?.compatible || !updated.version) throw new Error('升级后未检测到兼容版本，请重试。');
      onStatus(updated);
      setUpgradedVersion(updated.version);
    } catch (error) {
      if (current === generation.current) setUpgradeError(error?.message || 'Codex CLI 升级失败，请重试。');
    } finally {
      upgradePending.current = false;
      if (current === generation.current) setUpgrading(false);
    }
  };
  if (upgradedVersion) return (
    <div className="connection-banner connection-upgraded" role="status">
      <Check size={16} aria-hidden="true" /><p><strong>Codex CLI 已升级</strong>。当前版本为 {upgradedVersion}。</p>
    </div>
  );
  if (!status || status.ready || status.mode === "browser-preview") return null;
  const label = status.installed === false ? "未找到 Codex" : status.compatible === false ? "Codex 需升级" : status.loggedIn === false ? "Codex 未登录" : "Codex 未连接";
  const detail = status.message && status.message !== label ? status.message : "请检查 Codex 安装和登录后返回应用。";
  const handleInstall = async () => {
    if (installing || typeof desktop.installCodex !== "function") return;
    setInstalling(true);
    setInstallError('');
    setInstallLaunched(false);
    try {
      await desktop.installCodex();
      setInstallLaunched(true);
    } catch (error) {
      setInstallError(error.message || "无法打开终端，请手动安装 Codex CLI。");
    } finally {
      setInstalling(false);
    }
  };
  return (
    <div className="connection-banner" role="alert" aria-label={label} aria-busy={checking || upgrading}>
      <Plug size={16} aria-hidden="true" />
      <div className="connection-banner-text">
        <p><strong>{label}</strong>。{detail}</p>
        {status.compatible === false && upgradeError && <p className="connection-install-note" role="alert">{upgradeError}</p>}
        {status.installed === false && installLaunched && <p className="connection-install-note">已打开终端，请在终端里完成安装和登录，然后回到 GifHop。</p>}
        {status.installed === false && installError && <p className="connection-install-note" role="alert">{installError}</p>}
      </div>
      {status.installed !== false && status.compatible === false && (
        <button type="button" className="button generate-reference-button connection-install-button" disabled={busy || upgrading} onClick={handleUpgrade}>
          {upgrading ? '正在升级…' : upgradeError ? '重试升级' : '立即升级'}
        </button>
      )}
      {status.installed === false && (
        <button type="button" className="button generate-reference-button connection-install-button" disabled={installing} onClick={handleInstall}>
          {installing ? "正在打开终端…" : "安装 Codex CLI"}
        </button>
      )}
    </div>
  );
}
