import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { lazy, Suspense } from 'react';
import { Spinner } from './components/ui';
import { AboutPage } from './pages/AboutPage';
import { FeedbackPage } from './pages/FeedbackPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { MentorshipPage } from './pages/MentorshipPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OpportunitiesPage } from './pages/OpportunitiesPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { ResultsPage } from './pages/ResultsPage';
import { RoadmapPage } from './pages/RoadmapPage';
import { SurveyPage } from './pages/SurveyPage';

// Only the admin needs this, so visitors do not download it.
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="afripath-ai" element={<SurveyPage />} />
        <Route path="results" element={<ResultsPage />} />
        <Route path="roadmap/:careerId" element={<RoadmapPage />} />
        <Route path="opportunities" element={<OpportunitiesPage />} />
        <Route path="mentorship" element={<MentorshipPage />} />
        <Route path="feedback" element={<FeedbackPage />} />
        <Route path="about" element={<AboutPage />} />
        <Route path="admin" element={<Suspense fallback={<Spinner label="Loading" />}><AdminPage /></Suspense>} />
        <Route path="login" element={<LoginPage />} />
        <Route path="privacy" element={<PrivacyPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
