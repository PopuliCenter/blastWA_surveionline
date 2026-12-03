-- Aturan asesmen konsistensi jawaban per survei (lib/asesmenKonsistensi.ts). NULL = tanpa aturan.
ALTER TABLE "Survey" ADD COLUMN "aturanKonsistensi" JSONB;
