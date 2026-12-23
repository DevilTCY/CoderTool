import { createContext, useContext, useRef, useState } from 'react';
import type { View } from '../../bridge';
import { categories, configCategory, configName, emptyRegistry, normalizePayload, readRegistry, resolveSelection, writeRegistry, type Category, type DraftCategory, type DraftPayload, type Entry, type RegistryState, type ExecutionPreferences } from './model';

export function useRegistry(view?: View) {
  const [initial] = useState(() => readRegistry(localStorage));
  const [state, setState] = useState(initial.state);
  const [error, setError] = useState(initial.error);
  const current = useRef(state);
  current.current = state;
  const [selections, setSelections] = useState<Partial<Record<Category, string>>>({});
  const commit = (update: (old: RegistryState) => RegistryState) => {
    if (error) throw Error('请先在系统设置中备份并重置损坏的本地配置数据');
    // Write first: a quota/security failure must leave the editor dirty and the old state intact.
    const next = writeRegistry(localStorage, update(current.current));
    current.current = next;
    setState(next);
  };
  const diskId = (name: string) => state.diskIds[name] || `disk:${name}`;
  const entries: Entry[] = [
    ...(view?.files || []).map(file => ({ id: diskId(file.name), category: configCategory(file.name), name: configName(file.name), filename: file.name, origin: 'disk' as const })),
    ...state.drafts.map(draft => ({ id: draft.id, category: draft.category, name: draft.name, origin: 'local' as const, updatedAt: draft.updatedAt }))
  ];
  const defaults = { ...state.defaults, log: view?.defaultName ? diskId(view.defaultName) : '' };
  const select = (category: Category, id: string) => setSelections(old => ({ ...old, [category]: id }));
  const selectedId = (category: Category) => resolveSelection(category, selections, defaults);
  const find = (id: string) => entries.find(entry => entry.id === id || entry.filename === id);
  const assertUnique = (category: Category, name: string, except?: string) => {
    if (!name.trim()) throw Error('请输入配置名称');
    if (entries.some(entry => entry.id !== except && entry.category === category && entry.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase())) throw Error('该分类中已有同名配置');
  };
  return { state, error, entries, defaults, selectedId, select, find,
    local: (id: string) => state.drafts.find(draft => draft.id === id),
    saveLocal: (category: DraftCategory, name: string, description: string, payload: DraftPayload, id = `local:${crypto.randomUUID()}`) => {
      assertUnique(category, name, id);
      const draft = { id, category, name: name.trim(), description, payload: normalizePayload(category, payload), updatedAt: new Date().toISOString() };
      commit(old => ({ ...old, drafts: [...old.drafts.filter(item => item.id !== id), draft] }));
      return id;
    },
    saveExecution:(id:string,value:ExecutionPreferences)=>commit(old=>({...old,execution:{...old.execution,[id]:value},...(value.category==='log'?{logRanges:{...old.logRanges,[id]:value.range}}:{})})),
    setLogRange:(id:string,range:string)=>commit(old=>{const pref=old.execution?.[id];return {...old,logRanges:{...old.logRanges,[id]:range},...(pref?.category==='log'?{execution:{...old.execution,[id]:{...pref,range,from:pref.range===range?pref.from:'',to:pref.range===range?pref.to:''}}}:{})};}),
    describe: (id: string, description: string) => commit(old => ({ ...old, descriptions: { ...old.descriptions, [id]: description } })),
    defaultLocal: (category: Category, id: string) => {
      if (category === 'log') throw Error('日志默认项需通过后端设置');
      if (id && !entries.some(entry => entry.id === id && entry.category === category)) throw Error('配置引用失效');
      commit(old => ({ ...old, defaults: { ...old.defaults, [category]: id } }));
    },
    renamedDisk: (oldName: string, newName: string) => {
      const old = current.current, id = old.diskIds[oldName] || `disk:${oldName}`;
      const diskIds = { ...old.diskIds }; delete diskIds[oldName]; diskIds[newName] = id;
      const next = { ...old, diskIds };
      try { commit(() => next); }
      catch (error) { current.current = next; setState(next); throw Error(`磁盘文件已重命名，但本地引用信息保存失败，请重试保存：${String(error)}`); }
    },
    removed: (entry: Entry) => {
      const next = { ...current.current,execution:Object.fromEntries(Object.entries(current.current.execution||{}).filter(([id])=>id!==entry.id)),logRanges:Object.fromEntries(Object.entries(current.current.logRanges||{}).filter(([id])=>id!==entry.id)), drafts: current.current.drafts.filter(draft => draft.id !== entry.id), defaults: Object.fromEntries(Object.entries(current.current.defaults).filter(([, id]) => id !== entry.id)), descriptions: Object.fromEntries(Object.entries(current.current.descriptions).filter(([id]) => id !== entry.id)) };
      const clearSelection = () => setSelections(old => ({ ...old, ...(selectedId(entry.category) === entry.id ? { [entry.category]: '' } : {}) }));
      try { commit(() => next); clearSelection(); }
      catch (error) {
        if (entry.origin === 'disk') { current.current = next; setState(next); clearSelection(); throw Error(`磁盘文件已删除，但本地偏好清理未写入存储，请在系统设置中备份或重置：${String(error)}`); }
        throw error;
      }
    },
    reset: () => { const next = writeRegistry(localStorage, emptyRegistry()); current.current = next; setState(next); setError(''); setSelections({}); },
    exportBackup: () => JSON.stringify({ ...state, exportedAt: new Date().toISOString(), categories: categories.map(category => category.id) }, null, 2)
  };
}
export type Registry = ReturnType<typeof useRegistry>;
export const RegistryContext = createContext<Registry | null>(null);
export function useConfigRegistry() { const registry = useContext(RegistryContext); if (!registry) throw Error('配置状态未初始化'); return registry; }
