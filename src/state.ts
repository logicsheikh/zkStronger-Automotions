import fs from 'node:fs';
import path from 'node:path';
import type { AuditEntry, State } from './types.js';

const RETENTION_DAYS = 90;

export function emptyState(): State {
  return {
    lastPostDate: null,
    usedPostIndices: [],
    suggestedUserIds: [],
    approvedFollowIds: [],
    lastFollowAt: null,
    lastRunAt: null,
    audit: [],
  };
}

export function statePath(dataDir: string): string {
  return path.join(dataDir, 'state.json');
}

export function loadState(dataDir: string): State {
  const file = statePath(dataDir);
  if (!fs.existsSync(file)) return emptyState();
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object') return emptyState();
  const s = parsed as Partial<State>;
  return {
    lastPostDate: typeof s.lastPostDate === 'string' ? s.lastPostDate : null,
    usedPostIndices: Array.isArray(s.usedPostIndices) ? s.usedPostIndices.filter((n): n is number => typeof n === 'number') : [],
    suggestedUserIds: Array.isArray(s.suggestedUserIds) ? s.suggestedUserIds.filter((x): x is string => typeof x === 'string') : [],
    approvedFollowIds: Array.isArray(s.approvedFollowIds) ? s.approvedFollowIds.filter((x): x is string => typeof x === 'string') : [],
    lastFollowAt: typeof s.lastFollowAt === 'string' ? s.lastFollowAt : null,
    lastRunAt: typeof s.lastRunAt === 'string' ? s.lastRunAt : null,
    audit: Array.isArray(s.audit) ? s.audit : [],
  };
}

export function saveState(dataDir: string, state: State): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = statePath(dataDir);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function pruneState(state: State, today: Date): State {
  const cutoff = new Date(today.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return {
    ...state,
    usedPostIndices: state.usedPostIndices.slice(-500),
    suggestedUserIds: state.suggestedUserIds.slice(-500),
    audit: state.audit.filter((entry) => entry.date >= cutoff).slice(-2000),
  };
}

export function appendAudit(dataDir: string, entry: Omit<AuditEntry, 'timestamp'>): void {
  const state = loadState(dataDir);
  state.audit.push({ ...entry, timestamp: new Date().toISOString() });
  saveState(dataDir, pruneState(state, new Date()));
}
