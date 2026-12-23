import type { Task } from '../bridge.ts';
export function taskTarget(task:Task){return (task as Task&{target?:string}).target||'—';}
export function filterTasks(tasks: Task[], query: string, kind: string, status: string, order: 'newest' | 'oldest') {
  const needle = query.trim().toLocaleLowerCase();
  return tasks.filter(task => (!kind || task.kind === kind) && (!status || task.status === status) && `${task.id} ${task.kind} ${task.message} ${taskTarget(task)}`.toLocaleLowerCase().includes(needle)).sort((a, b) => {
    const difference = (Date.parse(a.started) || 0) - (Date.parse(b.started) || 0);
    return (order === 'newest' ? -difference : difference) || a.id.localeCompare(b.id);
  });
}
