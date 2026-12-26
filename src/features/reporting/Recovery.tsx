import type {Props} from '../account/account'
import {usePrivateBoard} from '../account/usePrivateBoard'
const labels={daily:'Cadangan harian',before_lock:'Sebelum penguncian',drill:'Latihan pemulihan dengan data uji'}
type Status={mfa:boolean,checks:{kind:keyof typeof labels,checked:string,success:boolean,objects:number}[]}
export default function Recovery({client}:Pick<Props,'client'>){
  const {data,refresh}=usePrivateBoard<Status>(client,'recovery_status',{})
  return <div className="account"><h1>Status cadangan</h1>
    <p>Latihan lokal hanya memeriksa data uji. Sebelum mengunci periode, pastikan cadangan data usaha tersedia.</p>
    <button className="plain" onClick={refresh}>Muat ulang status</button>
    {data?<><p>Verifikasi dua langkah untuk sesi ini · {data.mfa?'Terverifikasi':'Belum terverifikasi'}</p>
      {Object.entries(labels).map(([kind,label])=>{
        const x=data.checks.find(c=>c.kind===kind)
        return <section key={kind} className="panel account"><h2>{label}</h2>
          {x?<><strong>{x.success?'Berhasil':'Gagal'}{kind==='daily'&&Date.now()-Date.parse(x.checked)>86400000?' · Lebih dari 24 jam':''}</strong>
            <p>{new Date(x.checked).toLocaleString('id-ID')} · {x.objects} berkas</p></>:<p>Belum ada bukti</p>}</section>
      })}</>:data===null?<p role="alert">Periksa akses dan koneksi.</p>:<p>Memuat status…</p>}
  </div>
}
