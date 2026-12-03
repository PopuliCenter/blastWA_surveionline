-- Mencari jawaban per responden (Laporan, Respons, mesin survei). Postgres tidak membuat indeks untuk
-- kunci asing dengan sendirinya, jadi sebelumnya setiap pencarian memindai seluruh tabel.
CREATE INDEX "Answer_responseId_idx" ON "Answer"("responseId");
