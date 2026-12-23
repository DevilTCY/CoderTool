export type KnownHost = {
  address?: string;
  path?: string;
  line?: string;
  fingerprint?: string;
  hashedEntries?: number;
};

export type DeviceTrust = {
  id: string;
  host: string;
  port: number;
  user: string;
  recorded?: string;
  known?: KnownHost;
};

export type ForgetResult = {
  id: string;
  mode: 'trust' | 'record';
  removedLine: boolean;
  clearedRecord: boolean;
  hashedEntries: number;
  path: string;
};

export type ForgetMode = 'trust' | 'record' | 'none';

export function forgetMode(recorded: string, knownLine: string): ForgetMode {
  if (knownLine.trim()) return 'trust';
  if (recorded.trim()) return 'record';
  return 'none';
}

export function fingerprintsDiffer(recorded: string, known: string) {
  const left = recorded.trim();
  const right = known.trim();
  return !!left && !!right && left !== right;
}

export function forgetSubtitle(input: { done: boolean; taskRunning: boolean; loading: boolean; failed: boolean; recorded: string; known: string; hashed: boolean }) {
  if (input.done) return '下次连接必须重新检测，并核对服务器给出的指纹。';
  if (input.failed) return '没能读到 known_hosts。';
  if (input.loading) return '正在读取 known_hosts。';
  if (input.taskRunning) return '采集或发布正在运行，设备清单已锁定。等任务结束后再清除。';
  if (fingerprintsDiffer(input.recorded, input.known)) return '两边的指纹不一致。清除会同时去掉记录和信任，下次检测会给出服务器当前的指纹。';
  if (input.known.trim()) return '同时删除 known_hosts 里的主机行，并清空设备清单中的已记录指纹。下次连接必须重新核对。';
  if (input.hashed && !input.recorded.trim()) return 'known_hosts 里只有无法对应到这台主机的哈希记录。这次不能删除它们。';
  return 'known_hosts 里已经没有这台主机。若只想去掉设备清单上的指纹，使用「仅清除记录」。';
}

export function forgetRelation(input: { done: boolean; taskRunning: boolean; recorded: string; known: string }) {
  if (input.done) return { tone: 'ok', text: '已清除' };
  if (input.taskRunning) return { tone: 'warn', text: '任务运行中' };
  const recorded = input.recorded.trim();
  const known = input.known.trim();
  if (recorded && known && recorded === known) return { tone: 'ok', text: '记录与信任一致' };
  if (recorded && known) return { tone: 'danger', text: '指纹不一致' };
  if (known) return { tone: 'warn', text: '仅有信任' };
  if (recorded) return { tone: 'warn', text: '仅有记录' };
  return { tone: '', text: '无指纹' };
}

export function forgetFoot(mode: ForgetMode, taskRunning: boolean) {
  if (mode === 'record') return '这次不会撤销 SSH 信任。';
  if (taskRunning) return '任务运行中，不能清除。';
  if (mode === 'trust') return '完成后，这台设备变为「待核对指纹」。';
  return '';
}

export function forgetConfirm(input: { id: string; host: string; port: number; recorded: string; knownLine: string; knownFingerprint: string }) {
  const revoke = !!input.knownLine.trim();
  const mismatch = fingerprintsDiffer(input.recorded, input.knownFingerprint);
  if (revoke) {
    return {
      title: `清除 ${input.id} 的指纹`,
      message: `将删除 known_hosts 中的这一行，并清空设备清单里的已记录指纹。下次检测连接需要重新核对。本机私钥不会改动。${mismatch ? '\n\n当前记录与 known_hosts 中的密钥不一致。清除后请核对新指纹，不要习惯性确认。' : ''}`,
      detail: input.knownLine,
      confirm: '清除指纹',
      danger: true
    };
  }
  return {
    title: '仅清除记录',
    message: `known_hosts 里没有 ${input.host}:${input.port}。这次只会清空设备清单中的记录，SSH 信任不会改变。\n\n${input.recorded}`,
    detail: '',
    confirm: '仅清除记录',
    danger: false
  };
}
