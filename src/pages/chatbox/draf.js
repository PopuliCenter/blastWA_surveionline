// Balasan dan catatan yang belum dikirim, disimpan PER percakapan selama aplikasi terbuka.
//
// Dulu teksnya menempel di kotak isian: berpindah ke percakapan lain membawa serta balasan untuk orang
// sebelumnya, dan satu tekanan Enter mengirimkannya ke orang yang salah.
const simpanan = new Map();
const kunci = (jenis, id) => `${jenis}:${id}`;

export const bacaDraf = (jenis, id) => simpanan.get(kunci(jenis, id)) ?? "";

export function tulisDraf(jenis, id, teks) {
  if (teks) simpanan.set(kunci(jenis, id), teks);
  else simpanan.delete(kunci(jenis, id));
}

// Dipanggil saat keluar: pemakai berikutnya di peramban yang sama tidak boleh melihatnya.
export const kosongkanDraf = () => simpanan.clear();
