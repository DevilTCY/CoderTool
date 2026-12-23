import type { Device } from '../bridge';
import type { DraftCategory, DraftPayload, DhcpDraft, SyncDraft } from '../features/configs/model';
import { DhcpDraftEditor } from '../pages/DhcpWorkbench';
import { DevicePicker } from './DevicePicker';

export function LocalDraftFields({ category, payload, devices, locked = false, onChange, repair }: { category: DraftCategory; payload: DraftPayload; devices: Device[]; locked?: boolean; onChange: (value: DraftPayload) => void; repair?: () => void; confirm?: (message: string) => Promise<boolean> }) {
  if (category === 'sync') {
    const value = payload as SyncDraft;
    return <><DevicePicker devices={devices} selected={value.deviceIds} onChange={deviceIds => onChange({ ...value, deviceIds })} locked={locked} repair={repair} /><div className="form-grid">
      <label className="field"><span>本地目录</span><input aria-label="本地目录" disabled={locked} value={value.directory} onChange={event => onChange({ ...value, directory: event.target.value })} /></label>
      <label className="field"><span>远端目录</span><input aria-label="远端目录" disabled={locked} value={value.remoteDirectory} onChange={event => onChange({ ...value, remoteDirectory: event.target.value })} /></label>
      <label className="field"><span>冲突策略</span><select aria-label="冲突策略" disabled={locked} value={value.conflict} onChange={event => onChange({ ...value, conflict: event.target.value as SyncDraft['conflict'] })}><option value="skip">跳过</option><option value="overwrite">覆盖（仅计划）</option><option value="rename">重命名（仅计划）</option></select></label>
      <label className="check-row"><input type="checkbox" disabled={locked} checked={value.recursive} onChange={event => onChange({ ...value, recursive: event.target.checked })} />包含子目录</label>
    </div></>;
  }
  const value = payload as DhcpDraft;
  return <div className="dhcp-v10"><fieldset className="dh-fieldset" disabled={locked}><DhcpDraftEditor draft={value} update={fn => onChange(fn(value))} devices={devices} /></fieldset></div>;
}
