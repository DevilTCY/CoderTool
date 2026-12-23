import type { LogSource } from '../bridge.ts';

const defaultLogTypes = ['ipplus', 'ipplus_dhcp', 'ipplus_dhcp_worker'] as const;
const defaultLogPatterns = ['*.log', '*.log.[0-9]', '*.log.*.gz'];

export function defaultNodeLogs(directory: string): LogSource[] {
  return defaultLogTypes.map(type => ({
    type,
    directory,
    patterns: [...defaultLogPatterns],
    timestampRegex: '',
    timestampLayout: '',
  }));
}
