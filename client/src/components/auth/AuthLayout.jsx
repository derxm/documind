import React from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, CheckCircle2, ArrowLeft } from 'lucide-react';
import { Card } from '../Card';

const HIGHLIGHTS = [
  'Upload PDFs and DOCX files for instant AI summaries',
  'Ask cited questions with the conversational AI assistant',
  'Generate structured study notes and interactive quizzes',
];

/**
 * Shared responsive authentication layout matching the DocuMind AI design system.
 */
export function AuthLayout({ title, subtitle, children }) {
  return (
    <div className="min-h-screen bg-background flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-5xl mx-auto">
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-text-secondary hover:text-primary transition-colors focus:outline-none focus:ring-2 focus:ring-accent rounded-lg px-1.5 py-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to home
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          {/* Supporting brand panel on desktop */}
          <aside className="hidden lg:flex lg:col-span-5 bg-primary text-white rounded-2xl p-8 flex-col justify-between shadow-card">
            <div>
              <Link
                to="/"
                className="inline-flex items-center gap-2.5 focus:outline-none focus:ring-2 focus:ring-accent rounded-xl"
              >
                <div className="h-10 w-10 rounded-xl bg-accent flex items-center justify-center shadow-subtle">
                  <Sparkles className="h-5 w-5 text-white" aria-hidden="true" />
                </div>
                <span className="text-lg font-bold tracking-tight">DocuMind AI</span>
              </Link>

              <h2 className="mt-8 text-2xl font-bold tracking-tight leading-snug">
                Turn complex documents into instant clarity.
              </h2>
              <p className="mt-3 text-sm text-white/75 leading-relaxed">
                Your private workspace for AI-powered document intelligence, study guides, and active recall.
              </p>

              <ul className="mt-8 space-y-4">
                {HIGHLIGHTS.map((item) => (
                  <li key={item} className="flex items-start gap-3 text-sm text-white/90">
                    <CheckCircle2 className="h-4 w-4 text-accent-secondary shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <p className="text-xs text-white/55 pt-8 border-t border-white/10">
              Private by default. Encrypted authentication and isolated user storage.
            </p>
          </aside>

          {/* Form Card */}
          <main className="lg:col-span-7 flex items-center">
            <Card padding="lg" className="w-full max-w-lg mx-auto lg:max-w-none">
              {/* Mobile/Tablet brand header */}
              <div className="flex items-center gap-2.5 mb-6 lg:hidden">
                <div className="h-9 w-9 rounded-xl bg-primary text-white flex items-center justify-center shadow-subtle">
                  <Sparkles className="h-4 w-4 text-accent-secondary" aria-hidden="true" />
                </div>
                <span className="text-base font-bold text-primary tracking-tight">DocuMind AI</span>
              </div>

              <div className="mb-6">
                <h1 className="text-2xl font-bold text-primary tracking-tight">{title}</h1>
                <p className="text-sm text-text-secondary mt-1.5">{subtitle}</p>
              </div>

              {children}
            </Card>
          </main>
        </div>
      </div>
    </div>
  );
}

export default AuthLayout;
