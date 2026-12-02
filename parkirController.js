import { db } from '../utils/firebase.js';
import { KAPASITAS_PARKIR } from '../data/parkirData.js';
import {
  JENIS_VALID,
  normalisasiJenis,
  jamValid,
  hitungDurasi,
  hitungBiaya
} from '../utils/hitungTarif.js';

const parkirCollection = db.collection('parkir');

// Helper: Mengambil semua data dari Firestore dan diurutkan berdasarkan ID
async function ambilSemuaDariFirestore() {
  const snapshot = await parkirCollection.get();
  const list = snapshot.docs.map((doc) => ({
    ...doc.data(),
    id: Number(doc.id)
  }));
  return list.sort((a, b) => a.id - b.id);
}

// 1. MENAMPILKAN SEMUA DATA
export const getSemuaParkir = async (req, res) => {
  try {
    const dataParkir = await ambilSemuaDariFirestore();
    res.status(200).json({
      pesan: "Berhasil mengambil semua data parkir",
      totalData: dataParkir.length,
      data: dataParkir
    });
  } catch (error) {
    res.status(500).json({ pesan: "Gagal mengambil data", error: error.message });
  }
};

// 2. MENAMPILKAN DATA BERDASARKAN ID
export const getParkirById = async (req, res) => {
  try {
    const id = req.params.id;
    const doc = await parkirCollection.doc(String(id)).get();

    if (!doc.exists) {
      return res.status(404).json({ pesan: "ID parkir tidak ditemukan" });
    }

    res.status(200).json({
      pesan: "Data ditemukan",
      data: { ...doc.data(), id: Number(doc.id) }
    });
  } catch (error) {
    res.status(500).json({ pesan: "Terjadi kesalahan server", error: error.message });
  }
};

// 3. MENCARI DATA (query: plat, jenis, status; boleh digabung = AND)
export const cariParkir = async (req, res) => {
  try {
    const { plat, jenis, status } = req.query;

    if (!plat && !jenis && !status) {
      return res.status(400).json({
        pesan: "Isi minimal satu query: plat, jenis, atau status"
      });
    }

    const dataParkir = await ambilSemuaDariFirestore();
    const hasilPencarian = [];

    for (let i = 0; i < dataParkir.length; i++) {
      const item = dataParkir[i];
      let cocok = true;

      if (plat && !item.platNomor.toLowerCase().includes(plat.toLowerCase())) {
        cocok = false;
      }
      if (jenis && item.jenisKendaraan.toLowerCase() !== jenis.toLowerCase()) {
        cocok = false;
      }
      if (status && item.status.toLowerCase() !== status.toLowerCase()) {
        cocok = false;
      }

      if (cocok) {
        hasilPencarian.push(item);
      }
    }

    if (hasilPencarian.length === 0) {
      return res.status(404).json({ pesan: "Data kendaraan tidak ditemukan" });
    }

    res.status(200).json({
      pesan: "Hasil pencarian ditemukan",
      totalData: hasilPencarian.length,
      data: hasilPencarian
    });
  } catch (error) {
    res.status(500).json({ pesan: "Gagal mencari data", error: error.message });
  }
};

// 4. LAPORAN: pendapatan, jumlah per jenis, sisa kapasitas
export const getLaporan = async (req, res) => {
  try {
    const dataParkir = await ambilSemuaDariFirestore();
    let totalPendapatan = 0;
    let sedangParkir = 0;
    let selesai = 0;
    const perJenis = {};

    for (let i = 0; i < JENIS_VALID.length; i++) {
      perJenis[JENIS_VALID[i]] = 0;
    }

    for (let i = 0; i < dataParkir.length; i++) {
      const item = dataParkir[i];
      perJenis[item.jenisKendaraan] = (perJenis[item.jenisKendaraan] || 0) + 1;

      if (item.status === "Selesai") {
        selesai++;
        totalPendapatan += item.totalBiaya;
      } else {
        sedangParkir++;
      }
    }

    res.status(200).json({
      pesan: "Laporan parkir",
      laporan: {
        totalKendaraanTercatat: dataParkir.length,
        sedangParkir,
        sudahKeluar: selesai,
        kapasitas: KAPASITAS_PARKIR,
        sisaKapasitas: KAPASITAS_PARKIR - sedangParkir,
        jumlahPerJenis: perJenis,
        totalPendapatan
      }
    });
  } catch (error) {
    res.status(500).json({ pesan: "Gagal membuat laporan", error: error.message });
  }
};

