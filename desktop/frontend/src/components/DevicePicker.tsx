import type { Device } from '../bridge';
import { missingDevices } from '../features/configs/model';
import { DeviceCascade, DeviceCascadeMulti } from './DeviceCascade';

export function DevicePicker({ devices, selected, onChange, locked = false, repair, single = false }: { devices: Device[]; selected: string[]; onChange: (ids: string[]) => void; locked?: boolean; repair?: () => void; single?: boolean }) {
  const missing = missingDevices(selected, devices);
  return <section className="device-picker" aria-label="目标设备选择">
    {single
      ? <DeviceCascade devices={devices} locked={locked} value={selected[0] || ''} onChange={id => onChange(id ? [id] : [])} />
      : <DeviceCascadeMulti devices={devices} locked={locked} selected={selected} onChange={onChange} />}
    {!devices.length && <p className="quiet">设备库为空，请先在设备管理中添加设备。</p>}
    {missing.length > 0 && <div role="alert" className="alert">设备引用失效：{missing.join('、')}。请重新选择。{missing.map(id => <button disabled={locked} key={id} onClick={() => onChange(selected.filter(value => value !== id))}>移除引用 {id}</button>)}{repair && <button onClick={repair}>打开设备管理</button>}</div>}
  </section>;
}
