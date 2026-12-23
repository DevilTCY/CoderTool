import type { BuildProgress } from './build-progress';

export function BuildTaskProgress({ progress }: { progress: BuildProgress }) {
  const failed = progress.terminal === 'failed' || progress.terminal === 'cancelled';
  const done = progress.terminal === 'succeeded';
  return <div className={`build-task-progress${failed ? ' is-failed' : ''}${done ? ' is-done' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} aria-label={progress.label}>
    <div className="build-task-progress-meta"><span>{progress.label}</span><span>{progress.percent}%</span></div>
    <div className="build-task-progress-track"><div className="build-task-progress-fill" style={{ width: `${progress.percent}%` }} /></div>
  </div>;
}
