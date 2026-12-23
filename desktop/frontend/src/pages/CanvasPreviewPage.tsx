import { useEffect, useRef, useState } from 'react';
import { HeaderTools } from '../components/Prototype';
import { call } from '../bridge';
import { IconEye, IconFolder, IconLayers, IconPlay } from '../icons';

type CanvasRender = { html: string; warnings?: string[] };

/** The desktop shell only displays HTML returned by the local Go renderer. */
export function CanvasPreviewPage() {
  const picker = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [tab, setTab] = useState<'source' | 'preview'>('source');
  const [error, setError] = useState('');
  const [html, setHtml] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [rendering, setRendering] = useState(false);
  const renderRef = useRef<(text: string) => Promise<void>>(async () => {});
  const render = async (text: string) => {
    setRendering(true);
    setError('');
    try {
      const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      const result = await call<CanvasRender>('canvas.render', { source: text, theme });
      setHtml(result.html || '');
      setWarnings(result.warnings || []);
    } catch (e) {
      setHtml('');
      setWarnings([]);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRendering(false);
    }
  };
  renderRef.current = render;
  useEffect(() => {
    const root = document.documentElement;
    let seen = root.dataset.theme === 'dark' ? 'dark' : 'light';
    const obs = new MutationObserver(() => {
      const next = root.dataset.theme === 'dark' ? 'dark' : 'light';
      if (next === seen || !source) return;
      seen = next;
      void renderRef.current(source);
    });
    obs.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, [source]);
  const open = async (file?: File) => {
    if (!file) return;
    if (!/\.canvas\.tsx$/i.test(file.name)) { setError('请选择 .canvas.tsx 文件'); return; }
    if (file.size > 512 * 1024) { setError('文件不能超过 512 KB'); return; }
    try {
      const text = await file.text();
      setSource(text);
      setName(file.name);
      setError('');
      setHtml('');
      setWarnings([]);
      setTab('preview');
      await render(text);
    } catch (e) {
      setError(`读取失败：${String(e)}`);
    }
  };
  const choose = () => picker.current?.click();
  const renderNow = () => { setTab('preview'); void render(source); };
  return <section className="v10 v10-page canvas-v10">
    <HeaderTools page="/canvas"><button type="button" className="btn" onClick={choose}><IconFolder size={16} />选择 .canvas.tsx</button><button type="button" className="btn primary" disabled={!source || rendering} onClick={renderNow}><IconPlay size={16} />渲染初始画面</button><input ref={picker} className="hide" tabIndex={-1} type="file" accept=".tsx,text/plain" onChange={e => { void open(e.target.files?.[0]); e.target.value = ''; }} /></HeaderTools>
    <div className="panel grow-panel">
      <header className="panel-hd"><div><h2>{name || '尚未选择文件'}</h2></div>{source && <span className="tag">只读源码</span>}</header>
      {source && <div className="tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === 'source'} className={tab === 'source' ? 'on' : ''} onClick={() => setTab('source')}>源码</button><button type="button" role="tab" aria-selected={tab === 'preview'} className={tab === 'preview' ? 'on' : ''} onClick={() => { setTab('preview'); if (!html && !rendering) void render(source); }}>渲染结果</button></div>}
      <div className={`panel-bd ${source && tab === 'preview' && html ? 'flush' : ''}`}>
        {error && <div className="note danger" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
        {warnings.length > 0 && tab === 'preview' && <div className="note" style={{ marginBottom: 12 }}>{warnings.join('；')}</div>}
        {!source ? <div className="empty"><div className="box"><IconLayers size={26} /></div><b>选择一个 .canvas.tsx 文件</b><p>读取源码并渲染初始画面，不会执行其中的代码。</p><button type="button" className="btn primary" onClick={choose}><IconFolder size={16} />选择文件</button></div>
          : tab === 'source' ? <pre className="code canvas-code">{source}</pre>
          : rendering ? <div className="empty"><div className="box"><IconEye size={26} /></div><b>正在渲染</b><p>后端正在计算画布的初始画面。</p></div>
          : html ? <iframe className="canvas-frame" title={name || 'canvas'} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={html} />
          : <div className="empty"><div className="box"><IconEye size={26} /></div><b>尚未渲染</b><p>点「渲染初始画面」查看效果。</p></div>}
      </div>
    </div>
  </section>;
}
