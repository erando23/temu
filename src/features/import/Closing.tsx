import { useAction, type Props } from '../account/account'
import type { Month } from './Reconcile'

export default function Closing({data,month,client,account,reload}:Pick<Props,'client'|'account'|'reload'>&{data:Month,month:string}) {
  const {busy,error,run}=useAction()
  const active=data.sessions.filter(s=>!s.retired)
  const people=new Map([...active,...data.locks].map(s=>[s.employeeId,s.name]))
  const closed=month<new Date(data.now).toLocaleDateString('sv-SE',{timeZone:'Asia/Jakarta'}).slice(0,7)
  return <section className="panel team account">
    <h2>Penutupan absensi</h2>
    <p>Simulasi ini mencakup setiap karyawan di semua outlet. Simulasi tidak menghitung atau membayar gaji.</p>
    <p>{closed?'Periksa impor terakhir, sesi yang diganti, dan koreksi sebelum mengunci simulasi.':'Tunggu hingga bulan berakhir dan sesi terakhir selesai, termasuk sesi yang melewati tengah malam.'}</p>
    {Array.from(people,([person,name])=>{
      const rows=active.filter(s=>s.employeeId===person)
      const held=rows.filter(s=>!s.covered || s.status!=='verified' || Date.parse(s.end)>Date.parse(data.now))
      const lock=data.locks.find(l=>l.employeeId===person)
      return <article className="account review" key={person}>
        <strong>{name}</strong>
        {lock?<p>Simulasi terkunci{lock.changed?' · Bukti berubah. Tinjau revisi bersama Owner. Versi terkunci tidak berubah.':''}</p>:<>
          <p>{held.length} dari {rows.length} sesi di outlet ini masih perlu ditangani.</p>
          {account.role==='owner'&&<button className="primary" disabled={busy||!!held.length||!closed}
            onClick={()=>run(async()=>{
              const {error}=await client.rpc('lock_attendance',{person,month_start:month+'-01'})
              if (error) throw 'Simulasi belum dapat dikunci. Periksa cakupan impor dan keputusan di semua outlet. Muat ulang data.'
              reload()
            })}>Kunci simulasi {name}</button>}
        </>}
      </article>
    })}
    {error&&<p role="alert">{error}</p>}
  </section>
}
