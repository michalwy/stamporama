-- The language a sale's buyer link opens in (#2759). Nullable and additive: a link made before this
-- has none and opens in English, so nothing is rewritten.

ALTER TABLE "sale_share_token" ADD COLUMN "language" TEXT;