// 5. KENDARAAN MASUK (TAMBAH DATA)
export const kendaraanMasuk = async (req, res) => {
  try {
    const { platNomor, jenisKendaraan, jamMasuk } = req.body || {};

    if (!platNomor || !jenisKendaraan || jamMasuk === undefined) {
      return res.status(400).json({
        pesan: "Plat nomor, jenis kendaraan, dan jam masuk wajib diisi!"
      });
    }

    if (typeof platNomor !== 'string' || platNomor.trim() === '') {
      return res.status(400).json({ pesan: "Plat nomor tidak valid" });
    }

    const jenis = normalisasiJenis(jenisKendaraan);
    if (!jenis) {
      return res.status(400).json({
        pesan: `Jenis kendaraan harus salah satu dari: ${JENIS_VALID.join(', ')}`
      });
    }

    if (!jamValid(jamMasuk)) {
      return res.status(400).json({ pesan: "Jam masuk harus bilangan bulat 0 - 23" });
    }

    const dataParkir = await ambilSemuaDariFirestore();

    // Cek kapasitas
    const jumlahSedangParkir = dataParkir.filter((k) => k.status === "Parkir").length;
    if (jumlahSedangParkir >= KAPASITAS_PARKIR) {
      return res.status(400).json({ pesan: "Parkiran penuh, kendaraan tidak dapat masuk!" });
    }

    // Cek plat duplikat yang masih parkir
    const sudahAda = dataParkir.find(
      (k) => k.platNomor.toLowerCase() === platNomor.trim().toLowerCase() && k.status === "Parkir"
    );
    if (sudahAda) {
      return res.status(400).json({
        pesan: "Kendaraan dengan plat tersebut masih berada di dalam area parkir!"
      });
    }

    const idBaru = dataParkir.length > 0 ? dataParkir[dataParkir.length - 1].id + 1 : 1;

    const kendaraanBaru = {
      id: idBaru,
      platNomor: platNomor.trim().toUpperCase(),
      jenisKendaraan: jenis,
      jamMasuk: Number(jamMasuk),
      jamKeluar: null,
      durasi: 0,
      totalBiaya: 0,
      status: "Parkir"
    };

    // Simpan ke Firestore dengan Document ID sesuai angka idBaru
    await parkirCollection.doc(String(idBaru)).set(kendaraanBaru);

    res.status(201).json({
      pesan: "Kendaraan berhasil masuk parkir",
      data: kendaraanBaru
    });
  } catch (error) {
    res.status(500).json({ pesan: "Gagal mencatat kendaraan masuk", error: error.message });
  }
};

