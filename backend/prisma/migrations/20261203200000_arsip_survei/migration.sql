-- Survei yang diarsipkan: hanya disisihkan dari daftar utama, tidak mengubah status maupun datanya.
ALTER TABLE "Survey" ADD COLUMN "diarsipkanPada" TIMESTAMP(3);
