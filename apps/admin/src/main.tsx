import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

function AdminShell() {
  return <main>ZombIO operations console shell</main>;
}

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Missing admin root element');
}

createRoot(rootElement).render(
  <StrictMode>
    <AdminShell />
  </StrictMode>,
);
