// Menggambar bahan story 9:16 ke kanvas, seluruhnya di browser.
import { fontStack } from "../../lib/ui";
import { bungkusBaris, tampilNomor } from "../../lib/bahanStory";

export const LEBAR = 1080;
export const TINGGI = 1920;

// Warna gambar SENGAJA tidak memakai token tema: gambarnya dilihat orang lain, jadi harus sama entah
// dashboard pembuatnya sedang gelap atau terang.
const ORANYE = "#f36523";
const NAVY = "#0b1730";
export const GAYA = {
  gelap: {
    nama: "Gelap",
    latar: ["#0b1120", "#12305f"],
    cincin: ORANYE,
    teks: "#ffffff",
    redup: "#c3d0e6",
    aksen: "#ff9a5c",
  },
  oranye: {
    nama: "Oranye",
    latar: ["#f36523", "#c8430b"],
    cincin: "#ffffff",
    teks: "#ffffff",
    redup: "#ffe9dd",
    aksen: "#ffffff",
  },
  terang: {
    nama: "Terang",
    latar: ["#ffffff", "#ffe9dc"],
    cincin: ORANYE,
    teks: NAVY,
    redup: "#4a5872",
    aksen: "#c8430b",
  },
};

// WhatsApp dan Instagram menaruh nama akun di atas dan kolom balasan di bawah; isi menjauhi keduanya.
const ATAS = 250;
const BAWAH = 1640;
const SISI = 96;

const gambarDimuat = new Map();
function muatGambar(url) {
  if (!gambarDimuat.has(url))
    gambarDimuat.set(
      url,
      new Promise((ya, tidak) => {
        const g = new Image();
        g.onload = () => ya(g);
        g.onerror = () => {
          gambarDimuat.delete(url);
          tidak(new Error("Gambar gagal dimuat. Coba lagi."));
        };
        g.src = url;
      }),
    );
  return gambarDimuat.get(url);
}

const huruf = (tebal, ukuran) => `${tebal} ${ukuran}px ${fontStack}`;

// Ukuran huruf judul terbesar yang muat; judul survei panjang mengecil, bukan terpotong.
function pasJudul(c, judul, lebar) {
  for (const [ukuran, maks] of [
    [92, 3],
    [80, 4],
    [68, 4],
    [58, 5],
  ]) {
    c.font = huruf(800, ukuran);
    const ukur = (t) => c.measureText(t).width;
    const semua = bungkusBaris(judul, lebar, 99, ukur);
    if (semua.length <= maks || ukuran === 58) return { ukuran, baris: bungkusBaris(judul, lebar, maks, ukur) };
  }
}

/** isi: { judul, keterangan, petunjuk, nomor, qr (data URL), gaya } */
export async function gambarStory(kanvas, isi, masihBerlaku = () => true) {
  const [logo, qr] = await Promise.all([muatGambar("/logopopuli.png"), muatGambar(isi.qr)]);
  // Isian sudah berubah selama gambar dimuat: yang menggambar adalah panggilan terbaru.
  if (!masihBerlaku()) return false;
  const g = GAYA[isi.gaya] ?? GAYA.gelap;
  kanvas.width = LEBAR;
  kanvas.height = TINGGI;
  const c = kanvas.getContext("2d");
  c.imageSmoothingQuality = "high";

  const latar = c.createLinearGradient(0, 0, LEBAR * 0.4, TINGGI);
  latar.addColorStop(0, g.latar[0]);
  latar.addColorStop(1, g.latar[1]);
  c.fillStyle = latar;
  c.fillRect(0, 0, LEBAR, TINGGI);
  // Dua cincin besar, mengulang bentuk logo — sama dengan halaman login.
  c.strokeStyle = g.cincin;
  for (const [x, y, r, tebal, pekat] of [
    [LEBAR + 40, 60, 330, 92, 0.9],
    [-70, TINGGI - 60, 300, 78, 0.28],
  ]) {
    c.globalAlpha = pekat;
    c.lineWidth = tebal;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.stroke();
  }
  c.globalAlpha = 1;

  // Logo di atas lingkaran putih: lubang logonya tembus pandang, dan di latar oranye ia menghilang.
  c.fillStyle = "#ffffff";
  c.beginPath();
  c.arc(SISI + 46, ATAS + 46, 52, 0, Math.PI * 2);
  c.fill();
  c.drawImage(logo, SISI, ATAS, 92, 92);
  c.fillStyle = g.teks;
  c.textBaseline = "middle";
  c.textAlign = "left";
  c.font = huruf(700, 42);
  c.fillText("Populi Center", SISI + 124, ATAS + 48);

  const lebar = LEBAR - SISI * 2;
  c.textBaseline = "alphabetic";
  const judul = pasJudul(c, isi.judul, lebar);
  let y = ATAS + 180;
  c.font = huruf(800, judul.ukuran);
  for (const b of judul.baris) {
    y += judul.ukuran * 1.12;
    c.fillText(b, SISI, y);
  }
  c.font = huruf(500, 42);
  c.fillStyle = g.redup;
  const ket = bungkusBaris(isi.keterangan, lebar, 3, (t) => c.measureText(t).width);
  if (ket.length) y += 34;
  for (const b of ket) {
    y += 56;
    c.fillText(b, SISI, y);
  }

  // Petunjuk dan nomor menempel di bawah; kotak QR mengisi sisa ruang di antaranya.
  c.textAlign = "center";
  c.font = huruf(700, 42);
  const petunjuk = bungkusBaris(isi.petunjuk, lebar, 2, (t) => c.measureText(t).width);
  const awalPetunjuk = BAWAH - 62 - (petunjuk.length - 1) * 54;
  const ruang = awalPetunjuk - 62 - (y + 56);
  const kotak = Math.min(600, Math.max(360, ruang));
  const kx = (LEBAR - kotak) / 2;
  const ky = y + 56 + Math.max(0, (ruang - kotak) / 2);
  c.fillStyle = "#ffffff";
  c.beginPath();
  c.roundRect(kx, ky, kotak, kotak, 44);
  c.fill();
  // Tepi kosong di sekeliling QR wajib ada supaya kamera mengenalinya.
  const tepi = Math.round(kotak * 0.09);
  c.imageSmoothingEnabled = false;
  c.drawImage(qr, kx + tepi, ky + tepi, kotak - tepi * 2, kotak - tepi * 2);
  c.imageSmoothingEnabled = true;

  c.fillStyle = g.teks;
  petunjuk.forEach((b, i) => c.fillText(b, LEBAR / 2, awalPetunjuk + i * 54));
  c.fillStyle = g.aksen;
  c.font = huruf(600, 38);
  c.fillText(`WhatsApp ${tampilNomor(isi.nomor)}`, LEBAR / 2, BAWAH);
  return true;
}
