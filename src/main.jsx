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
  // The browser may still hold the old index.html for a few minutes: load the
  // app from a fresh address, then come back to this page (see public/404.html)
  const base = import.meta.env.BASE_URL;
  sessionStorage.setItem('spa_redirect', window.location.pathname + window.location.search + window.location.hash);
  window.location.replace(`${base}?v=${Date.now()}`);
  return true;
}
window.addEventListener('vite:preloadError', (e) => { if (reloadForNewVersion()) e.preventDefault(); });

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { if (isStaleChunk(error)) reloadForNewVersion(); }
  render() {
    if (this.state.error) {
      if (isStaleChunk(this.state.error)) {
        return (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#f5e6d3', background: '#14100d', minHeight: '100vh' }}>
            <p>KinakanGO was just updated.</p>
            <button onClick={() => { sessionStorage.removeItem('kkg_chunk_reload'); reloadForNewVersion(); }}
              style={{ marginTop: '1rem', padding: '.6rem 1.2rem', borderRadius: '.75rem', background: '#f59e0b', color: '#fff', border: 0 }}>
              Load the new version
            </button>
          </div>
        );
      }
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
