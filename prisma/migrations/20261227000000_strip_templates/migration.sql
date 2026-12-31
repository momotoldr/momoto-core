-- Strip templates uploaded in the portal (docs/PLAN-template-uploads.md).

-- CreateTable
CREATE TABLE "StripTemplate" (
    "id" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL DEFAULT '',
    "nameId" TEXT NOT NULL DEFAULT '',
    "layout" TEXT NOT NULL,
    "category" TEXT,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "slots" JSONB,
    "footerY" DOUBLE PRECISION,
    "footerColor" TEXT,
    "artKey" TEXT NOT NULL,
    "thumbKey" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "firstPublishedAt" TIMESTAMP(3),
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StripTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StripTemplate_publishedAt_idx" ON "StripTemplate"("publishedAt");

-- CreateIndex
CREATE INDEX "StripTemplate_createdAt_id_idx" ON "StripTemplate"("createdAt", "id");
