import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { reloadForNewAppVersion } from './utils/lazyWithRetry';

window.addEventListener('vite:preloadError', (event) => {
  if (reloadForNewAppVersion()) {
    event.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(<App />);