// 6. UBAH DATA (koreksi plat, jenis, jam masuk)
export const ubahParkir = async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { platNomor, jenisKendaraan, jamMasuk } = req.body || {};

    const docRef = parkirCollection.doc(String(id));
    const doc = await docRef.get();

    if (!doc.exists) {
      return res.status(404).json({ pesan: "ID parkir tidak ditemukan" });
    }

    const kendaraan = doc.data();

    if (kendaraan.status === "Selesai") {
      return res.status(400).json({
        pesan: "Data kendaraan yang sudah keluar tidak dapat diubah"
      });
    }

    if (platNomor === undefined && jenisKendaraan === undefined && jamMasuk === undefined) {
      return res.status(400).json({
        pesan: "Kirim minimal satu field: platNomor, jenisKendaraan, atau jamMasuk"
      });
    }

    let platBaru = kendaraan.platNomor;
    let jenisBaru = kendaraan.jenisKendaraan;
    let jamBaru = kendaraan.jamMasuk;

    if (platNomor !== undefined) {
      if (typeof platNomor !== 'string' || platNomor.trim() === '') {
        return res.status(400).json({ pesan: "Plat nomor tidak valid" });
      }
      platBaru = platNomor.trim().toUpperCase();

      const dataParkir = await ambilSemuaDariFirestore();
      const duplikat = dataParkir.find(
        (k) => k.id !== id && k.platNomor === platBaru && k.status === "Parkir"
      );
      if (duplikat) {
        return res.status(400).json({ pesan: "Plat tersebut sudah dipakai kendaraan yang sedang parkir" });
      }
    }

    if (jenisKendaraan !== undefined) {
      const jenis = normalisasiJenis(jenisKendaraan);
      if (!jenis) {
        return res.status(400).json({
          pesan: `Jenis kendaraan harus salah satu dari: ${JENIS_VALID.join(', ')}`
        });
      }
      jenisBaru = jenis;
    }

    if (jamMasuk !== undefined) {
      if (!jamValid(jamMasuk)) {
        return res.status(400).json({ pesan: "Jam masuk harus bilangan bulat 0 - 23" });
      }
      jamBaru = Number(jamMasuk);
    }

    const dataTerbaru = {
      ...kendaraan,
      id,
      platNomor: platBaru,
      jenisKendaraan: jenisBaru,
      jamMasuk: jamBaru
    };

    await docRef.update({
      platNomor: platBaru,
      jenisKendaraan: jenisBaru,
      jamMasuk: jamBaru
    });

    res.status(200).json({
      pesan: "Data parkir berhasil diubah",
      data: dataTerbaru
    });
  } catch (error) {
    res.status(500).json({ pesan: "Gagal mengubah data", error: error.message });
  }
};

// 7. KENDARAAN KELUAR + HITUNG TARIF (ubah status)
export const kendaraanKeluar = async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { jamKeluar } = req.body || {};

    const docRef = parkirCollection.doc(String(id));
    const doc = await docRef.get();

    if (!doc.exists) {
      return res.status(404).json({ pesan: "ID parkir tidak ditemukan" });
    }

    const kendaraan = doc.data();

    if (kendaraan.status === "Selesai") {
      return res.status(400).json({ pesan: "Kendaraan ini sudah keluar sebelumnya" });
    }

    if (!jamValid(jamKeluar)) {
      return res.status(400).json({ pesan: "Jam keluar wajib diisi, berupa bilangan bulat 0 - 23" });
    }

    if (Number(jamKeluar) < kendaraan.jamMasuk) {
      return res.status(400).json({ pesan: "Jam keluar tidak boleh lebih kecil dari jam masuk!" });
    }

    const durasi = hitungDurasi(kendaraan.jamMasuk, Number(jamKeluar));
    const totalBiaya = hitungBiaya(kendaraan.jenisKendaraan, durasi);

    const struk = {
      ...kendaraan,
      id,
      jamKeluar: Number(jamKeluar),
      durasi,
      totalBiaya,
      status: "Selesai"
    };

    await docRef.update({
      jamKeluar: Number(jamKeluar),
      durasi,
      totalBiaya,
      status: "Selesai"
    });

    res.status(200).json({
      pesan: "Kendaraan keluar, pembayaran berhasil dihitung",
      struk
    });
  } catch (error) {
    res.status(500).json({ pesan: "Gagal memproses kendaraan keluar", error: error.message });
  }
};

// 8. HAPUS DATA
export const hapusParkir = async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const docRef = parkirCollection.doc(String(id));
    const doc = await docRef.get();

    if (!doc.exists) {
      return res.status(404).json({ pesan: "Data tidak ditemukan, gagal menghapus" });
    }

    const dataTerhapus = { ...doc.data(), id };
    await docRef.delete();

    res.status(200).json({
      pesan: "Data parkir berhasil dihapus",
      dataDihapus: dataTerhapus
    });
  } catch (error) {
    res.status(500).json({ pesan: "Gagal menghapus data", error: error.message });
  }
};