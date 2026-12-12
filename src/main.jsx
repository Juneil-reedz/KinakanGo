import { StrictMode, Component } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { registerServiceWorker } from './utils/push'

// After a new deploy, a page loaded earlier still asks for the old code files,
// which are gone. Reload once to get the new version instead of crashing.
const isStaleChunk = (err) => /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(String(err?.message || err));
function reloadForNewVersion() {
  const last = Number(sessionStorage.getItem('kkg_chunk_reload') || 0);
  if (Date.now() - last < 15000) return false;
  sessionStorage.setItem('kkg_chunk_reload', String(Date.now()));
  window.location.reload();
  return true;
}
window.addEventListener('vite:preloadError', (e) => { if (reloadForNewVersion()) e.preventDefault(); });

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { if (isStaleChunk(error)) reloadForNewVersion(); }
  render() {
    if (this.state.error) {
      if (isStaleChunk(this.state.error)) return null;
      return (
        <div style={{ padding: '2rem', fontFamily: 'monospace', background: '#fff', color: '#c00' }}>
          <h2>App crashed</h2>
          <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {String(this.state.error)}
            {'\n\n'}
            {this.state.error?.stack}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// Service worker for phone notifications (see public/sw.js)
registerServiceWorker()
