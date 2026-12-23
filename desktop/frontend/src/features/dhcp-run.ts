// DHCP 模拟的执行状态：dhcp.start 返回 taskId，页面轮询 dhcp.status 增量合并结果与日志。
import type { DhcpPlan } from './dhcp-draft.ts';

export type DhcpIface = { name: string; index: number; mac: string; up: boolean; v4: string[]; v6: string[] };
export type DhcpReplyOpt = { code: number; name: string; text: string; hex: string };
export type DhcpReply = { kind: string; status?: string; rapid?: boolean; summary: string; from: string; via: 'local' | 'capture'; opts: DhcpReplyOpt[] | null };
export type DhcpResultStatus = 'running' | 'pass' | 'fail' | 'timeout' | 'skipped' | 'error' | 'cancelled';
export type DhcpResult = {
  seq: number; client: number; step: number; ip: string; mac: string; msg: string; expect: string;
  status: DhcpResultStatus; actual: string; detail: string; dest: string; xid: string; attempts: number; rttMs: number; at: string; reply?: DhcpReply;
};
export type DhcpLogLine = { seq: number; at: string; level: 'info' | 'warn' | 'error'; text: string };
export type DhcpSummary = { total: number; pass: number; fail: number; timeout: number; skipped: number; error: number; cancelled: number; hints: string[] | null };
export type DhcpStatusData = { taskId: string; status: string; message: string; seq: number; results: DhcpResult[]; logs: DhcpLogLine[]; summary: DhcpSummary | null; elapsed: number };
export type DhcpRunPhase = 'idle' | 'starting' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type DhcpRunState = {
  taskId: string; phase: DhcpRunPhase; message: string; seq: number;
  results: Record<string, DhcpResult>; logs: DhcpLogLine[]; summary: DhcpSummary | null; warnings: string[]; elapsed: number;
  clients: { ip: string; mac: string }[]; steps: { msg: string; expect: string }[]; protocol: DhcpPlan['protocol'] | '';
};

export const DHCP_LOG_KEEP = 2000;
export const resultKey = (client: number, step: number) => `${client}:${step}`;
export const idleRun = (): DhcpRunState => ({ taskId: '', phase: 'idle', message: '', seq: 0, results: {}, logs: [], summary: null, warnings: [], elapsed: 0, clients: [], steps: [], protocol: '' });

export function startedRun(plan: DhcpPlan, taskId: string, warnings: string[]): DhcpRunState {
  return {
    ...idleRun(), taskId, phase: 'running', warnings,
    clients: plan.clients.map(c => ({ ip: c.ip, mac: c.mac })),
    steps: plan.clients[0]?.steps.map(s => ({ msg: s.msg, expect: s.expect })) || [],
    protocol: plan.protocol
  };
}

export function mergeStatus(state: DhcpRunState, data: DhcpStatusData): DhcpRunState {
  if (data.taskId !== state.taskId) return state;
  const results = { ...state.results };
  for (const r of data.results || []) {
    const k = resultKey(r.client, r.step);
    if (!results[k] || results[k].seq < r.seq) results[k] = r;
  }
  const known = state.logs.length ? state.logs[state.logs.length - 1].seq : 0;
  const fresh = (data.logs || []).filter(l => l.seq > known).sort((a, b) => a.seq - b.seq);
  const logs = fresh.length ? [...state.logs, ...fresh].slice(-DHCP_LOG_KEEP) : state.logs;
  const phase = (['running', 'succeeded', 'failed', 'cancelled'] as const).find(p => p === data.status) || state.phase;
  return { ...state, results, logs, phase, message: data.message || state.message, seq: Math.max(state.seq, data.seq || 0), summary: data.summary ?? state.summary, elapsed: data.elapsed ?? state.elapsed };
}

export const DHCP_STATUS_LABEL: Record<DhcpResultStatus | 'pending', [string, string]> = {
  pending: ['等待', ''], running: ['进行中', 'info'], pass: ['符合预期', 'ok'], fail: ['不符', 'danger'],
  timeout: ['超时', 'warn'], skipped: ['跳过', ''], error: ['出错', 'danger'], cancelled: ['已取消', '']
};

export type DhcpRunCounts = Record<DhcpResultStatus | 'pending', number> & { total: number; done: number };
export function runCounts(state: DhcpRunState): DhcpRunCounts {
  const c: DhcpRunCounts = { pending: 0, running: 0, pass: 0, fail: 0, timeout: 0, skipped: 0, error: 0, cancelled: 0, total: state.clients.length * state.steps.length, done: 0 };
  for (const r of Object.values(state.results)) c[r.status]++;
  c.pending = Math.max(0, c.total - Object.keys(state.results).length);
  c.done = c.total - c.pending - c.running;
  return c;
}

export type DhcpRow = { client: number; step: number; ip: string; mac: string; msg: string; expect: string; result?: DhcpResult };
// 表格行按客户端、步骤展开；只看异常时隐藏等待、进行中和符合预期的行。
export function runRows(state: DhcpRunState, onlyIssues: boolean): DhcpRow[] {
  const rows: DhcpRow[] = [];
  state.clients.forEach((c, ci) => state.steps.forEach((s, si) => {
    const result = state.results[resultKey(ci, si)];
    if (onlyIssues && (!result || result.status === 'pass' || result.status === 'running')) return;
    rows.push({ client: ci, step: si, ip: c.ip, mac: c.mac, msg: s.msg, expect: s.expect, result });
  }));
  return rows;
}

export const isActive = (phase: DhcpRunPhase) => phase === 'starting' || phase === 'running';
