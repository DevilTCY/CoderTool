import { useEffect, useState } from 'react';
import { call, type Device } from '../bridge';
import { fingerprintsDiffer, forgetConfirm, forgetFoot, forgetMode, forgetRelation, forgetSubtitle, type DeviceTrust, type ForgetResult } from '../features/forget-host';

type Ask = (options: { title: string; message: string; detail?: string; actions: { value: string; label: string; kind?: 'primary' | 'danger' }[] }) => Promise<string>;

export function ForgetFingerprint({
  device,
  taskRunning,
  locked,
  ask,
  run,
  notice,
  refresh,
  onClose,
  onSubtitle
}: {
  device: Device;
  taskRunning: boolean;
  locked: boolean;
  ask: Ask;
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  notice: (message: string) => void;
  refresh: () => Promise<void>;
  onClose: () => void;
  onSubtitle: (subtitle: string) => void;
}) {
  const [trust, setTrust] = useState<DeviceTrust>();
  const [loadError, setLoadError] = useState('');
  const [outcome, setOutcome] = useState<ForgetResult>();
  const recorded = (trust?.recorded ?? device.fingerprint ?? '').trim();
  const knownLine = trust?.known?.line?.trim() || '';
  const knownFingerprint = trust?.known?.fingerprint?.trim() || '';
  const hashed = (trust?.known?.hashedEntries || 0) > 0;
  const mode = trust && !outcome ? forgetMode(recorded, knownLine) : 'none';
  const subtitle = forgetSubtitle({
    done: !!outcome,
    taskRunning,
    loading: !trust && !loadError && !outcome,
    failed: !!loadError && !outcome,
    recorded,
    known: knownFingerprint,
    hashed
  });
  const relation = forgetRelation({ done: !!outcome, taskRunning, recorded: outcome ? '' : recorded, known: outcome ? '' : knownFingerprint });
  useEffect(() => { onSubtitle(subtitle); }, [onSubtitle, subtitle]);
  useEffect(() => {
    if (outcome) return;
    let cancel = false;
    setTrust(undefined);
    setLoadError('');
    void call<DeviceTrust>('devices.lookupTrust', { id: device.id }).then(
      value => { if (!cancel) setTrust(value); },
      error => { if (!cancel) setLoadError(error instanceof Error ? error.message : String(error)); }
    );
    return () => { cancel = true };
  }, [device.id, outcome]);
  const clear = () => void run(async () => {
    if (locked || !trust || outcome) return;
    const choice = forgetMode(recorded, knownLine);
    if (choice === 'none') return;
    const prompt = forgetConfirm({ id: device.id, host: device.host, port: device.port, recorded, knownLine, knownFingerprint });
    const answer = await ask({
      title: prompt.title,
      message: prompt.message,
      detail: prompt.detail,
      actions: [{ value: 'cancel', label: '取消' }, { value: 'confirm', label: prompt.confirm, kind: prompt.danger ? 'danger' : undefined }]
    });
    if (answer !== 'confirm') return;
    const result = await call<ForgetResult>('devices.forget', { id: device.id, mode: choice });
    setOutcome(result);
    notice(choice === 'trust' ? `已清除 ${device.id} 的指纹` : `已清除 ${device.id} 的记录`);
    await refresh();
  });
  const path = outcome?.path || trust?.known?.path || '';
  const mismatch = fingerprintsDiffer(recorded, knownFingerprint);
  return <div className="forget-slip">
    <button type="button" className="forget-back" autoFocus={!outcome} onClick={onClose}>← 设备 / {device.id}</button>
    <section className="surface">
      <header className="surface-hd">
        <div><h3>{device.id}</h3><p className="hint">{device.host}:{device.port} · {device.user || 'root'}</p></div>
        <span className={`tag ${relation.tone}`}>{relation.text}</span>
      </header>
      <div className="surface-body">
        {outcome ? <div className="forget-kv">
          <div><span>设备</span><b>{device.id}</b></div>
          <div><span>地址</span><b className="mono">{device.host}:{device.port}</b></div>
          <div><span>known_hosts</span><b>{outcome.removedLine ? (outcome.hashedEntries ? '已移除明文主机行。哈希记录仍在，没有删除。' : '已移除') : (outcome.hashedEntries ? '没有删除。仍有无法对应的哈希记录。' : '本来就没有这台主机')}</b></div>
          <div><span>设备清单</span><b>{outcome.clearedRecord ? '已清空指纹' : '本来就没有记录'}</b></div>
        </div> : <div className="forget-split">
          <div className="stack">
            {loadError && <div className="notice warn">{loadError}</div>}
            {!trust && !loadError && <p className="hint">正在读取 known_hosts。</p>}
            {trust && <>
              {mismatch && <div className="notice warn">设备清单记录的指纹与 known_hosts 中的密钥不一致。清除后请向服务器管理员核对新指纹，再确认信任。</div>}
              {knownLine ? <>
                <p className="forget-kicker">known_hosts{path ? <> · <span className="mono">{path}</span></> : null}</p>
                <pre className="evlog">{knownLine}</pre>
                {hashed && <p className="hint">known_hosts 里还有无法对应到这台主机的哈希记录，这次不会删除。</p>}
              </> : hashed
                ? <div className="notice warn">known_hosts 里有无法对应到这台主机的哈希记录。无法确认是不是这台主机，这次不会删除。</div>
                : <div className="notice warn">known_hosts 中没有 {device.host}:{device.port}。SSH 信任已经不在，清空设备清单不会改变登录结果。</div>}
              {recorded && knownFingerprint && recorded === knownFingerprint
                ? <div className="forget-kv"><div><span>指纹</span><b className="mono">{recorded}</b></div></div>
                : <div className="forget-kv"><div><span>设备清单</span><b className="mono">{recorded || '尚未记录'}</b></div><div><span>known_hosts</span><b className="mono">{knownFingerprint || '无此行'}</b></div></div>}
            </>}
          </div>
          <aside className="forget-side">
            <h3>不会改动</h3>
            <div className="forget-keep">
              <div><b>本机私钥</b><small>id_ed25519</small></div>
              <div><b>远端公钥</b><small>authorized_keys</small></div>
              <div><b>其他主机</b><small>known_hosts 里其余行</small></div>
            </div>
          </aside>
        </div>}
      </div>
      <div className="forget-foot">
        <p>{outcome ? '' : forgetFoot(mode, taskRunning)}</p>
        {outcome
          ? <button type="button" className="btn" autoFocus onClick={onClose}>返回设备</button>
          : <button type="button" className={`btn ${mode === 'trust' ? 'danger' : ''}`} disabled={locked || !trust || !!loadError || mode === 'none'} onClick={clear}>{mode === 'record' ? '仅清除记录' : '清除指纹'}</button>}
      </div>
    </section>
  </div>;
}
