-- Landing banners uploaded in the portal (docs/PLAN-template-uploads.md §7).

-- CreateTable
CREATE TABLE "Banner" (
    "id" TEXT NOT NULL,
    "altEn" TEXT NOT NULL DEFAULT '',
    "altId" TEXT NOT NULL DEFAULT '',
    "destination" TEXT,
    "sameArt" BOOLEAN NOT NULL DEFAULT false,
    "idWideKey" TEXT,
    "idPhoneKey" TEXT,
    "enWideKey" TEXT,
    "enPhoneKey" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Banner_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Banner_publishedAt_idx" ON "Banner"("publishedAt");

-- CreateIndex
CREATE INDEX "Banner_createdAt_id_idx" ON "Banner"("createdAt", "id");
