import { useEffect, useState, type ReactNode } from 'react'
import { CalendarDays, CalendarCheck, Check, ChevronDown, ChevronRight, ClipboardCheck, Clock3,
  Banknote, BookOpenCheck, CalendarRange, ChartColumn, DatabaseBackup, HeartPulse, Landmark, Wallet, KeyRound, QrCode, RefreshCw, Settings2, Store, UsersRound, X } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/card'
import { Landscape } from './Landscape'
import type { Props } from '../features/account/account'
import type { Rights } from '../features/access/Roles'
import { ScheduleDialog } from '../features/schedule/ScheduleDialog'
import { display, monday, offset, timeText } from '../features/schedule/pattern'
import './manager-home.css'

type Summary={
  id:string,name:string,zone:string,day:string,rights:Rights,
  weekComplete:boolean,appealDay:string|null,absent:number,scheduled:number,present:number,missing:number,review:number,late:number,
  published:number,drafts:number,pending:number,earliest:string|null,accounts:number
}
type Overview={asOf:string,sites:Summary[]}
const zones:Record<string,string>={'Asia/Jakarta':'WIB','Asia/Makassar':'WITA','Asia/Jayapura':'WIT'}

export function ManagerHome({client,account,greeting,children,receiptCount}:Pick<Props,'client'|'account'>&{
  greeting:string,children?:ReactNode,receiptCount:number
}){
  const captain=account.role==='captain'
  const [payInput,allowInput]=useState(false)
  useEffect(()=>{
    if(account.role!=='admin')return
    let live=true
    void client.rpc('can_input_pay').then(({data})=>{if(live)allowInput(data===true)})
    return ()=>{live=false}
  },[account.id,account.role,client])
  const key='temu.home.outlet.'+account.id
  const [selected,select]=useState(()=>captain||typeof window==='undefined'?account.outlet_id:sessionStorage.getItem(key)||account.outlet_id)
  const [picker,open]=useState(false)
  const [queue,setQueue]=useState<{name:string,site:string,outlet:string,day:string,incident:boolean}[]>([])
  const [overview,setOverview]=useState<Overview>()
  const [failed,fail]=useState(false)
  const [busy,load]=useState(true)
  const [version,refresh]=useState(0)
  useEffect(()=>{
    let stopped=false
    let pending=false
    async function update(){
      if(pending||document.hidden) return
      pending=true
      load(true)
      const {data,error,status}=await client.rpc(captain?'captain_home':'manager_home')
      if(!captain&&!error){
        const requests=await client.rpc('attendance_queue')
        if(!stopped&&!requests.error) setQueue(requests.data)
      }
      pending=false
      if(stopped) return
      load(false)
      fail(!!error||!data)
      if(!error&&data) setOverview(data)
      else if(status!==0&&status<500) setOverview(undefined)
    }
    void update()
    const timer=setInterval(update,60000)
    document.addEventListener('visibilitychange',update)
    window.addEventListener('online',update)
    return ()=>{
      stopped=true
      clearInterval(timer)
      document.removeEventListener('visibilitychange',update)
      window.removeEventListener('online',update)
    }
  },[client,version,captain,receiptCount])
  const sites=overview?.sites??[]
  const site=sites.find(s=>s.id===selected)??sites.find(s=>s.id===account.outlet_id)??sites[0]
  const elsewhere=captain?0:sites.reduce((n,s)=>s.id===site?.id?n:n+s.pending+s.accounts,0)
  return <div className={captain?'manager-home captain-home':'manager-home'}>
    <div className="home-top">
      <div className="intro home-heading">
        <div>
          <h1>Selamat {greeting}, {account.name}</h1>
          {site&&overview&&<p className="muted">{display(site.day,{weekday:'long',day:'numeric',month:'short'})} · Diperbarui {timeText(overview.asOf,site.zone)} {zones[site.zone]}</p>}
        </div>
        <button className="plain" disabled={busy} aria-label="Muat ulang beranda" onClick={()=>refresh(v=>v+1)}>
          <RefreshCw size={18} aria-hidden/>
        </button>
      </div>
      {!captain&&site&&
        <button className="panel outlet-switch" aria-haspopup="dialog" onClick={()=>open(true)}>
          <Store aria-hidden size={19}/><strong>{site.name}
            {elsewhere>0&&<small>{elsewhere} menunggu di outlet lain</small>}
          </strong><ChevronDown aria-hidden size={18}/>
        </button>
      }
    </div>
    {!captain&&children}
    {failed&&<p className="home-warning" role="alert">{site?'Gagal memperbarui data. Angka di bawah berasal dari data terakhir.':'Ringkasan belum tersedia. Periksa koneksi dan akses.'}
      <button className="plain" disabled={busy} onClick={()=>refresh(v=>v+1)}>Coba lagi</button>
    </p>}
    {!failed&&!site&&<p role="status">{busy?'Memuat ringkasan…':'Belum ada outlet.'}</p>}
    {!!queue.length&&<details className="panel home-more">
      <summary>Periksa absensi ({queue.length})</summary>
      {queue.map((q,i)=><a key={i} href={'/profil/'+(q.incident?'kehadiran':'rekonsiliasi')+'?outlet='+q.site+'&tanggal='+q.day}>
        {q.name} · {q.outlet} · {display(q.day,{dateStyle:'medium'})}
      </a>)}
    </details>}
    {captain?<div className="home-grid">{children}<CaptainTeam site={site}/></div>:site&&<>
      <SiteOverview key={site.id} site={site}/>
      {picker&&<ScheduleDialog close={()=>open(false)}>
        <div className="account home-picker">
          <div className="intro"><h2 id="sheet-title">Pilih outlet</h2>
            <button className="plain" aria-label="Tutup" onClick={()=>open(false)}><X/></button>
          </div>
          {sites.map(s=><button key={s.id} aria-pressed={s.id===site.id} onClick={()=>{
            select(s.id)
            sessionStorage.setItem(key,s.id)
            open(false)
          }}>
            <span><strong>{s.name}</strong><small>{s.scheduled?s.present+' dari '+s.scheduled+' hadir':'Tidak ada sesi'} · {s.pending+s.accounts} menunggu{s.review>0&&' · '+s.review+' perlu diperiksa'}</small></span>
            {s.id===site.id&&<Check size={18} aria-hidden/>}
          </button>)}
        </div>
      </ScheduleDialog>}
    </>}
    <div className="home-groups">
      <Card className="home-tools">
        <CardHeader><CardTitle>Tim dan operasional</CardTitle></CardHeader>
        <CardContent>
          <a href="/jadwal/izin"><CalendarCheck aria-hidden/><span>Izin, sakit, dan pulang awal</span><ChevronRight aria-hidden/></a>
          <a href="/profil/evaluasi?tim"><BookOpenCheck aria-hidden/><span>Evaluasi tim dan SOP</span><ChevronRight aria-hidden/></a>
          <a href="/profil/laporan"><ChartColumn aria-hidden/><span>Laporan bulanan</span><ChevronRight aria-hidden/></a>
          {!captain&&<a href="/jadwal/bulanan"><CalendarRange aria-hidden/><span>Jadwal bulanan · Manager dan Purchasing</span><ChevronRight aria-hidden/></a>}
          {account.role==='owner'&&<a href="/profil/cadangan"><DatabaseBackup aria-hidden/><span>Status cadangan</span><ChevronRight aria-hidden/></a>}
          {account.role==='admin'&&payInput&&<a href="/profil/payroll"><Banknote aria-hidden/><span>Catat transaksi bulanan</span><ChevronRight aria-hidden/></a>}
        </CardContent>
      </Card>
      {account.role==='owner'&&<Card className="home-tools">
        <CardHeader><CardTitle>Gaji dan keuangan</CardTitle></CardHeader>
        <CardContent>
          <a href="/profil/payroll"><Banknote aria-hidden/><span>Simulasi gaji</span><ChevronRight aria-hidden/></a>
          <a href="/profil/kas"><Wallet aria-hidden/><span>Kas dan slip gaji</span><ChevronRight aria-hidden/></a>
          <a href="/profil/pinjaman"><Landmark aria-hidden/><span>Kasbon dan cicilan</span><ChevronRight aria-hidden/></a>
          <a href="/profil/penutupan"><CalendarDays aria-hidden/><span>Penutupan periode</span><ChevronRight aria-hidden/></a>
          <a href="/profil/bonus-kesehatan"><HeartPulse aria-hidden/><span>Hari kerja dan bonus kesehatan</span><ChevronRight aria-hidden/></a>
        </CardContent>
      </Card>}
    </div>
  </div>
}

