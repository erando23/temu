# Temu

Fondasi PWA absensi dan payroll untuk pengujian lokal dengan data fiktif. Tahap ini menyediakan autentikasi, pengelolaan tim, aktivasi akun, dan pendaftaran peramban. Perekaman absen dan perhitungan gaji belum tersedia.

## Membuka kembali proyek yang sudah disiapkan

Nyalakan Docker Desktop, lalu jalankan perintah berikut dari folder proyek di PowerShell. Gunakan jaringan tepercaya dan pertahankan `.env.local`. Tidak perlu mengulangi migrasi atau mengubah berkas untuk penggunaan harian.

```powershell
npm.cmd run supabase -- start --network-id temu-local-only -x realtime,imgproxy,mailpit,postgres-meta,studio,logflare,vector,supavisor
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Buka [Temu](http://127.0.0.1:5173). Saat selesai, tekan Ctrl+C lalu jalankan `npm.cmd run supabase -- stop` agar layanan berhenti dan data lokal tetap tersimpan.

## Penyiapan awal di Windows PowerShell

Gunakan Node.js 24, npm, Docker Desktop dengan kontainer Linux dan Chrome. Jalankan dari akar repositori. Nama folder boleh mengandung tanda &. Gunakan npm.cmd dari PowerShell.

**Hanya untuk pengembangan di komputer dan jaringan tepercaya.** Gunakan data dan berkas fiktif. Periksa port Docker dengan `docker ps`. Docker Desktop dapat tetap mendengarkan di semua antarmuka meski memakai opsi jaringan di bawah. Jangan mengekspos perangkat ini ke jaringan publik. Hentikan layanan saat selesai. Lihat [panduan pengembangan lokal Supabase](https://supabase.com/docs/guides/local-development).

```powershell
npm.cmd ci
# Buat sekali bila jaringan belum ada.
docker network create -o 'com.docker.network.bridge.host_binding_ipv4=127.0.0.1' temu-local-only
npm.cmd run supabase -- start --network-id temu-local-only -x realtime,imgproxy,mailpit,postgres-meta,studio,logflare,vector,supavisor
npm.cmd run supabase -- migration up --local
docker ps
```

Stack lokal kosong menjalankan migrasi dan seed otomatis. Pada stack T02 yang sudah berisi akun fiktif awal, terapkan migrasi lalu jalankan **hanya** blok setelah komentar `-- Tia starts` di akhir `supabase/seed.sql` sekali. Jangan mengulang seed atau mereset proyek bersama. Simpan keluaran status CLI secara privat.

Untuk menyiapkan `.env.local` baru, ambil hanya URL dan publishable key. Jangan menyalin seluruh keluaran status. Semua nilai VITE_ dapat dibaca pengguna aplikasi.

```powershell
$s = node node_modules/supabase/dist/supabase.js status -o json | ConvertFrom-Json
if ($s.API_URL -ne 'http://127.0.0.1:55321' -or $s.PUBLISHABLE_KEY -notlike 'sb_publishable_*') { throw 'Periksa stack Temu lokal.' }
"VITE_SUPABASE_URL=$($s.API_URL)`nVITE_SUPABASE_KEY=$($s.PUBLISHABLE_KEY)" | Set-Content -Encoding ascii .env.local
Remove-Variable s
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Buka [Temu lokal](http://127.0.0.1:5173). Gunakan asal web yang sama setiap kali kembali, termasuk host dan port. Pendaftaran melekat pada penyimpanan peramban. Proyek ini memakai alias internal untuk autentikasi nomor HP dan sandi tanpa SMS.

| Akun fiktif | Nomor HP | Kondisi awal |
| --- | --- | --- |
| Rani | 080000000002 | Profil lengkap, daftarkan peramban pertama |
| Bayu | 080000000003 | Captain |
| Wulan | 080000000004 | Admin |
| Dian | 080000000005 | Owner tanpa kewajiban absen |
| Tia | 080000000006 | Ganti sandi, isi data, unggah contoh perjanjian, daftarkan peramban |

Sandi awal lokal semua akun adalah `TemuUji!2026`. Sandi Tia berubah setelah aktivasi. Untuk memeriksa persetujuan, masuk sebagai Admin di profil peramban lain dan pilih Karyawan → nama karyawan. Admin memilih dokumen wajib di sana. Setiap perubahan profil atau pergantian peramban memerlukan persetujuan. Captain dan Admin dapat membuka tim langsung serta mendaftarkan peramban absen lewat Profil. Bantuan lupa sandi mengarahkan ke verifikasi manual dengan Admin. Belum tersedia penerbitan ulang sandi di aplikasi.

## Pengujian

Biarkan Supabase lokal berjalan. Playwright menyiapkan bisnis dan akun sementara melalui psql dalam Docker lalu membersihkannya. Proses pengujian Node memakai kunci server lokal hanya untuk menghapus berkas uji privat. Port 4173 harus kosong.

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
npm.cmd run supabase -- test db --network-id temu-local-only
npm.cmd run test:e2e
```

Untuk memakai Chromium bawaan Playwright sebagai pengganti Chrome Windows, jalankan `node node_modules/@playwright/test/cli.js install chromium` lalu `$env:PW_BROWSER='chromium'` sebelum pengujian. Setelah selesai hentikan Vite dengan Ctrl+C lalu jalankan `npm.cmd run supabase -- stop` untuk menghentikan stack dan mempertahankan data lokal.
