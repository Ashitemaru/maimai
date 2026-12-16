import { useEffect, useRef, useState, type FormEvent } from 'react';
import { messageOf } from './api';
import { formatTimestamp } from './dateTime';
import { useNotify } from './Toast';
import type { ScoreSyncControl } from './useScoreSync';
import type { Settings } from './types';

export function ScoreSyncPanel({
  control,
  settings,
  onSaveToken,
}: {
  control: ScoreSyncControl;
  settings: Settings | null;
  onSaveToken: (token: string) => Promise<void>;
}) {
  const { state, busy, loadError } = control;
  const notify = useNotify();
  const [token, setToken] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const lastSync = state?.lxns.last_sync;
  const job = state?.job;

  async function saveToken(event: FormEvent) {
    event.preventDefault();
    if (savingToken || !token.trim()) return;
    setSavingToken(true);
    try {
      await onSaveToken(token.trim());
      if (active.current) setToken('');
      await control.reload();
    } catch (error) {
      if (active.current) notify(messageOf(error));
    } finally {
      if (active.current) setSavingToken(false);
    }
  }
  async function removeToken() {
    setSavingToken(true);
    try {
      await onSaveToken('');
      await control.reload();
    } catch (error) {
      if (active.current) notify(messageOf(error));
    } finally {
      if (active.current) setSavingToken(false);
    }
  }
  return (
    <div className="score-sync-panels">
      <section className="settings-panel" aria-labelledby="lxns-sync-title">
        <h2 id="lxns-sync-title">同步落雪成绩</h2>
        {loadError && (
          <button className="btn" onClick={() => void control.reload()}>
            重试
          </button>
        )}
        {!state && !loadError && <p role="status">正在获取同步状态…</p>}
        <div className="form-actions">
          <button
            className="btn primary"
            disabled={busy || savingToken || !state?.lxns.configured}
            onClick={() => void control.start()}
          >
            {busy ? '正在同步…' : '从落雪同步'}
          </button>
        </div>
        {job?.state === 'running' && (
          <div className="score-sync-progress" role="status">
            <span className="spinner" />
            <span>{job.message || '正在同步…'}</span>
          </div>
        )}
        {lastSync && (
          <div className="score-sync-receipt">
            <time dateTime={lastSync.synced_at}>{formatTimestamp(lastSync.synced_at)}</time>
            <div className="score-sync-counts">
              <span>
                已同步 <strong>{lastSync.matched}</strong>
              </span>
              <span>
                核准 <strong>{lastSync.confirmed ?? 0}</strong>
              </span>
              <span>
                待核 <strong>{lastSync.pending ?? 0}</strong>
              </span>
            </div>
          </div>
        )}
        <form className="score-token-form" onSubmit={saveToken}>
          <div className="field">
            <label htmlFor="import-token">
              个人 API 密钥{settings?.configured ? ' · 已保存' : ''}
            </label>
            <input
              id="import-token"
              type="password"
              autoComplete="off"
              autoCapitalize="none"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={
                settings?.configured ? '输入新密钥以替换' : '落雪「账号详情」中的个人 API 密钥'
              }
            />
          </div>
          <div className="form-actions">
            <button className="btn" disabled={savingToken || busy || !token.trim()}>
              {savingToken ? '保存中…' : '保存密钥'}
            </button>
            {settings?.configured && (
              <button
                type="button"
                className="btn quiet"
                disabled={savingToken || busy}
                onClick={() => void removeToken()}
              >
                移除密钥
              </button>
            )}
            <a
              href="https://maimai.lxns.net/"
              target="_blank"
              rel="noopener noreferrer"
              className="btn quiet"
            >
              打开落雪 ↗
            </a>
          </div>
        </form>
      </section>
    </div>
  );
}
