import {Card,CardContent} from '../../components/ui/card'
import {displayText,rp} from '../../app/displayText'
import {useRef,useState} from 'react'
import {createPortal,flushSync} from 'react-dom'
import type {Props} from '../account/account'
import {usePrivateBoard} from '../account/usePrivateBoard'
import {summarize,workbook,type Data} from './report'
import '../payroll/components.css'
import './reports.css'

type Rows=(string|number)[][]
const number=(n:number)=>n.toLocaleString('id-ID',{maximumFractionDigits:2})
function table(d:Data,site:string,job:string,status:string){
  const r=summarize(d,site,job,status)
  const rows:Rows=[['Outlet','Orang','Sesi','Hadir','Terlambat',...(d.slips?['Gaji bulanan bersih','Harian','Gaji bersih','Kas keluar bersih','Sisa utang']:[])]]
  for(const o of r.outlets)rows.push([o.name,o.people,o.sessions,o.present,o.late,...(d.slips?[o.fixed!,o.variable!,o.net!,o.paid!,o.balance!]:[])])
  if(r.proofs)rows.push([],['Nama','Outlet','Versi','Kas','Tanda tangan','Konfirmasi'],...r.proofs)
  rows.push([],['Nama','Jabatan','Sesi','Hadir','Terlambat'])
  const people=new Map<string,{name:string,job:string,count:number,present:number,late:number}>()
  for(const s of r.sessions){
    const employee=people.get(s.person)??{name:s.name,job:s.job,count:0,present:0,late:0}
    employee.count++
    if(s.status==='Hadir'){employee.present++;if(s.late)employee.late++}
    people.set(s.person,employee)
  }
  for(const p of people.values())rows.push([p.name,p.job,p.count,p.present,p.late])
  rows.push([],['Tanggal','Nama','Jabatan','Outlet','Mulai','Status'])
  for(const s of r.sessions)rows.push([s.day,s.name,s.job,d.sites.find(o=>o.id===s.site)?.name??'',
    new Date(s.start).toLocaleTimeString('id-ID',{timeZone:s.zone,hour:'2-digit',minute:'2-digit'}),s.late&&s.status==='Hadir'?'Hadir terlambat':displayText(s.status)])
  return rows
}
function Grid({rows}:{rows:Rows}){
  return <table><tbody>{rows.map((row,i)=><tr key={i}>{row.map((x,j)=>
    !i||!rows[i-1].length?<th scope="col" key={j}>{x}</th>:<td key={j}>{typeof x==='number'?number(x):x}</td>)}</tr>)}</tbody></table>
}
export default function Reports({client,today}:Pick<Props,'client'>&{today:string}){
  const [period,month]=useState(today.slice(0,7))
  const [site,outlet]=useState('')
  const [job,position]=useState('')
  const [status,filter]=useState('')
  const [paper,print]=useState<Rows>()
  const [error,warn]=useState(false)
  const [busy,lock]=useState(false)
  const root=useRef<HTMLDivElement>(null)
  const args={month_start:period+'-01',site:site||null}
  const {data,refresh}=usePrivateBoard<Data>(client,'period_report',args)
  const r=data&&summarize(data,site,job,status)
  async function download(pdf:boolean){
    lock(true);warn(false)
    try{
      const response=await client.rpc('period_report',args)
      if(response.error||!root.current||document.hidden)throw Error()
      const rows:Rows=[['Temu',period,job||'Semua jabatan',status||'Semua status'],[],...table(response.data,site,job,status)]
      if(pdf){
        flushSync(()=>print(rows))
        window.print()
      }else{
        const a=document.createElement('a')
        a.href=URL.createObjectURL(new Blob([workbook(rows)],{type:'application/vnd.ms-excel'}))
        a.download='Temu-'+period+'.xml';a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),1500)
      }
    }catch{refresh();warn(true)}
    finally{print(undefined);lock(false)}
  }
  return <div ref={root} className="account payroll reports">
    <h1>Laporan bulanan</h1>
    <fieldset disabled={busy}>
      <label>Periode<input type="month" value={period} min="2000-01" max="2099-12" onChange={e=>{
        if(e.target.value&&e.target.validity.valid){month(e.target.value);position('');filter('')}
      }}/></label>
      <button className="plain" onClick={()=>{outlet('');position('');filter('');refresh()}}>Muat ulang semua</button>
      {data&&r?<>
        <label>Outlet<select value={site} onChange={e=>{outlet(e.target.value);position('')}}>
          <option value="">Semua outlet saya</option>
          {data.sites.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
        <label>Jabatan<select value={job} onChange={e=>position(e.target.value)}><option value="">Semua jabatan</option>
          {[...new Set([...data.sessions.map(s=>s.job),...data.slips?.map(s=>s.employee.job)??[]])].map(j=><option key={j}>{j}</option>)}</select></label>
        <label>Status sesi<select value={status} onChange={e=>filter(e.target.value)}><option value="">Semua status</option>
          {['Hadir','Terlambat','QR diterima','Periksa','Belum absen','Dikecualikan','Split final 0,5','Alfa'].map(x=><option key={x} value={x}>{displayText(x)}</option>)}</select></label>
        <Card className="account">
          <CardContent className="report-metrics">
            <div><strong>{r.people}</strong>Karyawan</div>
            <div><strong>{r.sessions.length}</strong>Sesi</div>
            <div><strong>{r.present}</strong>Hadir</div>
            <div><strong>{r.late}</strong>Terlambat</div>
          </CardContent>
          <small>Sesi terlambat termasuk dalam jumlah hadir.</small>
          {r.net!==undefined&&<><strong className="pay-total">Gaji bersih <span>{rp(r.net)}</span></strong>
            <small>Komponen bulanan mengikuti outlet karyawan pada akhir bulan. Uang makan dan potongan harian mengikuti jadwal. Filter status menampilkan seluruh isi slip karyawan yang sesuai. Jika revisi masih terbuka, laporan memakai versi terakhir yang terkunci.</small>
            <a href="/profil/kas">Periksa kas dan versi slip</a><a href="/profil/pinjaman">Lihat jurnal pinjaman</a></>}
          <a href="/profil/kehadiran">Buka kehadiran tim</a>
          <button className="plain" onClick={()=>download(false)}>Ekspor Excel (XML)</button>
          <button className="primary" onClick={()=>download(true)}>Cetak atau simpan sebagai PDF</button>
        </Card>
        <small id="table-help">Geser tabel ke samping untuk melihat kolom lainnya.</small>
        <div className="report-scroll" tabIndex={0} role="region" aria-label="Rincian laporan" aria-describedby="table-help"><Grid rows={table(data,site,job,status)}/></div>
        {data.audit&&<details><summary>Riwayat perubahan seluruh usaha · {data.audit.length}</summary>
          {data.audit.map((l,i)=><p key={i}>{new Date(l.at).toLocaleString('id-ID')} · {l.actor} · {l.action} · {l.subject}</p>)}</details>}
      </>:data===null?<p role="alert">Akses dibatasi atau koneksi terputus.</p>:<p>Memuat laporan…</p>}
    </fieldset>
    {error&&<p role="alert">Periksa hak akses sebelum mengunduh.</p>}
    {paper&&createPortal(<div className="report-print"><Grid rows={paper}/></div>,document.body)}
  </div>
}
