import type { ReactNode } from 'react';
import { Link, Route, Routes } from 'react-router-dom';

import { DeletionPage } from './deletion-page';
import {
  PrivacyPage,
  ProcessorsPage,
  SafetyPage,
  SupportPage,
  TermsPage,
  WorkplacePage,
} from './policies';

function HomePage(): ReactNode {
  return (
    <section className="hero">
      <p className="eyebrow">Private office pilot</p>
      <h1>Play when you choose. Stop when you choose.</h1>
      <p>
        ZombIO is a voluntary location game for invited adult coworkers. Location stays optional
        until you join a round and transient while you play.
      </p>
      <Link className="primary-link" to="/privacy">
        Read the privacy notice
      </Link>
    </section>
  );
}

export function App(): ReactNode {
  return (
    <>
      <header className="site-header">
        <Link className="brand" to="/">
          ZombIO
        </Link>
        <nav aria-label="Policy navigation">
          <Link to="/privacy">Privacy</Link>
          <Link to="/deletion">Delete account</Link>
          <Link to="/support">Support</Link>
          <Link to="/safety">Safety</Link>
        </nav>
      </header>
      <main>
        <Routes>
          <Route element={<HomePage />} path="/" />
          <Route element={<PrivacyPage />} path="/privacy" />
          <Route element={<DeletionPage />} path="/deletion" />
          <Route element={<ProcessorsPage />} path="/processors" />
          <Route element={<SupportPage />} path="/support" />
          <Route element={<SafetyPage />} path="/safety" />
          <Route element={<WorkplacePage />} path="/workplace" />
          <Route element={<TermsPage />} path="/terms" />
        </Routes>
      </main>
      <footer>
        <Link to="/terms">Terms</Link>
        <Link to="/processors">Processors</Link>
        <Link to="/workplace">Voluntary participation</Link>
      </footer>
    </>
  );
}
