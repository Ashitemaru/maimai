import { useEffect, useState } from 'react';
import { api, messageOf } from './api';
import { ChartTypeBadge } from './ChartBadges';
import type { Chart, Preferences, Settings, Venue } from './types';
import { PreferencesPanel } from './Preferences';
import { CatalogUpdatePanel } from './CatalogUpdate';
import type { CatalogUpdateControl } from './useCatalogUpdate';
import { ScoreSyncPanel } from './ScoreSyncPanel';
import type { ScoreSyncControl } from './useScoreSync';
import { Heading } from './ui';

type DeletedSongItem = {
  song_id: number;
  title: string;
  artist: string;
  type: Chart['type'];
  deleted_at: string;
};

function DeletedSongsPanel({
  revision,
  onChanged,
  notify,
}: {
  revision: number;
  onChanged: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [items, setItems] = useState<DeletedSongItem[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    const control = new AbortController();
    api<{ items: DeletedSongItem[] }>('/songs/deleted', { signal: control.signal })
      .then((data) => setItems(data.items || []))
      .catch((error) => {
        if (!control.signal.aborted) notify(messageOf(error));
      });
    return () => control.abort();
  }, [revision, notify]);

  async function restore(song: DeletedSongItem) {
    if (busyId !== null) return;
    setBusyId(song.song_id);
    try {
      await api('/songs/' + encodeURIComponent(String(song.song_id)) + '/deleted', {
        method: 'PUT',
        body: JSON.stringify({ deleted: false }),
      });
      setItems((prev) => prev.filter((item) => item.song_id !== song.song_id));
      notify(`已撤销删除：${song.title}`);
      await onChanged();
    } catch (error) {
      notify(messageOf(error));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="settings-panel" aria-labelledby="deleted-songs-title">
      <h2 id="deleted-songs-title">已删除歌曲</h2>
      {items.length ? (
        <ul className="deleted-song-list">
          {items.map((item) => (
            <li key={item.song_id} className="deleted-song-row">
              <div className="deleted-song-info">
                <strong>{item.title}</strong>
                <div className="deleted-song-meta">
                  <ChartTypeBadge type={item.type} />
                  {item.artist && <span>{item.artist}</span>}
                </div>
              </div>
              <button
                type="button"
                className="btn"
                disabled={busyId !== null}
                onClick={() => void restore(item)}
              >
                {busyId === item.song_id ? '撤销中…' : '撤销'}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="deleted-song-empty">
          暂无手动标记的已删除歌曲（可在谱面详情中标记，已删除歌曲不计入图鉴、完成表和统计）。
        </p>
      )}
    </section>
  );
}

export function SettingsPage({
  settings,
  scoreSync,
  venues,
  onSave,
  catalog,
  preferences,
  preferencesError,
  onRetryPreferences,
  onSavePreferences,
  revision,
  onChanged,
  notify,
}: {
  settings: Settings | null;
  scoreSync: ScoreSyncControl;
  venues: Venue[];
  onSave: (token: string) => Promise<void>;
  catalog: CatalogUpdateControl;
  preferences: Preferences | null;
  preferencesError: string;
  onRetryPreferences: () => void;
  onSavePreferences: (value: Preferences) => Promise<void>;
  revision: number;
  onChanged: () => Promise<void>;
  notify: (message: string) => void;
}) {
  return (
    <>
      <Heading eyebrow="CONNECTED TO YOUR PLAY" title="数据与同步" />
      <ScoreSyncPanel
        control={scoreSync}
        settings={settings}
        venues={venues}
        revision={revision}
        onSaveToken={onSave}
        onChanged={onChanged}
      />
      <PreferencesPanel
        preferences={preferences}
        loadError={preferencesError}
        onRetry={onRetryPreferences}
        onSave={onSavePreferences}
      />
      <CatalogUpdatePanel control={catalog} />
      <DeletedSongsPanel revision={revision} onChanged={onChanged} notify={notify} />
      <section className="settings-panel export-panel" aria-labelledby="export-title">
        <h2 id="export-title">导出</h2>
        <div className="form-actions">
          <a className="btn" href="/api/export/venues.csv" download>
            导出 AP 机厅记录
          </a>
          <a className="btn" href="/api/export/venue-locations.csv" download>
            导出机厅坐标
          </a>
          <a className="btn" href="/api/export/assets.zip" download>
            导出封面素材包
          </a>
        </div>
      </section>
    </>
  );
}
