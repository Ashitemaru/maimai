import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, messageOf } from './api';
import { ChartTypeBadge, DifficultyBadge } from './ChartBadges';
import { chartName } from './chartLabels';
import { formatTimestamp } from './dateTime';
import { useNotify } from './Toast';
import { JacketImage } from './ui';
import type { ScoreSyncControl } from './useScoreSync';
import type { Chart, ChartList, Settings, Venue } from './types';

export function ScoreSyncPanel({
  control,
  settings,
  venues,
  revision,
  onSaveToken,
  onChanged,
}: {
  control: ScoreSyncControl;
  settings: Settings | null;
  venues: Venue[];
  revision: number;
  onSaveToken: (token: string) => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const { state, busy, loadError } = control;
  const notify = useNotify();
  const [token, setToken] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [venuePending, setVenuePending] = useState<Chart[]>([]);
  const [selectedVenues, setSelectedVenues] = useState<Record<string, string>>({});
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const lastSync = state?.lxns.last_sync;
  const job = state?.job;
  const venueChoices = useMemo(
    () => [...venues].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    [venues],
  );

  useEffect(() => {
    const controller = new AbortController();
    api<ChartList>('/charts?status=venue_pending&limit=200', {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then((data) => {
        if (!controller.signal.aborted && active.current) setVenuePending(data.items || []);
      })
      .catch(() => {
        /* Ignore background fetch errors here; main sync panel already reports load errors. */
      });
    return () => controller.abort();
  }, [revision, lastSync?.synced_at]);

  async function submitVenue(chart: Chart) {
    const chosen = (selectedVenues[chart.chart_key] || '').trim();
    if (!chosen) {
      notify('请先选择 AP 机厅');
      return;
    }
    if (submittingKey) return;
    setSubmittingKey(chart.chart_key);
    try {
      await api<{ chart: Chart }>('/charts/' + encodeURIComponent(chart.chart_key) + '/ap-record', {
        method: 'PUT',
        body: JSON.stringify({
          expected_revision: chart.record_revision ?? 0,
          request_id: crypto.randomUUID(),
          venue: chosen,
        }),
      });
      if (active.current) {
        setVenuePending((prev) => prev.filter((item) => item.chart_key !== chart.chart_key));
        setSelectedVenues((prev) => {
          const next = { ...prev };
          delete next[chart.chart_key];
          return next;
        });
      }
      notify(`已保存机厅：${chartName(chart)}`);
      await onChanged();
    } catch (error) {
      if (active.current) notify(messageOf(error));
    } finally {
      if (active.current) setSubmittingKey(null);
    }
  }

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
              {venuePending.length > 0 && (
                <span>
                  待补机厅 <strong>{venuePending.length}</strong>
                </span>
              )}
            </div>
          </div>
        )}
        {venuePending.length > 0 && (
          <div className="venue-pending-box" aria-labelledby="venue-pending-title">
            <div className="venue-pending-head">
              <h3 id="venue-pending-title">待补 AP 机厅（{venuePending.length}）</h3>
              <p>以下谱面已从落雪确认 AP，选好机厅提交后直接入库。</p>
            </div>
            <ul className="venue-pending-list">
              {venuePending.map((chart) => {
                const chosen = selectedVenues[chart.chart_key] || '';
                const isSubmitting = submittingKey === chart.chart_key;
                return (
                  <li key={chart.chart_key} className="venue-pending-row">
                    <div className="venue-pending-song">
                      <JacketImage
                        src={chart.thumbnail_url || chart.jacket_url}
                        loading="lazy"
                        retryKey={revision}
                      />
                      <div className="venue-pending-info">
                        <strong>{chartName(chart)}</strong>
                        <div className="venue-pending-meta">
                          <ChartTypeBadge type={chart.type} />
                          <DifficultyBadge
                            difficulty={chart.difficulty}
                            name={chart.difficulty_name}
                            constant={chart.constant}
                            type={chart.type}
                          />
                          {chart.provider_achievement != null && (
                            <span>{chart.provider_achievement.toFixed(4)}%</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="venue-pending-actions">
                      <select
                        aria-label={`${chartName(chart)} 的 AP 机厅`}
                        value={chosen}
                        disabled={isSubmitting || !venueChoices.length}
                        onChange={(event) =>
                          setSelectedVenues((prev) => ({
                            ...prev,
                            [chart.chart_key]: event.target.value,
                          }))
                        }
                      >
                        <option value="">选择机厅</option>
                        {venueChoices.map((item) => (
                          <option key={item.name} value={item.name}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={isSubmitting || submittingKey !== null || !chosen}
                        onClick={() => void submitVenue(chart)}
                      >
                        {isSubmitting ? '提交中…' : '提交'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {!venueChoices.length && (
              <p className="venue-pending-empty">请先在「我的机厅」中新增机厅。</p>
            )}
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
