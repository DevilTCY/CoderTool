import type { LogSource } from '../bridge.ts';
import { defaultNodeLogs } from './log-node.ts';

const storageKey = 'logsTool.fileRules';

export const builtinLogTypes = ['ipplus', 'ipplus_dhcp', 'ipplus_dhcp_worker'] as const;

export type FileRule = {
  id: string;
  type: string;
  patterns: string[];
  timestampRegex: string;
  timestampLayout: string;
  localName: string;
};

type RuleStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function isBuiltinLogType(type: string) {
  return (builtinLogTypes as readonly string[]).includes(type);
}

export function defaultFileRules(): FileRule[] {
  return defaultNodeLogs('/').map(log => ({
    id: log.type,
    type: log.type,
    patterns: [...log.patterns],
    timestampRegex: '',
    timestampLayout: '',
    localName: '',
  }));
}

function cleanPatterns(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map(item => String(item || '').trim()).filter(Boolean);
}

function normalizeStored(value: unknown): FileRule | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<FileRule>;
  const type = String(item.type || '').trim();
  const patterns = cleanPatterns(item.patterns);
  if (!type || !patterns.length) return null;
  return {
    id: String(item.id || type).trim() || type,
    type,
    patterns,
    timestampRegex: String(item.timestampRegex || '').trim(),
    timestampLayout: String(item.timestampLayout || '').trim(),
    localName: isBuiltinLogType(type) ? '' : String(item.localName || '').trim(),
  };
}

export function parseFileRules(raw: string): FileRule[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultFileRules();
    const seen = new Set<string>();
    const rules: FileRule[] = [];
    for (const item of parsed) {
      const rule = normalizeStored(item);
      if (!rule || seen.has(rule.type)) continue;
      seen.add(rule.type);
      rules.push(rule);
    }
    return rules;
  } catch {
    return defaultFileRules();
  }
}

export function loadFileRules(storage: Pick<RuleStore, 'getItem'>): FileRule[] {
  const raw = storage.getItem(storageKey);
  if (raw == null) return defaultFileRules();
  return parseFileRules(raw);
}

export function storeFileRules(storage: Pick<RuleStore, 'setItem'>, rules: FileRule[]) {
  storage.setItem(storageKey, JSON.stringify(rules));
}

export function upsertFileRule(rules: FileRule[], draft: FileRule): { rules: FileRule[]; rule?: FileRule; error?: string } {
  const type = draft.type.trim();
  if (!type) return { rules, error: '请填写类型名称' };
  if (/[\\/]/.test(type)) return { rules, error: '类型名称不能包含斜杠' };
  const patterns = draft.patterns.map(pattern => pattern.trim()).filter(Boolean);
  if (!patterns.length) return { rules, error: '至少需要一条文件匹配规则' };
  for (const pattern of patterns) {
    if (pattern.includes('/') || pattern.includes('\\') || pattern.includes(',')) return { rules, error: `匹配规则无效：${pattern}` };
  }
  const rule: FileRule = {
    id: draft.id.trim() || type,
    type,
    patterns,
    timestampRegex: draft.timestampRegex.trim(),
    timestampLayout: draft.timestampLayout.trim(),
    localName: isBuiltinLogType(type) ? '' : draft.localName.trim(),
  };
  const index = rules.findIndex(item => item.id === rule.id || item.type === type);
  const next = rules.filter(item => item.id !== rule.id && item.type !== type);
  if (index < 0) next.push(rule);
  else next.splice(Math.min(index, next.length), 0, rule);
  return { rules: next, rule };
}

export function fileRuleFromLog(log: LogSource, id = ''): FileRule | string {
  const type = log.type.trim();
  const patterns = (log.patterns || []).map(pattern => pattern.trim()).filter(Boolean);
  if (!type) return '请先填写类型名称';
  if (/[\\/]/.test(type)) return '类型名称不能包含斜杠';
  if (!patterns.length) return '请先填写至少一条文件匹配规则';
  for (const pattern of patterns) {
    if (pattern.includes('/') || pattern.includes('\\') || pattern.includes(',')) return `匹配规则无效：${pattern}`;
  }
  return {
    id: id.trim() || type,
    type,
    patterns,
    timestampRegex: (log.timestampRegex || '').trim(),
    timestampLayout: (log.timestampLayout || '').trim(),
    localName: isBuiltinLogType(type) ? '' : (log.localName || '').trim(),
  };
}

export function fileRuleMatchesLog(rule: FileRule, log: LogSource) {
  if (rule.type !== log.type.trim()) return false;
  const patterns = (log.patterns || []).map(pattern => pattern.trim()).filter(Boolean);
  if (rule.patterns.join('\n') !== patterns.join('\n')) return false;
  if (rule.timestampRegex !== (log.timestampRegex || '').trim()) return false;
  if (rule.timestampLayout !== (log.timestampLayout || '').trim()) return false;
  if (isBuiltinLogType(rule.type)) return true;
  return rule.localName === (log.localName || '').trim();
}

export function logFromFileRule(rule: FileRule, directory: string): LogSource {
  const log: LogSource = {
    type: rule.type,
    directory,
    patterns: [...rule.patterns],
    timestampRegex: rule.timestampRegex,
    timestampLayout: rule.timestampLayout,
  };
  if (!isBuiltinLogType(rule.type)) log.localName = rule.localName || '{alias}-{type}-{name}';
  return log;
}

export function applyFileRule(rule: FileRule): Partial<LogSource> {
  const patch: Partial<LogSource> = {
    patterns: [...rule.patterns],
    timestampRegex: rule.timestampRegex,
    timestampLayout: rule.timestampLayout,
  };
  if (!isBuiltinLogType(rule.type)) patch.localName = rule.localName || '{alias}-{type}-{name}';
  return patch;
}

export function missingBuiltinRules(rules: FileRule[]) {
  const present = new Set(rules.map(rule => rule.type));
  return defaultFileRules().filter(rule => !present.has(rule.type));
}
