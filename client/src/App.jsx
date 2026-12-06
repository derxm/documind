import React from 'react';
import { Routes, Route } from 'react-router-dom';

// Layouts & Route Guards
import MainLayout from './layouts/MainLayout';
import DashboardLayout from './layouts/DashboardLayout';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { PublicOnlyRoute } from './components/auth/PublicOnlyRoute';
import { DocumentProvider } from './context/DocumentContext';

// Public Pages
import HomePage from './pages/HomePage';
import NotFoundPage from './pages/NotFoundPage';

// Auth Pages
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';

// Authenticated Dashboard Pages
import DashboardPage from './pages/dashboard/DashboardPage';
import DocumentsPage from './pages/dashboard/DocumentsPage';
import AssistantPage from './pages/dashboard/AssistantPage';
import StudyNotesPage from './pages/dashboard/StudyNotesPage';
import QuizGeneratorPage from './pages/dashboard/QuizGeneratorPage';
import SettingsPage from './pages/dashboard/SettingsPage';

function App() {
  return (
    <Routes>
      {/* Public Marketing Route */}
      <Route element={<MainLayout />}>
        <Route path="/" element={<HomePage />} />
      </Route>

      {/* Public-Only Authentication Routes */}
      <Route element={<PublicOnlyRoute />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>

      {/* Authenticated Application Dashboard Routes */}
      <Route element={<ProtectedRoute />}>
        <Route
          element={
            <DocumentProvider>
              <DashboardLayout />
            </DocumentProvider>
          }
        >
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/documents" element={<DocumentsPage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/study-notes" element={<StudyNotesPage />} />
          <Route path="/quiz-generator" element={<QuizGeneratorPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Route>

      {/* Global Fallback 404 */}
      <Route element={<MainLayout />}>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export default App;
