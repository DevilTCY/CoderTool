import type { Device } from '../bridge';

/** A node entry. Only a name means the node uses the shared setting of that file. */
export type PublishFile = { name: string; stage?: string; path?: string; backupPath?: string; restart?: boolean };
export type SharedFile = { name: string; stage: string; path: string; backupPath?: string; restart?: boolean };
export type PublishNode = { device: string; files: PublishFile[] };
export type PublishForm = { node: number | null; device: string; rows: Record<string, boolean> };
type Profile = Record<string, unknown>;

export const defaultStage = '替换文件';
export const absolutePath = (value?: string) => /^\/[^\r\n]*$/.test(String(value || '').trim());
export const nameOnly = (file: PublishFile) => !file.stage && !file.path && !file.backupPath && file.restart === undefined;

const ownerOf = (draft: Profile): Profile => draft.server && typeof draft.server === 'object' ? draft.server as Profile : draft;

export function mutableNodes(draft: Profile): PublishNode[] {
  const owner = ownerOf(draft);
  if (!Array.isArray(owner.nodes)) owner.nodes = [];
  return owner.nodes as PublishNode[];
}

export function mutableShared(draft: Profile): SharedFile[] {
  const owner = ownerOf(draft);
  if (!Array.isArray(owner.files)) owner.files = [];
  return owner.files as SharedFile[];
}

export const sharedOf = (value: Profile): SharedFile[] => (ownerOf(value).files || []) as SharedFile[];

export function resolvePublish(shared: SharedFile[], file: PublishFile): SharedFile | undefined {
  if (!nameOnly(file)) return { name: file.name, stage: file.stage || '', path: file.path || '', backupPath: file.backupPath, restart: file.restart };
  return shared.find(item => item.name === file.name);
}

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

function ensureShared(draft: Profile, name: string) {
  const shared = mutableShared(draft);
  if (shared.some(item => item.name === name)) return false;
  shared.push(suggestShared(mutableNodes(draft), name));
  return true;
}

/** Adds the files to the shared settings and to every node that does not publish them yet. */
export function ensurePublishFiles(draft: Profile, names: string[]) {
  let changed = false;
  for (const name of names) {
    if (ensureShared(draft, name)) changed = true;
    for (const node of mutableNodes(draft)) {
      if ((node.files || []).some(file => file.name === name)) continue;
      node.files = [...(node.files || []), { name }];
      changed = true;
    }
  }
  return changed;
}

/** Undoes ensurePublishFiles for entries that are not in the saved profile. */
export function dropUnsavedFiles(draft: Profile, saved: Profile, names: string[]) {
  const savedNodes = (ownerOf(saved).nodes || []) as PublishNode[];
  const savedShared = sharedOf(saved);
  for (const node of mutableNodes(draft)) {
    const before = savedNodes.find(item => item.device === node.device);
    if (!before) continue;
    node.files = (node.files || []).filter(file => !names.includes(file.name) || !nameOnly(file) || (before.files || []).some(item => item.name === file.name));
  }
  const used = new Set(mutableNodes(draft).flatMap(node => (node.files || []).filter(nameOnly).map(file => file.name)));
  const owner = ownerOf(draft);
  owner.files = mutableShared(draft).filter(file => !names.includes(file.name) || used.has(file.name) || savedShared.some(item => item.name === file.name));
  if (!(owner.files as SharedFile[]).length && !Array.isArray(ownerOf(saved).files)) delete owner.files;
}

/** Number of node entries that keep their own settings instead of the shared ones. */
export const ownSettingCount = (nodes: PublishNode[]) => nodes.reduce((sum, node) => sum + (node.files || []).filter(file => !nameOnly(file)).length, 0);

/** Moves node-specific settings into the shared list. Entries that differ from the shared setting stay on the node. */
export function extractShared(draft: Profile) {
  const nodes = mutableNodes(draft);
  const names = [...new Set(nodes.flatMap(node => (node.files || []).filter(file => !nameOnly(file)).map(file => file.name)))];
  names.forEach(name => ensureShared(draft, name));
  const shared = mutableShared(draft);
  let moved = 0;
  for (const node of nodes) {
    node.files = (node.files || []).map(file => {
      const common = shared.find(item => item.name === file.name);
      if (nameOnly(file) || !common || settingKey(file) !== settingKey(common)) return file;
      moved += 1;
      return { name: file.name };
    });
  }
  return moved;
}

export function seedPublishRows(outputs: string[], declared: string[], selected: string[]): Record<string, boolean> {
  const rows: Record<string, boolean> = {};
  for (const name of outputs) if (!declared.includes(name)) rows[name] = selected.includes(name);
  return rows;
}

export function publishFormErrors(form: PublishForm, nodes: PublishNode[], devices: Device[]) {
  const messages: string[] = [];
  if (form.node === null) {
    if (!form.device) messages.push('请选择发布设备');
    else if (!devices.some(device => device.id === form.device)) messages.push(`找不到设备 ${form.device}`);
    else if (nodes.some(node => node.device === form.device)) messages.push(`发布节点 ${form.device} 已在本配置中`);
  }
  if (!Object.values(form.rows).some(Boolean)) messages.push('请至少选择一个文件');
  return { messages };
}

export function addPublishFiles(draft: Profile, form: PublishForm) {
  const names = Object.entries(form.rows).filter(([, on]) => on).map(([name]) => name);
  names.forEach(name => ensureShared(draft, name));
  const nodes = mutableNodes(draft);
  const files = names.map((name): PublishFile => ({ name }));
  if (form.node === null) nodes.push({ device: form.device, files });
  else nodes[form.node].files = [...(nodes[form.node].files || []), ...files];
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
  const owner = ownerOf(draft);
  const nodes = owner.nodes as PublishNode[] | undefined;
  const shared = sharedOf(draft);
  for (const file of shared) {
    const problem = Object.values(settingErrors(file))[0];
    if (problem) return `${name}：公共发布配置 ${file.name} 的${problem}`;
  }
  if (!nodes?.length) return `${name}：请至少配置一个发布节点`;
  for (const node of nodes) {
    if (!(node.files || []).length) return `${name}：发布节点 ${node.device} 请至少配置一个文件`;
    for (const file of node.files) {
      const resolved = resolvePublish(shared, file);
      if (!resolved) return `${name}：${node.device} / ${file.name} 在公共发布配置中没有设置`;
      if (!nameOnly(file)) {
        const problem = Object.values(settingErrors(file))[0];
        if (problem) return `${name}：${node.device} / ${file.name} 的${problem}`;
      }
    }
  }
  return '';
}
