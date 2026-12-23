-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "extractedText" TEXT,
ADD COLUMN     "processingAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "processingStartedAt" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX "documents_processingStatus_createdAt_idx" ON "documents"("processingStatus", "createdAt");
