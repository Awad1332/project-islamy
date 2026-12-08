-- CreateEnum
CREATE TYPE "FunnelStage" AS ENUM ('BROWSED', 'VIEWED_PRODUCT', 'ADDED_TO_CART', 'VIEWED_CART', 'STARTED_CHECKOUT', 'SHIPPING', 'PAYMENT', 'PURCHASED');

-- CreateEnum
CREATE TYPE "TrackEventType" AS ENUM ('PAGE_VIEW', 'CLICK', 'SCROLL', 'ADD_TO_CART', 'CHECKOUT', 'PURCHASE', 'IDENTIFY', 'LEAVE');

-- CreateEnum
CREATE TYPE "RecoveryStatus" AS ENUM ('OPEN', 'CONTACTED', 'RECOVERED', 'DISMISSED');

-- CreateTable
CREATE TABLE "TrackingSite" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowedOrigins" TEXT[],
    "lastOrigin" TEXT,
    "lastEventAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrackingSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Visitor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "visitorKey" TEXT NOT NULL,
    "aliasKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sallaCustomerId" TEXT,
    "name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "device" TEXT,
    "referrer" TEXT,
    "utmSource" TEXT,
    "utmCampaign" TEXT,
    "landingPath" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sessionsCount" INTEGER NOT NULL DEFAULT 1,
    "lastSessionKey" TEXT,
    "pageViews" INTEGER NOT NULL DEFAULT 0,
    "activeSeconds" INTEGER NOT NULL DEFAULT 0,
    "stage" "FunnelStage" NOT NULL DEFAULT 'BROWSED',
    "cartValue" INTEGER,
    "purchasedAt" TIMESTAMP(3),
    "status" "RecoveryStatus" NOT NULL DEFAULT 'OPEN',
    "contactedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Visitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitorEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "sessionKey" TEXT NOT NULL,
    "type" "TrackEventType" NOT NULL,
    "path" TEXT NOT NULL,
    "pageType" TEXT NOT NULL,
    "title" TEXT,
    "x" INTEGER,
    "y" INTEGER,
    "viewportW" INTEGER,
    "docH" INTEGER,
    "scrollPct" INTEGER,
    "durationMs" INTEGER,
    "element" TEXT,
    "href" TEXT,
    "productId" TEXT,
    "productName" TEXT,
    "price" INTEGER,
    "step" "FunnelStage",
    "device" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitorEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AbandonedCart" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sallaCartId" TEXT NOT NULL,
    "sallaCustomerId" TEXT,
    "visitorId" TEXT,
    "customerName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "city" TEXT,
    "items" JSONB NOT NULL DEFAULT '[]',
    "total" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'SAR',
    "checkoutUrl" TEXT,
    "stage" "FunnelStage" NOT NULL DEFAULT 'ADDED_TO_CART',
    "status" "RecoveryStatus" NOT NULL DEFAULT 'OPEN',
    "cartCreatedAt" TIMESTAMP(3),
    "cartUpdatedAt" TIMESTAMP(3),
    "recoveredAt" TIMESTAMP(3),
    "contactedAt" TIMESTAMP(3),
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AbandonedCart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryContact" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "visitorId" TEXT,
    "cartId" TEXT,
    "channel" TEXT NOT NULL,
    "recipient" TEXT,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrackingSite_tenantId_key" ON "TrackingSite"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "TrackingSite_publicKey_key" ON "TrackingSite"("publicKey");

-- CreateIndex
CREATE INDEX "Visitor_aliasKeys_idx" ON "Visitor" USING GIN ("aliasKeys");

-- CreateIndex
CREATE INDEX "Visitor_tenantId_lastSeenAt_idx" ON "Visitor"("tenantId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "Visitor_tenantId_sallaCustomerId_idx" ON "Visitor"("tenantId", "sallaCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "Visitor_tenantId_visitorKey_key" ON "Visitor"("tenantId", "visitorKey");

-- CreateIndex
CREATE INDEX "VisitorEvent_visitorId_at_idx" ON "VisitorEvent"("visitorId", "at");

-- CreateIndex
CREATE INDEX "VisitorEvent_tenantId_path_type_at_idx" ON "VisitorEvent"("tenantId", "path", "type", "at");

-- CreateIndex
CREATE INDEX "VisitorEvent_tenantId_at_idx" ON "VisitorEvent"("tenantId", "at");

-- CreateIndex
CREATE INDEX "AbandonedCart_tenantId_status_cartUpdatedAt_idx" ON "AbandonedCart"("tenantId", "status", "cartUpdatedAt");

-- CreateIndex
CREATE INDEX "AbandonedCart_tenantId_sallaCustomerId_idx" ON "AbandonedCart"("tenantId", "sallaCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "AbandonedCart_tenantId_sallaCartId_key" ON "AbandonedCart"("tenantId", "sallaCartId");

-- CreateIndex
CREATE INDEX "RecoveryContact_tenantId_createdAt_idx" ON "RecoveryContact"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "RecoveryContact_visitorId_idx" ON "RecoveryContact"("visitorId");

-- CreateIndex
CREATE INDEX "RecoveryContact_cartId_idx" ON "RecoveryContact"("cartId");

-- AddForeignKey
ALTER TABLE "VisitorEvent" ADD CONSTRAINT "VisitorEvent_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "Visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
