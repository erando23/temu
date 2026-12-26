import { Monitor, Smartphone } from 'lucide-react'

export function Install() {
  return <section className="panel install">
    <h1>Pasang Temu</h1>
    <p className="muted">Tambahkan ikon agar Temu mudah dibuka. Anda tetap dapat memakai tautan biasa. Anda perlu koneksi internet untuk absen.</p>
    <h2><Smartphone /> Android</h2>
    <p>Buka menu ⋮ di Chrome. Pilih “Tambahkan ke layar utama”. Konfirmasikan pilihan Anda.</p>
    <h2><Smartphone /> iPhone</h2>
    <p>Di Safari, pilih “Bagikan”. Pilih “Tambah ke Layar Utama”. Ketuk “Tambah”.</p>
    <h2><Monitor /> Komputer</h2>
    <p>Di Chrome atau Edge, pilih ikon instalasi di bilah alamat jika tersedia. Konfirmasikan pilihan Anda.</p>
  </section>
}
