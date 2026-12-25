import type { SyncResult } from './types';

export interface ScoreSyncJob {
  id: string;
  state: 'running' | 'succeeded' | 'failed';
  message?: string;
  result?: SyncResult | null;
  error: { code: string; message: string } | null;
}
export interface ScoreSyncStatus {
  job: ScoreSyncJob | null;
  lxns: {
    configured: boolean;
    last_sync: SyncResult | null;
  };
}
