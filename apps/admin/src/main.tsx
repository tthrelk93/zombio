import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { AdminShell } from './AdminShell';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Missing admin root element');
}

createRoot(rootElement).render(
  <StrictMode>
    <AdminShell />
  </StrictMode>,
);
