import { useEffect, useState } from 'react';
import type { Device } from '../bridge';
import { groupIdForDevice, readDeviceCatalog, ungroupedId } from '../device-groups';

export function DeviceCascade({ devices, value, onChange, locked = false, deviceLabel = '设备', compact = false }: {
  devices: Device[];
  value: string;
  onChange: (id: string) => void;
  locked?: boolean;
  deviceLabel?: string;
  compact?: boolean;
}) {
  const catalog = readDeviceCatalog(devices);
  const [group, setGroup] = useState(() => groupIdForDevice(devices, value));
  useEffect(() => {
    if (value) setGroup(groupIdForDevice(devices, value));
  }, [value, devices]);
  const activeGroup = catalog.some(item => item.id === group) ? group : ungroupedId;
  const members = catalog.find(item => item.id === activeGroup)?.devices || [];
  const missing = Boolean(value) && !devices.some(device => device.id === value);
  const groupSelect = <select aria-label={`${deviceLabel}分组`} disabled={locked} value={activeGroup} onChange={event => {
    const next = event.target.value;
    setGroup(next);
    const nextMembers = catalog.find(item => item.id === next)?.devices || [];
    if (!nextMembers.some(device => device.id === value)) onChange('');
  }}>{catalog.map(item => <option key={item.id} value={item.id}>{item.name} · {item.devices.length}</option>)}</select>;
  const deviceSelect = <select aria-label={deviceLabel} disabled={locked || (!members.length && !missing)} value={members.some(device => device.id === value) || missing ? value : ''} onChange={event => onChange(event.target.value)}>
    <option value="">{members.length || missing ? `选择${deviceLabel}` : '此分组没有设备'}</option>
    {missing && <option value={value}>引用失效：{value}</option>}
    {members.map(device => <option key={device.id} value={device.id}>{device.id}{device.host ? ` · ${device.host}` : ''}</option>)}
  </select>;
  if (compact) return <div className="device-cascade device-cascade-compact">{groupSelect}{deviceSelect}</div>;
  return <div className="device-cascade">
    <label className="field"><span>分组</span>{groupSelect}</label>
    <label className="field"><span>设备</span>{deviceSelect}</label>
  </div>;
}

export function DeviceCascadeMulti({ devices, selected, onChange, locked = false }: {
  devices: Device[];
  selected: string[];
  onChange: (ids: string[]) => void;
  locked?: boolean;
}) {
  const catalog = readDeviceCatalog(devices);
  const [group, setGroup] = useState(() => catalog.find(item => item.devices.some(device => selected.includes(device.id)))?.id || catalog[0]?.id || ungroupedId);
  const activeGroup = catalog.some(item => item.id === group) ? group : ungroupedId;
  const members = catalog.find(item => item.id === activeGroup)?.devices || [];
  const toggle = (id: string, checked: boolean) => onChange(checked ? (selected.includes(id) ? selected : [...selected, id]) : selected.filter(item => item !== id));
  return <div className="device-cascade-multi">
    <label className="field"><span>分组</span>
      <select aria-label="设备分组" disabled={locked} value={activeGroup} onChange={event => setGroup(event.target.value)}>{catalog.map(item => <option key={item.id} value={item.id}>{item.name} · {item.devices.length}</option>)}</select>
    </label>
    <div className="card-list device-cascade-devices">{members.map(device => <label key={device.id} className={`choice ${selected.includes(device.id) ? 'selected' : ''}`}><input type="checkbox" disabled={locked} checked={selected.includes(device.id)} onChange={event => toggle(device.id, event.target.checked)} /><div className="details"><strong>{device.id}</strong><small>{device.host}</small></div></label>)}{!members.length && <div className="hint">此分组没有设备</div>}</div>
    <p className="hint">已选 {selected.length} 台：{selected.join('、') || '未选择'}</p>
  </div>;
}
