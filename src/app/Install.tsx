import { Monitor, Smartphone } from 'lucide-react'

export function Install() {
  return <section className="panel install">
    <h1>Pasang Temu</h1>
    <p className="muted">Tambahkan ikon agar Temu mudah dibuka. Kamu tetap bisa menggunakan tautan biasa. Absen perlu koneksi internet.</p>
    <h2><Smartphone /> Android</h2>
    <p>Buka menu ⋮ di Chrome, pilih Tambahkan ke layar utama, lalu konfirmasi.</p>
    <h2><Smartphone /> iPhone</h2>
    <p>Di Safari, pilih Bagikan, lalu Tambah ke Layar Utama. Ketuk Tambah.</p>
    <h2><Monitor /> Komputer</h2>
    <p>Di Chrome atau Edge, pilih ikon instalasi di bilah alamat jika tersedia, lalu konfirmasi.</p>
  </section>
}
