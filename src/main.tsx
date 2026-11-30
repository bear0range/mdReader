import { createRoot } from 'react-dom/client';
import App from './App';

async function start() {
  try {
    const response = await fetch('/api/preferences');
    if (response.ok) {
      const prefs: Record<string, string> = await response.json();
      for (const [key, value] of Object.entries(prefs))
        if (key.startsWith('moye.v1.')) localStorage.setItem(key, value);
    }
  } catch {
    /* The workspace view also provides retry when the local service is unavailable. */
  }
  createRoot(document.getElementById('root')!).render(<App />);
}
void start();
