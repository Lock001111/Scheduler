import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

registerSW({
  immediate: true,
  onRegisterError() {
    // Ignore SW registration errors so the app remains usable
  },
});
