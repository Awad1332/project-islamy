-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'STAFF');

-- CreateEnum
CREATE TYPE "FunnelStage" AS ENUM ('BROWSED', 'VIEWED_PRODUCT', 'ADDED_TO_CART', 'VIEWED_CART', 'STARTED_CHECKOUT', 'SHIPPING', 'PAYMENT', 'PURCHASED');

-- CreateEnum
CREATE TYPE "TrackEventType" AS ENUM ('PAGE_VIEW', 'CLICK', 'SCROLL', 'ADD_TO_CART', 'CHECKOUT', 'PURCHASE', 'IDENTIFY', 'LEAVE');

-- CreateEnum
CREATE TYPE "RecoveryStatus" AS ENUM ('OPEN', 'CONTACTED', 'RECOVERED', 'DISMISSED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'STAFF',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "storeName" TEXT NOT NULL DEFAULT 'متجري',
    "publicKey" TEXT NOT NULL,
    "trackingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "allowedOrigins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastOrigin" TEXT,
    "lastEventAt" TIMESTAMP(3),
    "messageAudience" TEXT NOT NULL DEFAULT 'm',
    "sallaTokenEnc" TEXT,
    "sallaRefreshEnc" TEXT,
    "sallaTokenExpiresAt" TIMESTAMP(3),
    "sallaClientId" TEXT,
    "sallaClientSecretEnc" TEXT,
    "sallaWebhookSecretEnc" TEXT,
    "sallaStoreName" TEXT,
    "sallaStoreUrl" TEXT,
    "sallaMerchantId" TEXT,
    "sallaVerifiedAt" TIMESTAMP(3),
    "sallaError" TEXT,
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "waTokenEnc" TEXT,
    "waPhoneNumberId" TEXT,
    "waVerifiedAt" TIMESTAMP(3),
    "waError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Visitor" (
    "id" TEXT NOT NULL,
    "visitorKey" TEXT NOT NULL,
    "aliasKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sallaCustomerId" TEXT,
    "name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "marketingConsent" BOOLEAN NOT NULL DEFAULT false,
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
    "sallaCartId" TEXT NOT NULL,
    "sallaCustomerId" TEXT,
    "visitorId" TEXT,
    "customerName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "city" TEXT,
    "marketingConsent" BOOLEAN NOT NULL DEFAULT false,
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
    "visitorId" TEXT,
    "cartId" TEXT,
    "channel" TEXT NOT NULL,
    "recipient" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookLog" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Settings_publicKey_key" ON "Settings"("publicKey");

-- CreateIndex
CREATE UNIQUE INDEX "Visitor_visitorKey_key" ON "Visitor"("visitorKey");

-- CreateIndex
CREATE INDEX "Visitor_aliasKeys_idx" ON "Visitor" USING GIN ("aliasKeys");

-- CreateIndex
CREATE INDEX "Visitor_lastSeenAt_idx" ON "Visitor"("lastSeenAt");

-- CreateIndex
CREATE INDEX "Visitor_sallaCustomerId_idx" ON "Visitor"("sallaCustomerId");

-- CreateIndex
CREATE INDEX "VisitorEvent_visitorId_at_idx" ON "VisitorEvent"("visitorId", "at");

-- CreateIndex
CREATE INDEX "VisitorEvent_path_type_at_idx" ON "VisitorEvent"("path", "type", "at");

-- CreateIndex
CREATE INDEX "VisitorEvent_at_idx" ON "VisitorEvent"("at");

-- CreateIndex
CREATE UNIQUE INDEX "AbandonedCart_sallaCartId_key" ON "AbandonedCart"("sallaCartId");

-- CreateIndex
CREATE INDEX "AbandonedCart_status_cartUpdatedAt_idx" ON "AbandonedCart"("status", "cartUpdatedAt");

-- CreateIndex
CREATE INDEX "AbandonedCart_sallaCustomerId_idx" ON "AbandonedCart"("sallaCustomerId");

-- CreateIndex
CREATE INDEX "RecoveryContact_visitorId_idx" ON "RecoveryContact"("visitorId");

-- CreateIndex
CREATE INDEX "RecoveryContact_cartId_idx" ON "RecoveryContact"("cartId");

-- CreateIndex
CREATE INDEX "WebhookLog_createdAt_idx" ON "WebhookLog"("createdAt");

-- AddForeignKey
ALTER TABLE "VisitorEvent" ADD CONSTRAINT "VisitorEvent_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "Visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
