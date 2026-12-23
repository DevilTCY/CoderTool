import type { Device } from './bridge';

export const ungroupedId = 'ungrouped';

export type DeviceGroupBucket = { id: string; name: string; devices: Device[] };

type StoredGroup = { id?: unknown; name?: unknown };
type StoredPlacement = { group?: unknown; order?: unknown };

export function readDeviceCatalog(devices: Device[]): DeviceGroupBucket[] {
  let stored: { id: string; name: string }[] = [];
  let placements: Record<string, StoredPlacement> = {};
  try {
    const raw = JSON.parse(localStorage.getItem('logsTool.deviceLayout') || 'null') as { groups?: StoredGroup[]; devices?: Record<string, StoredPlacement> } | null;
    if (raw && Array.isArray(raw.groups)) {
      stored = raw.groups.filter((group): group is { id: string; name: string } => typeof group?.id === 'string' && typeof group?.name === 'string');
    }
    if (raw?.devices && typeof raw.devices === 'object') placements = raw.devices;
  } catch { /* 分组只是本机显示偏好，读不到时全部归入未分组。 */ }
  if (!stored.some(group => group.id === ungroupedId)) stored = [...stored, { id: ungroupedId, name: '未分组' }];
  const known = new Set(stored.map(group => group.id));
  const ranked = devices.map((device, index) => {
    const place = placements[device.id];
    const group = typeof place?.group === 'string' && known.has(place.group) ? place.group : ungroupedId;
    return { device, group, order: typeof place?.order === 'number' ? place.order : index };
  });
  return stored.map(group => ({
    id: group.id,
    name: group.name,
    devices: ranked.filter(item => item.group === group.id).sort((a, b) => a.order - b.order).map(item => item.device)
  }));
}

export function groupIdForDevice(devices: Device[], deviceId: string) {
  if (!deviceId) return ungroupedId;
  return readDeviceCatalog(devices).find(group => group.devices.some(device => device.id === deviceId))?.id || ungroupedId;
}
