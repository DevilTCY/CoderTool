function blankPattern() {
  return /\{\{([^{}]*)\}\}/g;
}

export function commandBlanks(command: string): { names: string[]; error: string } {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const match of command.matchAll(blankPattern())) {
    const name = match[1].trim();
    if (!name || /[\r\n\0]/.test(name)) return { names: [], error: '编译命令包含无效空位' };
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return { names, error: '' };
}

export function fillCommandBlanks(command: string, values: Record<string, string>): string {
  return command.replace(blankPattern(), (token, raw: string) => {
    const name = String(raw).trim();
    if (!name || !Object.hasOwn(values, name)) return token;
    return values[name];
  });
}

export function commandFillError(command: string, values: Record<string, string>): string {
  const parsed = commandBlanks(command);
  if (parsed.error) return parsed.error;
  for (const name of parsed.names) {
    const value = values[name] ?? '';
    if (!value.trim()) return `请填写空位 ${name}`;
    if (value.includes('{{') || value.includes('}}')) return `空位 ${name} 的内容不能再包含 {{ 或 }}`;
  }
  const filled = commandBlanks(fillCommandBlanks(command, values));
  if (filled.error) return filled.error;
  if (filled.names.length) return `填写后仍有未完成的空位 ${filled.names.join('、')}`;
  return '';
}

export type BuildOutputDraft = { name: string; path: string };
export type BuildCommandDraft = { command: string; workDir: string; outputs: BuildOutputDraft[] };
type StoredBuildFile = { name?: string; path?: string; workDir?: string; command?: string; outputs?: BuildOutputDraft[] };

const outputNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function commandsFromFiles(files: unknown[] | undefined): BuildCommandDraft[] {
  return (files || []).map(raw => {
    const file = raw as StoredBuildFile;
    const outputs = Array.isArray(file.outputs) && file.outputs.length
      ? file.outputs.map(item => ({ name: item?.name || '', path: item?.path || '' }))
      : [{ name: file.name || '', path: file.path || '' }];
    return { command: file.command || '', workDir: file.workDir || '', outputs };
  });
}

export function filesFromCommands(commands: BuildCommandDraft[]): StoredBuildFile[] {
  return commands.map(command => {
    const outputs = command.outputs.map(item => ({ name: item.name.trim(), path: item.path.trim() }));
    const stored = { command: command.command, workDir: command.workDir.trim() };
    if (outputs.length > 1) return { ...stored, outputs };
    const output = outputs[0] || { name: '', path: '' };
    return { ...stored, name: output.name, path: output.path };
  });
}

export function commandTitle(command: BuildCommandDraft, index = 0) {
  return command.workDir.trim() || command.outputs.find(item => item.name.trim())?.name.trim() || `未命名编译命令 ${index + 1}`;
}

export function commandSummary(command: BuildCommandDraft) {
  const names = command.outputs.map(item => item.name.trim()).filter(Boolean).join('、') || '尚未添加产物';
  return `${names} · ${command.command.trim() || '编译命令留空'}`;
}

export function commandDraftError(command: BuildCommandDraft, others: BuildCommandDraft[]) {
  const names = command.outputs.map(item => item.name.trim());
  if (!command.outputs.length) return '请至少添加一份产物';
  if (names.some(name => !name)) return '每份产物都要填写文件名称';
  if (names.some(name => !outputNamePattern.test(name))) return '产物名称只能包含字母、数字、点、下划线和连字符';
  if (command.outputs.some(item => !item.path.trim())) return '每份产物都要填写编译目录';
  if (new Set(names).size !== names.length) return '同一条编译命令里的产物名称不能重复';
  const taken = new Set(others.flatMap(item => item.outputs.map(output => output.name.trim()).filter(Boolean)));
  const clash = names.find(name => taken.has(name));
  if (clash) return `产物名称 ${clash} 已在其他编译命令中使用`;
  return commandBlanks(command.command).error;
}
