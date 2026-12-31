export interface XUser {
  id: string;
  username: string;
  name: string;
  description?: string;
  created_at?: string;
  protected?: boolean;
  verified?: boolean;
  public_metrics?: {
    followers_count: number;
    following_count: number;
    tweet_count: number;
  };
}

export interface XPost {
  id: string;
  text: string;
  author_id?: string;
  created_at?: string;
  conversation_id?: string;
  public_metrics?: {
    like_count?: number;
    repost_count?: number;
    reply_count?: number;
  };
}

export interface XApiErrorBody {
  title?: string;
  detail?: string;
  type?: string;
  status?: number;
  errors?: Array<{ message?: string; code?: number }>;
}

export interface AuditEntry {
  timestamp: string;
  date: string;
  action: 'post' | 'discover' | 'follow' | 'blocked' | 'preflight';
  mode: 'live' | 'dry-run';
  status: 'ok' | 'skipped' | 'error';
  detail: string;
  id?: string;
}

export interface State {
  lastPostDate: string | null;
  usedPostIndices: number[];
  suggestedUserIds: string[];
  approvedFollowIds: string[];
  lastFollowAt: string | null;
  lastRunAt: string | null;
  audit: AuditEntry[];
}

export interface FollowSuggestion {
  userId: string;
  username: string;
  name: string;
  score: number;
  reasons: string[];
  recentPostCount: number;
  bio: string;
}

export interface DailyReport {
  date: string;
  mode: 'live' | 'dry-run';
  handle: string;
  post: { status: 'published' | 'dry-run' | 'skipped'; text?: string; id?: string; reason?: string };
  discovery: { status: 'ok' | 'dry-run' | 'skipped'; suggestions: FollowSuggestion[]; reason?: string };
  followBack: { status: 'ok' | 'dry-run' | 'skipped'; count: number; reason?: string };
  reactQueue: { status: 'ok' | 'dry-run' | 'skipped'; count: number; reason?: string };
}
