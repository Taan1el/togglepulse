import type {
  FeatureFlag,
  CreateFlagPayload,
  UpdateRolloutPayload,
  EvaluationContext,
  EvaluationResult,
  FlagStats,
  FlagChange,
  ApiResponse,
} from '../../../shared/types.js';

// BASE_URL is '/' for the real app, so this resolves to '/api'.
const API_BASE = `${import.meta.env.BASE_URL}api`;

// The server sends errors as application/problem+json, which still carries the earlier
// success, code and error fields. Anything that is not JSON at all, such as an HTML page
// from a proxy, becomes a plain message with the status instead of a parse failure.
const JSON_TYPE = /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i;

export async function readApiResponse<T>(res: Response, fallback: string): Promise<ApiResponse<T>> {
  // A response that names a media type must name a JSON one. Without a type, parsing decides.
  const type = res.headers?.get('content-type');
  if (type && !JSON_TYPE.test(type)) throw new Error(`${fallback} (HTTP ${res.status})`);
  try {
    return (await res.json()) as ApiResponse<T>;
  } catch {
    throw new Error(`${fallback} (HTTP ${res.status})`);
  }
}

export async function fetchHealth(): Promise<{ status: string; service: string }> {
  const res = await fetch(`${API_BASE}/health`);
  return res.json();
}

export async function fetchFlags(): Promise<FeatureFlag[]> {
  const res = await fetch(`${API_BASE}/flags`);
  const json = await readApiResponse<FeatureFlag[]>(res, 'Failed to fetch flags');
  if (!json.success || !json.data) throw new Error(json.error || 'Failed to fetch flags');
  return json.data;
}

export async function fetchFlagByKey(key: string): Promise<FeatureFlag> {
  const res = await fetch(`${API_BASE}/flags/${key}`);
  const json = await readApiResponse<FeatureFlag>(res, 'Failed to fetch flag');
  if (!json.success || !json.data) throw new Error(json.error || 'Failed to fetch flag');
  return json.data;
}

export async function createFlag(payload: CreateFlagPayload): Promise<FeatureFlag> {
  const res = await fetch(`${API_BASE}/flags`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await readApiResponse<FeatureFlag>(res, 'Failed to create flag');
  if (!json.success || !json.data) throw new Error(json.error || 'Failed to create flag');
  return json.data;
}

export async function updateRollout(
  key: string,
  payload: UpdateRolloutPayload
): Promise<FeatureFlag> {
  const res = await fetch(`${API_BASE}/flags/${key}/rollout`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await readApiResponse<FeatureFlag>(res, 'Failed to update rollout');
  if (!json.success || !json.data) throw new Error(json.error || 'Failed to update rollout');
  return json.data;
}

export async function toggleKillSwitch(
  key: string,
  environment: string,
  active: boolean
): Promise<FeatureFlag> {
  const res = await fetch(`${API_BASE}/flags/${key}/killswitch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ environment, active }),
  });
  const json = await readApiResponse<FeatureFlag>(res, 'Failed to toggle kill switch');
  if (!json.success || !json.data) throw new Error(json.error || 'Failed to toggle kill switch');
  return json.data;
}

export async function evaluateFlag(
  key: string,
  environment: string,
  context: EvaluationContext
): Promise<EvaluationResult> {
  const res = await fetch(`${API_BASE}/flags/${key}/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ environment, context }),
  });
  const json = await readApiResponse<EvaluationResult>(res, 'Evaluation failed');
  if (!json.success || !json.data) throw new Error(json.error || 'Evaluation failed');
  return json.data;
}

export async function fetchStats(key: string): Promise<FlagStats> {
  const res = await fetch(`${API_BASE}/flags/${key}/stats`);
  const json = await readApiResponse<FlagStats>(res, 'Failed to fetch stats');
  if (!json.success || !json.data) throw new Error(json.error || 'Failed to fetch stats');
  return json.data;
}

export async function deleteFlag(key: string): Promise<void> {
  const res = await fetch(`${API_BASE}/flags/${key}`, { method: 'DELETE' });
  const json = await readApiResponse<{ deleted: boolean }>(res, 'Failed to delete flag');
  if (!json.success) throw new Error(json.error || 'Failed to delete flag');
}

export async function fetchChanges(flagKey?: string, limit?: number): Promise<FlagChange[]> {
  const params = new URLSearchParams();
  if (flagKey) params.set('flagKey', flagKey);
  if (limit !== undefined) params.set('limit', String(limit));
  const query = params.toString();
  const res = await fetch(`${API_BASE}/changes${query ? `?${query}` : ''}`);
  const json = await readApiResponse<FlagChange[]>(res, 'Failed to fetch changes');
  if (!json.success || !Array.isArray(json.data)) throw new Error(json.error || 'Failed to fetch changes');
  return json.data;
}
