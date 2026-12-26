// Keep database values and saved payslip labels intact. Only format system text.
const labels = new Map([
  ['Resign', 'Mengundurkan diri'],
  ['Tanggal telah berlalu', 'Tanggal sudah lewat'],
  ['Resign berlaku hari ini', 'Pengunduran diri berlaku hari ini'],
  ['Aktif - pindah terjadwal', 'Aktif · Perpindahan terjadwal'],
  ['Jam bentrok dengan jadwal hari lain.', 'Jam sesi bertabrakan dengan jadwal hari lain.'],
  ['Jam sesi kosong atau bentrok.', 'Jam sesi belum diisi atau bertabrakan.'],
  ['Tuliskan alasan perubahan setelah mulai.', 'Tulis alasan perubahan setelah sesi dimulai.'],
  ['Pilih draf dalam satu pekan mulai Senin.', 'Pilih draf untuk satu pekan yang dimulai pada Senin.'],
  ['Buat kode layar terlebih dahulu.', 'Buat kode layar dulu.'],
  ['Sudah ada bukti kehadiran. Tuliskan alasan perubahan.', 'Sudah ada bukti kehadiran. Tulis alasan perubahan.'],
  ['Zona waktu outlet berubah. Buat ulang draf dengan waktu setempat.', 'Zona waktu outlet berubah. Buat ulang draf sesuai waktu setempat.'],
  ['Jam shift berbeda dari aturan saat ini. Muat ulang dan pilih kembali jenis shift.', 'Jam shift tidak sesuai dengan aturan terbaru. Muat ulang jadwal. Pilih kembali jenis shift.'],
  ['Tuliskan alasan penolakan.', 'Tulis alasan penolakan.'],
  ['Gunakan jam 00.00 sampai 24.00.', 'Masukkan waktu antara 00.00 dan 24.00.'],
  ['Jam sesi kosong atau bertabrakan.', 'Jam sesi belum diisi atau bertabrakan.'],
  ['Periksa nama, zona waktu dan jam operasional outlet.', 'Periksa nama, zona waktu, dan jam operasional outlet.'],
  ['Jam shift berubah atau belum diatur. Muat ulang dan pilih shift kembali.', 'Jam shift berubah atau belum diatur. Muat ulang jadwal. Pilih kembali shift.'],
  ['Jadwal berubah. Muat ulang.', 'Jadwal berubah. Muat ulang jadwal.'],
  ['Izin 0,5', 'Izin 0,5 hari'],
  ['Pulang awal 0,5', 'Pulang awal 0,5 hari'],
  ['Hari dengan izin yang sudah disahkan tidak dapat diganti.', 'Anda tidak dapat mengubah hari yang izinnya sudah disahkan.'],
  ['Split final 0,5', 'Split disahkan · 0,5 hari'],
  ['Penyesuaian Owner', 'Penyesuaian oleh Owner'],
  ['Transport', 'Transportasi'],
  ['Bonus performa', 'Bonus kinerja'],
  ['Bersiap masuk', 'Bersiap untuk masuk kerja'],
  ['Toleransi berakhir · Belum absen', 'Batas toleransi sudah lewat · Belum absen'],
  ['Jadwal terbit atau berubah', 'Jadwal terbit atau diperbarui'],
  ['Sesi kedua Split', 'Sesi kedua shift Split'],
  ['BPJS karyawan', 'Iuran BPJS karyawan'],
  ['BPJS pemberi kerja', 'Iuran BPJS pemberi kerja'],
])

export function displayText(value:string) {
  return labels.get(value) ?? value
}

export function rp(amount:number) {
  return (amount<0?'−':'')+'Rp\u00a0'+Math.abs(amount).toLocaleString('id-ID',{maximumFractionDigits:2})
}
