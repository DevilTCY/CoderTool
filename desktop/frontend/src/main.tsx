import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import App, { AppDialog } from './App';
import './reference.css';
import './style.css';
import './api-aligned.css';
import './v65.css';
import './atlas-v83.css';
import './atlas-v86.css';
import './atlas-v10.css';
import './atlas-v10-pages.css';
import './dhcp-v12.css';
import './atlas-v12-pages.css';
import './atlas-v12-shell.css';

class StartupErrorBoundary extends React.Component<React.PropsWithChildren, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) return <AppDialog options={{ title: '页面启动失败', message: String(this.state.error), error: true, actions: [{ value: 'reload', label: '重新加载', kind: 'primary' }] }} onFinish={() => window.location.reload()} />;
    return this.props.children;
  }
}
createRoot(document.getElementById('root')!).render(<StartupErrorBoundary><React.StrictMode><HashRouter><App /></HashRouter></React.StrictMode></StartupErrorBoundary>);
