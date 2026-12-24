/** A legacy node entry. Only a name means the node uses the shared setting of that file. */
export type PublishFile = { name: string; stage?: string; path?: string; backupPath?: string; restart?: boolean };
export type SharedFile = { name: string; stage: string; path: string; backupPath?: string; restart?: boolean };
/** Nodes saved by older profiles. Publish nodes are now picked for each run. */
export type PublishNode = { device: string; files: PublishFile[] };
type Profile = Record<string, unknown>;

export const defaultStage = '替换文件';
export const absolutePath = (value?: string) => /^\/[^\r\n]*$/.test(String(value || '').trim());
export const nameOnly = (file: PublishFile) => !file.stage && !file.path && !file.backupPath && file.restart === undefined;

const ownerOf = (draft: Profile): Profile => draft.server && typeof draft.server === 'object' ? draft.server as Profile : draft;

export const legacyNodesOf = (value: Profile): PublishNode[] => (ownerOf(value).nodes || []) as PublishNode[];

export function mutableShared(draft: Profile): SharedFile[] {
  const owner = ownerOf(draft);
  if (!Array.isArray(owner.files)) owner.files = [];
  return owner.files as SharedFile[];
}

export const sharedOf = (value: Profile): SharedFile[] => (ownerOf(value).files || []) as SharedFile[];

const settingKey = (file: PublishFile) => JSON.stringify([String(file.stage || '').trim(), String(file.path || '').trim(), String(file.backupPath || '').trim(), file.restart !== false]);

/** Picks the most used node-specific setting of a file, so older profiles keep their paths. */
export function suggestShared(nodes: PublishNode[], name: string): SharedFile {
  const counts = new Map<string, { count: number; file: PublishFile }>();
  for (const file of nodes.flatMap(node => node.files || [])) {
    if (file.name !== name || nameOnly(file)) continue;
    const key = settingKey(file);
    const entry = counts.get(key) || { count: 0, file };
    entry.count += 1;
    counts.set(key, entry);
  }
  const best = [...counts.values()].sort((a, b) => b.count - a.count)[0]?.file;
  if (!best) return { name, stage: defaultStage, path: '', restart: true };
  const backupPath = String(best.backupPath || '').trim();
  return { name, stage: String(best.stage || '').trim(), path: String(best.path || '').trim(), ...(backupPath ? { backupPath } : {}), restart: best.restart !== false };
}

/** Adds a publish setting for the file, seeded from an older node path when there is one. */
export function addShared(draft: Profile, name: string) {
  const shared = mutableShared(draft);
  if (shared.some(item => item.name === name)) return false;
  shared.push(suggestShared(legacyNodesOf(draft), name));
  return true;
}

/** Number of node entries that keep their own settings instead of the shared ones. */
export const ownSettingCount = (nodes: PublishNode[]) => nodes.reduce((sum, node) => sum + (node.files || []).filter(file => !nameOnly(file)).length, 0);

/** Moves the paths of older node entries into the shared list, then drops the node list. */
export function dropLegacyNodes(draft: Profile) {
  const nodes = legacyNodesOf(draft);
  const names = [...new Set(nodes.flatMap(node => (node.files || []).map(file => file.name)))];
  names.forEach(name => addShared(draft, name));
  delete ownerOf(draft).nodes;
  return names.length;
}

/** Field errors of one setting, keyed by stage, path and backupPath. */
export function settingErrors(file: { stage?: string; path?: string; backupPath?: string }) {
  const fields: Partial<Record<'stage' | 'path' | 'backupPath', string>> = {};
  if (!String(file.stage || '').trim() || /[\r\n]/.test(String(file.stage))) fields.stage = '请填写发布阶段';
  if (!absolutePath(file.path)) fields.path = '发布目标路径必须是以 / 开头的绝对路径';
  if (String(file.backupPath || '').trim() && !absolutePath(file.backupPath)) fields.backupPath = '备份目录必须是绝对路径，或留空';
  return fields;
}

export function publishDraftError(name: string, draft: Profile) {
  const nodes = legacyNodesOf(draft);
  const shared = sharedOf(draft);
  if (!shared.length && !nodes.length) return `${name}：请至少配置一个发布文件`;
  for (const file of shared) {
    const problem = Object.values(settingErrors(file))[0];
    if (problem) return `${name}：发布文件 ${file.name} 的${problem}`;
  }
  for (const node of nodes) {
    if (!(node.files || []).length) return `${name}：旧发布节点 ${node.device} 没有文件，请移除旧节点列表`;
    for (const file of node.files) {
      if (nameOnly(file) ? !shared.some(item => item.name === file.name) : Object.values(settingErrors(file)).length) return `${name}：旧发布节点 ${node.device} / ${file.name} 无效，请移除旧节点列表`;
    }
  }
  return '';
}
