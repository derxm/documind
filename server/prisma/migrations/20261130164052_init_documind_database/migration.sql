-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DELETED');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('SUPABASE');

-- CreateEnum
CREATE TYPE "ProcessingStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('USER', 'ASSISTANT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "ContentSource" AS ENUM ('AI_GENERATED', 'MANUAL');

-- CreateEnum
CREATE TYPE "QuizDifficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('MULTIPLE_CHOICE', 'TRUE_FALSE', 'SHORT_ANSWER');

-- CreateEnum
CREATE TYPE "AttemptStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'ABANDONED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "emailVerifiedAt" TIMESTAMPTZ(6),
    "lastLoginAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenFamily" UUID NOT NULL,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "revokedAt" TIMESTAMPTZ(6),
    "replacedByTokenId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "originalName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "storageProvider" "StorageProvider" NOT NULL DEFAULT 'SUPABASE',
    "storageBucket" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileExtension" TEXT NOT NULL,
    "fileSizeBytes" BIGINT NOT NULL,
    "checksumSha256" TEXT,
    "processingStatus" "ProcessingStatus" NOT NULL DEFAULT 'PENDING',
    "processingError" TEXT,
    "pageCount" INTEGER,
    "wordCount" INTEGER,
    "characterCount" INTEGER,
    "extractedTextPreview" TEXT,
    "summaryText" TEXT,
    "processedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "lastMessageAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "MessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "model" TEXT,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "totalTokens" INTEGER,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_documents" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "attachedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_notes" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "documentId" UUID,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "structuredContent" JSONB,
    "category" TEXT,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "sourceType" "ContentSource" NOT NULL DEFAULT 'AI_GENERATED',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "study_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quizzes" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "documentId" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "difficulty" "QuizDifficulty" NOT NULL DEFAULT 'MEDIUM',
    "sourceType" "ContentSource" NOT NULL DEFAULT 'AI_GENERATED',
    "questionCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "quizzes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_questions" (
    "id" UUID NOT NULL,
    "quizId" UUID NOT NULL,
    "orderIndex" INTEGER NOT NULL,
    "questionType" "QuestionType" NOT NULL DEFAULT 'MULTIPLE_CHOICE',
    "prompt" TEXT NOT NULL,
    "options" JSONB,
    "correctAnswer" TEXT NOT NULL,
    "explanation" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_attempts" (
    "id" UUID NOT NULL,
    "quizId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "AttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "scorePercent" DOUBLE PRECISION,
    "correctCount" INTEGER NOT NULL DEFAULT 0,
    "incorrectCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "totalQuestions" INTEGER NOT NULL,
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(6),

    CONSTRAINT "quiz_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_attempt_answers" (
    "id" UUID NOT NULL,
    "attemptId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "quizId" UUID NOT NULL,
    "selectedAnswer" TEXT,
    "isCorrect" BOOLEAN,
    "isSkipped" BOOLEAN NOT NULL DEFAULT false,
    "answeredAt" TIMESTAMPTZ(6),

    CONSTRAINT "quiz_attempt_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_status_deletedAt_idx" ON "users"("status", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_revokedAt_expiresAt_idx" ON "refresh_tokens"("userId", "revokedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "refresh_tokens_tokenFamily_idx" ON "refresh_tokens"("tokenFamily");

-- CreateIndex
CREATE UNIQUE INDEX "documents_storageKey_key" ON "documents"("storageKey");

-- CreateIndex
CREATE INDEX "documents_userId_deletedAt_createdAt_idx" ON "documents"("userId", "deletedAt", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "documents_userId_processingStatus_deletedAt_idx" ON "documents"("userId", "processingStatus", "deletedAt");

-- CreateIndex
CREATE INDEX "documents_userId_fileExtension_deletedAt_idx" ON "documents"("userId", "fileExtension", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "documents_id_userId_key" ON "documents"("id", "userId");

-- CreateIndex
CREATE INDEX "conversations_userId_deletedAt_lastMessageAt_idx" ON "conversations"("userId", "deletedAt", "lastMessageAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "conversations_id_userId_key" ON "conversations"("id", "userId");

-- CreateIndex
CREATE INDEX "messages_conversationId_createdAt_idx" ON "messages"("conversationId", "createdAt" ASC);

-- CreateIndex
CREATE INDEX "messages_userId_createdAt_idx" ON "messages"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "conversation_documents_userId_documentId_idx" ON "conversation_documents"("userId", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_documents_conversationId_documentId_key" ON "conversation_documents"("conversationId", "documentId");

-- CreateIndex
CREATE INDEX "study_notes_userId_deletedAt_updatedAt_idx" ON "study_notes"("userId", "deletedAt", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "study_notes_userId_deletedAt_isFavorite_idx" ON "study_notes"("userId", "deletedAt", "isFavorite");

-- CreateIndex
CREATE INDEX "study_notes_userId_deletedAt_category_idx" ON "study_notes"("userId", "deletedAt", "category");

-- CreateIndex
CREATE INDEX "study_notes_documentId_idx" ON "study_notes"("documentId");

-- CreateIndex
CREATE INDEX "quizzes_userId_deletedAt_createdAt_idx" ON "quizzes"("userId", "deletedAt", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "quizzes_userId_deletedAt_difficulty_idx" ON "quizzes"("userId", "deletedAt", "difficulty");

-- CreateIndex
CREATE INDEX "quizzes_documentId_idx" ON "quizzes"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "quizzes_id_userId_key" ON "quizzes"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_questions_id_quizId_key" ON "quiz_questions"("id", "quizId");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_questions_quizId_orderIndex_key" ON "quiz_questions"("quizId", "orderIndex");

-- CreateIndex
CREATE INDEX "quiz_attempts_userId_startedAt_idx" ON "quiz_attempts"("userId", "startedAt" DESC);

-- CreateIndex
CREATE INDEX "quiz_attempts_userId_quizId_startedAt_idx" ON "quiz_attempts"("userId", "quizId", "startedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "quiz_attempts_id_quizId_key" ON "quiz_attempts"("id", "quizId");

-- CreateIndex
CREATE INDEX "quiz_attempt_answers_quizId_questionId_idx" ON "quiz_attempt_answers"("quizId", "questionId");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_attempt_answers_attemptId_questionId_key" ON "quiz_attempt_answers"("attemptId", "questionId");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_replacedByTokenId_fkey" FOREIGN KEY ("replacedByTokenId") REFERENCES "refresh_tokens"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversationId_userId_fkey" FOREIGN KEY ("conversationId", "userId") REFERENCES "conversations"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_documents" ADD CONSTRAINT "conversation_documents_conversationId_userId_fkey" FOREIGN KEY ("conversationId", "userId") REFERENCES "conversations"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_documents" ADD CONSTRAINT "conversation_documents_documentId_userId_fkey" FOREIGN KEY ("documentId", "userId") REFERENCES "documents"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_documents" ADD CONSTRAINT "conversation_documents_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_notes" ADD CONSTRAINT "study_notes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_notes" ADD CONSTRAINT "study_notes_documentId_userId_fkey" FOREIGN KEY ("documentId", "userId") REFERENCES "documents"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_documentId_userId_fkey" FOREIGN KEY ("documentId", "userId") REFERENCES "documents"("id", "userId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_quizId_userId_fkey" FOREIGN KEY ("quizId", "userId") REFERENCES "quizzes"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempt_answers" ADD CONSTRAINT "quiz_attempt_answers_attemptId_quizId_fkey" FOREIGN KEY ("attemptId", "quizId") REFERENCES "quiz_attempts"("id", "quizId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempt_answers" ADD CONSTRAINT "quiz_attempt_answers_questionId_quizId_fkey" FOREIGN KEY ("questionId", "quizId") REFERENCES "quiz_questions"("id", "quizId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- -----------------------------------------------------------------------------
-- Custom PostgreSQL Constraints
-- -----------------------------------------------------------------------------

-- Case-insensitive email uniqueness
CREATE UNIQUE INDEX "users_email_lower_idx" ON "users" (LOWER("email"));

-- Document file-size and non-negative statistics constraints
ALTER TABLE "documents"
    ADD CONSTRAINT "documents_fileSizeBytes_positive_chk" CHECK ("fileSizeBytes" > 0),
    ADD CONSTRAINT "documents_pageCount_non_negative_chk" CHECK ("pageCount" IS NULL OR "pageCount" >= 0),
    ADD CONSTRAINT "documents_wordCount_non_negative_chk" CHECK ("wordCount" IS NULL OR "wordCount" >= 0),
    ADD CONSTRAINT "documents_characterCount_non_negative_chk" CHECK ("characterCount" IS NULL OR "characterCount" >= 0);

-- Message token constraints
ALTER TABLE "messages"
    ADD CONSTRAINT "messages_promptTokens_non_negative_chk" CHECK ("promptTokens" IS NULL OR "promptTokens" >= 0),
    ADD CONSTRAINT "messages_completionTokens_non_negative_chk" CHECK ("completionTokens" IS NULL OR "completionTokens" >= 0),
    ADD CONSTRAINT "messages_totalTokens_non_negative_chk" CHECK ("totalTokens" IS NULL OR "totalTokens" >= 0),
    ADD CONSTRAINT "messages_totalTokens_consistency_chk" CHECK (
        "promptTokens" IS NULL
        OR "completionTokens" IS NULL
        OR "totalTokens" IS NULL
        OR "totalTokens" = "promptTokens" + "completionTokens"
    );

-- Quiz non-negative question count constraint
ALTER TABLE "quizzes"
    ADD CONSTRAINT "quizzes_questionCount_non_negative_chk" CHECK ("questionCount" >= 0);

-- Quiz attempt score range and non-negative count constraints
ALTER TABLE "quiz_attempts"
    ADD CONSTRAINT "quiz_attempts_scorePercent_range_chk" CHECK ("scorePercent" IS NULL OR ("scorePercent" >= 0 AND "scorePercent" <= 100)),
    ADD CONSTRAINT "quiz_attempts_correctCount_non_negative_chk" CHECK ("correctCount" >= 0),
    ADD CONSTRAINT "quiz_attempts_incorrectCount_non_negative_chk" CHECK ("incorrectCount" >= 0),
    ADD CONSTRAINT "quiz_attempts_skippedCount_non_negative_chk" CHECK ("skippedCount" >= 0),
    ADD CONSTRAINT "quiz_attempts_totalQuestions_non_negative_chk" CHECK ("totalQuestions" >= 0);
