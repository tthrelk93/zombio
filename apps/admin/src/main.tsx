import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { AdminApiClient } from './api';
import { App } from './App';
import './styles.css';

const api = new AdminApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? '',
  developmentGate: {
    viteDevelopmentMode: import.meta.env.DEV,
    toolsFlag: import.meta.env.VITE_ZOMBIO_DEVELOPMENT_TOOLS,
  },
});

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Missing admin root element');
}

createRoot(rootElement).render(
  <StrictMode>
    <App api={api} />
  </StrictMode>,
);
