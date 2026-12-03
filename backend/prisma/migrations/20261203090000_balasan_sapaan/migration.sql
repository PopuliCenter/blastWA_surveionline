-- Balasan sapaan: sakelar, kosakata tambahan, dan templat (services/balasanSapaan.ts).
ALTER TABLE "BotConfig" ADD COLUMN "balasanSapaan" JSONB NOT NULL DEFAULT '{}';