function SessionCounts({site,attendance}:{site:Summary,attendance:string}){
  return <>
    {site.scheduled>0&&<progress aria-label="Kehadiran hari ini" max={site.scheduled} value={site.present}/>}
    <div className="session-counts">
      <a href={attendance+'&filter=missing'}><strong>{site.missing}</strong>Belum absen</a>
      <a href={attendance+'&filter=late'}><strong>{site.late}</strong>Terlambat</a>
      <a href={attendance+'&filter=review'} data-alert={site.review>0}><strong>{site.review}</strong>Periksa</a>
    </div>
    {site.absent>0&&<a className="absence-link" href={attendance+'&filter=absent'}>Tidak absen · {site.absent} sesi <ChevronRight size={16}/></a>}
    <small>Rincian per sesi · Split dihitung sebagai dua sesi</small>
  </>
}

function CaptainTeam({site}:{site?:Summary}){
  const date=site?'?tanggal='+site.day:''
  const attendance='/profil/kehadiran'+date
  return <>
    <Card className="home-attendance captain-attendance">
      <a className="intro" href={attendance}>
        <span>Kehadiran tim
          {site&&<small>{site.scheduled?<><strong>{site.present}</strong> dari {site.scheduled} orang hadir</>:'Belum ada sesi terjadwal'}</small>}
        </span>
        <ChevronRight size={19} aria-hidden/>
      </a>
      {site&&site.scheduled>0&&<SessionCounts site={site} attendance={attendance}/>}
    </Card>
    <Card className="home-tasks">
      <CardHeader><CardTitle>Jadwal dan sanggahan</CardTitle></CardHeader>
      {site?.appealDay&&<a href={'/profil/rekonsiliasi?tanggal='+site.appealDay}>
        <ClipboardCheck aria-hidden/><span>Sanggahan kehadiran<small>{display(site.appealDay)} · Tinjau jam masuk</small></span><ChevronRight aria-hidden/>
      </a>}
      <ScheduleLink site={site} query={date} readOnly={!!site&&!site.rights.planning}/>
    </Card>
  </>
}

