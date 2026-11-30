-- Penanda asal per kata pemicu dan pembatasan saluran survei.
ALTER TABLE "Survey" ADD COLUMN "labelPemicu" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Survey" ADD COLUMN "saluranSurvei" TEXT NOT NULL DEFAULT 'semua';
ALTER TABLE "SurveyResponse" ADD COLUMN "kataPemicu" TEXT;
ALTER TABLE "SurveyResponse" ADD COLUMN "penanda" TEXT;
