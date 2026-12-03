-- Kotak masuk (services/percakapan.ts) menghitung pesan masuk/keluar terakhir tiap kontak setiap
-- beberapa detik. Dengan indeks ini jawabannya dibaca dari indeks saja, tanpa membuka isi tabelnya.
CREATE INDEX "Message_contactId_direction_createdAt_idx" ON "Message"("contactId", "direction", "createdAt");

-- Sudah tercakup oleh indeks di atas (kolom pertamanya sama).
DROP INDEX "Message_contactId_idx";