function ScheduleLink({site,query,readOnly}:{site?:Summary,query:string,readOnly?:boolean}){
  const first=site&&monday(site.day)
  const done=site?.weekComplete
  const Icon=done?CalendarCheck:CalendarDays
  return <a href={'/jadwal/tim'+query} className={done?'week-done':undefined}>
    <Icon aria-hidden/>
    <span><strong>{done?'Jadwal tim pekan ini sudah lengkap':'Jadwal tim'}</strong>
      {first&&site&&<small>{display(first)} – {display(offset(first,6))} · {site.published} jadwal terbit</small>}
    </span>
    {site&&!done&&<span className="home-badge">{readOnly?'Hanya lihat':site.drafts?site.drafts+' draf':'Belum lengkap'}</span>}
    <ChevronRight aria-hidden/>
  </a>
}

function SiteOverview({site}:{site:Summary}){
  const query='?outlet='+site.id
  const day=query+'&tanggal='+site.day
  const attendance='/profil/kehadiran'+day
  const total=site.pending+site.accounts
  const accountsOnly=!site.rights.approval||(!site.pending&&!!site.accounts)
  const review='/jadwal/persetujuan'+query+(accountsOnly?'&tab=akun':'&tanggal='+(site.earliest||site.day))
  return <>
    <div className="home-grid">
      <Card className="home-attendance">
        <a className="home-landscape" href={attendance}>
          <Landscape/>
          <div className="intro"><h2>Kehadiran tim</h2><ChevronRight size={19} aria-hidden/></div>
          {site.scheduled?<p><strong>{site.present}</strong> dari {site.scheduled} orang hadir</p>:
            <p>Belum ada sesi terjadwal</p>}
        </a>
        <SessionCounts site={site} attendance={attendance}/>
      </Card>
      <Card className="home-tasks" role="region" aria-label="Jadwal dan persetujuan">
        <CardHeader><CardTitle>Jadwal dan persetujuan</CardTitle></CardHeader>
        <a href={review} className={site.pending?'pending-approval':undefined}>
          <ClipboardCheck aria-hidden/>
          <span><strong>{accountsOnly?'Persetujuan akun':'Setujui jadwal'}</strong>
            <small>{total?[
              site.pending>0&&site.pending+' jadwal',site.accounts>0&&site.accounts+' akun'
            ].filter(Boolean).join(' · '):'Tidak ada pengajuan yang menunggu keputusan'}</small>
          </span>
          {total>0&&<span className="home-badge" data-alert="true">{total}</span>}
          <ChevronRight aria-hidden/>
        </a>
        <ScheduleLink site={site} query={day}/>
      </Card>
    </div>
    <details className="panel home-more">
      <summary><Settings2 size={20} aria-hidden/>Kelola outlet<ChevronDown size={18} aria-hidden/></summary>
      <a href={'/profil/tim'+query}><UsersRound/>Karyawan</a>
      <a href={'/profil/rekonsiliasi'+day}><CalendarCheck/>Rekap absensi</a>
      {site.rights.hours&&<a href={'/jadwal/jam'+query}><Clock3/>Outlet dan jam shift</a>}
      {site.rights.attendance&&<a href={'/profil/aturan-absensi'+query}><QrCode/>Aturan absensi dan QR</a>}
      <a href={'/profil/tim/akses'+query}><KeyRound/>Hak akses</a>
    </details>
  </>
}
