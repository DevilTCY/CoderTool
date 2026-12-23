import { useEffect, useState } from 'react';
import { LocalDraftFields } from '../components/LocalDraftFields';
import type { Device } from '../bridge';
import { defaultPayload, type DraftCategory, type DraftPayload } from '../features/configs/model';
import { useRegistry } from '../features/configs/registry';

export function LocalConfigs({ kind, devices, disabled, onDirty, notify, fail, confirm, navigationGuard, bindAction, pageActive }: {
  kind: DraftCategory; devices: Device[]; disabled: boolean; onDirty: (v: boolean) => void;
  notify: (s: string) => void; fail: (s: string) => void; confirm: (s: string) => Promise<boolean>; navigationGuard: { current: (() => Promise<boolean>) | null };
  bindAction?: { current: (() => void) | null }; pageActive?: boolean;
}) {
  const registry = useRegistry();
  const list = registry.entries.filter(e => e.origin === 'local' && e.category === kind);
  const [selection, setSelection] = useState('');
  const active = registry.local(selection) || registry.local(list[0]?.id);
  const [editing, setEditing] = useState<{ id: string; name: string; description: string; payload: DraftPayload }>();
  const draft = editing || (active ? { ...active } : undefined);
  const changed = Boolean(editing);
  useEffect(() => {
    const guard = async () => { if (!editing) return true; if (!await confirm('本地草稿尚未保存。放弃修改后继续吗？')) return false; setEditing(undefined); onDirty(false); return true; };
    navigationGuard.current = guard;
    return () => { if (navigationGuard.current === guard) navigationGuard.current = null; };
  }, [editing, confirm]);
  const edit = (patch: Partial<NonNullable<typeof draft>>) => { if (!draft) return; setEditing({ ...draft, ...patch }); onDirty(true); };
  const save = () => { if (!draft) return; try { const id = registry.saveLocal(kind, draft.name, draft.description, draft.payload, draft.id); setSelection(id); setEditing(undefined); onDirty(false); notify('已保存本地草稿，未修改远端服务器。'); } catch (e) { fail(String(e)); } };
  const select = async (id: string) => { if (changed && !await confirm('当前草稿尚未保存。放弃修改并切换吗？')) return; setEditing(undefined); onDirty(false); setSelection(id); };
  const create = () => { setSelection(''); setEditing({ id: `local:${crypto.randomUUID()}`, name: `新建${kind === 'sync' ? '同步' : 'DHCP'}配置`, description: '', payload: defaultPayload(kind) }); onDirty(true); };
  useEffect(() => {
    if (!pageActive || !bindAction) return;
    bindAction.current = create;
    return () => { bindAction.current = null; };
  });
  return <div className="two-panel config-workspace"><section className="surface config-file-panel"><header className="surface-hd"><h3>同类配置</h3><button className="btn sm" disabled={disabled} onClick={create}>新建</button></header><div className="profile-list">
    {list.map(item => <button className={`profile-item ${item.id === draft?.id ? 'active' : ''}`} key={item.id} onClick={() => void select(item.id)}><div className="profile-label"><strong>{item.name}</strong><small>本地草稿</small></div>{registry.defaults[kind] === item.id && <span className="tag ok">默认</span>}</button>)}
    {!list.length && <div className="config-no-files">暂无配置草稿</div>}</div></section>
    <section className="surface"><header className="surface-hd"><h3>配置详情</h3><span className="tag warn">仅草稿</span></header>
      <div className="surface-body">{draft ? <><label className="field"><span>配置名称</span><input disabled={disabled} value={draft.name} onChange={e => edit({ name: e.target.value })} /></label><label className="field"><span>说明</span><input disabled={disabled} value={draft.description} onChange={e => edit({ description: e.target.value })} /></label><LocalDraftFields category={kind} payload={draft.payload} devices={devices} locked={disabled} onChange={payload => edit({ payload })} confirm={confirm} /></> : <p className="hint">请从左侧选择配置或新建草稿。</p>}</div>
      <footer className="action-foot"><span className="muted">当前只保存本地草稿，不会发包或同步文件</span><div className="inline-flex"><button className="btn sm" disabled={disabled || !active} onClick={() => { if (!active) return; try { registry.defaultLocal(kind, active.id); notify('已设置默认草稿'); } catch (e) { fail(String(e)); } }}>设为默认</button><button className="btn sm danger" disabled={disabled || !draft || !active || editing?.id !== active.id} onClick={() => void (async () => { if (!active || !await confirm('确定删除本地配置草稿？')) return; try { registry.removed({ id: active.id, name: active.name, category: kind, origin: 'local' }); setEditing(undefined); setSelection(''); onDirty(false); notify('草稿已删除'); } catch (e) { fail(String(e)); } })()}>删除</button><button className="btn" disabled={!changed} onClick={() => { setEditing(undefined); onDirty(false); }}>放弃修改</button><button className="btn primary" disabled={disabled || !changed} onClick={save}>保存配置</button></div></footer>
    </section></div>;
}
