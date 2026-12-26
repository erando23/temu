import { Calendar, Today, type Week } from '../features/schedule/Today'
import { lazy, Suspense } from 'react'
import { display } from '../features/schedule/pattern'
import { TeamRoute } from '../features/people/Directory'
import { CalendarCheck, ChevronRight, Leaf, Sunset } from 'lucide-react'
import { Profile } from '../features/account/Profile'
import type { ShellProps } from './Shell'
import { Install } from './Install'
import { ManagerHome } from './ManagerHome'
import { PersonalHistory } from '../features/attendance/PersonalHistory'

export const OutletScreen=lazy(()=>import('../features/attendance/OutletScreen').then(m=>({default:m.OutletScreen})))
const Requests=lazy(()=>import('../features/attendance/Requests'))
const Assessment=lazy(()=>import('../features/reviews/Assessment'))
const Health=lazy(()=>import('../features/payroll/Health'))
const Recovery=lazy(()=>import('../features/reporting/Recovery'))
const Reports=lazy(()=>import('../features/reporting/Reports'))
const Inbox=lazy(()=>import('../features/messages/Inbox'))
const Cash=lazy(()=>import('../features/payroll/Cash'))
const Components=lazy(()=>import('../features/payroll/Components'))
const Loans=lazy(()=>import('../features/finance/Loans'))
const Monthly=lazy(()=>import('../features/schedule/Monthly'))
const Rules=lazy(()=>import('../features/attendance/OutletScreen').then(m=>({default:m.Rules})))
const Team=lazy(()=>import('../features/attendance/Team').then(m=>({default:m.Team})))
const Recap=lazy(()=>import('../features/attendance/Recap'))
const Reconcile=lazy(()=>import('../features/import/Reconcile'))
const Approvals=lazy(()=>import('../features/schedule/Approvals').then(m=>({default:m.Approvals})))
const Roster=lazy(()=>import('../features/schedule/Roster').then(m=>({default:m.Roster})))

type PageProps = ShellProps & {
  url:URL,now:Date,hour:number,theme:'rimbun'|'senja',preference:string,choose:(value:string)=>void,
  snapshot:{week?:Week,failed:boolean,retry:()=>void}
}

export function Page({url,now,hour,timeZone,name,theme,management,owner,
  session,snapshot,preference,choose}:PageProps) {
  const today=now.toLocaleDateString('sv-SE',{timeZone})
  const scheduleProps={today,now,snapshot,session,client:session.client}
  const requestedDay=url.searchParams.get('tanggal')??''
  const initialDate=/^\d{4}-\d{2}-\d{2}$/.test(requestedDay) && Number.isFinite(Date.parse(requestedDay)) ? requestedDay : undefined
  const manages=['captain','admin','owner'].includes(session.account.role)
  const greeting = hour < 4 ? 'malam' : hour < 11 ? 'pagi' : hour < 15 ? 'siang' : hour < 18 ? 'sore' : 'malam'

  switch (url.pathname) {
    case '/':
    case '/hari-ini':
      if(manages){
        return <ManagerHome client={session.client} account={session.account} greeting={greeting}
          receiptCount={session.account.role==='captain'?snapshot.week?.receipts.length??0:0}>
          {session.account.role!=='owner'&&<Today {...scheduleProps} compact={session.account.role==='admin'}/>}
        </ManagerHome>
      }
      return <div className="employee-home">
        <div className="intro home-heading">
          <div>
            <h1>Selamat {greeting}{name ? ', ' + name : ''}</h1>
            <p className="muted">{display(today, {dateStyle:'full'})}</p>
          </div>
          <span className="season">{theme === 'rimbun' ? <><Leaf />Rimbun</> : <><Sunset />Senja</>}</span>
        </div>
        <div className="overview">
          <Today {...scheduleProps}/>
          <div className="personal-overview">
            <Calendar key={today} {...scheduleProps}/>
            {session.account.role==='employee'&&<a className="panel install-link schedule-request" href="/jadwal/izin"><CalendarCheck size={18} aria-hidden/>Izin, sakit, dan pulang awal<ChevronRight size={18} aria-hidden/></a>}
            <PersonalHistory key={today.slice(0,7)} {...session} today={today} week={snapshot.failed?undefined:snapshot.week}/>
          </div>
        </div>
      </div>
    case '/jadwal/riwayat':
    case '/profil/rekonsiliasi':
      if(url.pathname==='/profil/rekonsiliasi'&&['owner','admin'].includes(session.account.role))
        return <Suspense fallback={<p>Memuat rekap…</p>}><Recap {...session} url={url} initialDate={initialDate}/></Suspense>
      return (url.pathname==='/jadwal/riwayat'?!owner:manages)?
        <Suspense fallback={<p>Memuat bukti…</p>}><Reconcile {...session} url={url} today={today} initialDate={initialDate}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/kehadiran':
      return manages ? <Suspense fallback={<p>Memuat kehadiran…</p>}><Team {...session} now={now} initialFilter={url.searchParams.get('filter')} initialDate={initialDate} outlet={url.searchParams.get('outlet')}/></Suspense> : <h1>Akses dibatasi</h1>
    case '/profil/aturan-absensi':
      return ['owner','admin'].includes(session.account.role)?
        <Suspense fallback={<p>Memuat aturan…</p>}><Rules client={session.client} initialSite={url.searchParams.get("outlet")||session.account.outlet_id}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/tim':
    case '/profil/tim/detail':
    case '/profil/tim/edit':
    case '/profil/tim/baru':
    case '/profil/tim/pindah':
    case '/profil/tim/status':
    case '/profil/tim/akses':
      return <TeamRoute.Provider value={url}>{management ?? <h1>Akses dibatasi</h1>}</TeamRoute.Provider>
    case '/profil/pinjaman':
      return owner?<Suspense fallback={<p>Memuat pinjaman…</p>}><Loans client={session.client} today={today}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/cadangan':
      return owner?<Suspense fallback={<p>Memuat status…</p>}><Recovery client={session.client}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/pesan':
      return <Suspense fallback={<p>Memuat pesan…</p>}><Inbox {...session}/></Suspense>
    case '/profil/laporan':
      return manages?<Suspense fallback={<p>Memuat laporan…</p>}><Reports client={session.client} today={today}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/kas':
      return owner?<Suspense fallback={<p>Memuat kas…</p>}><Cash client={session.client} today={today}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/penutupan':
      return owner?<Suspense fallback={<p>Memuat slip…</p>}><Components {...session} today={today} closing/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/payroll':
      return owner||session.account.role==='admin'?<Suspense fallback={<p>Memuat komponen…</p>}><Components {...session} today={today}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/bonus-kesehatan':
      return owner?<Suspense fallback={<p>Memuat hari kerja…</p>}><Health client={session.client} today={today}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/profil/evaluasi':
      return <Suspense fallback={<p>Memuat evaluasi…</p>}><Assessment {...session} today={today} team={url.searchParams.has('tim')}/></Suspense>
    case '/jadwal/izin':
      return session.account.role==='purchasing'?<h1>Akses dibatasi</h1>:<Suspense fallback={<p>Memuat pengajuan…</p>}><Requests {...session} today={today}/></Suspense>
    case '/jadwal/bulanan':
      return owner||session.account.role==='admin'?<Suspense fallback={<p>Memuat jadwal…</p>}><Monthly {...session} today={today}/></Suspense>:<h1>Akses dibatasi</h1>
    case '/jadwal':
      if (owner) return <h1>Akses dibatasi</h1>
      return <>
        <div className="intro"><h1>Jadwal saya</h1>{manages&&<a href="/jadwal/tim">Jadwal tim</a>}</div>
        {session.account.role==='admin'&&<a href="/jadwal/bulanan">Atur jadwal bulanan</a>}
        <Today {...scheduleProps} schedule/>
        {session.account.role!=='purchasing'&&<a className="panel install-link schedule-request" href="/jadwal/izin"><CalendarCheck size={18} aria-hidden/>Izin, sakit, dan pulang awal<ChevronRight size={18} aria-hidden/></a>}
        <Calendar {...scheduleProps} schedule initialDate={initialDate}/>
      </>
    case '/profil/tim/outlet':
    case '/jadwal/jam':
    case '/jadwal/persetujuan':
      return ['owner','admin'].includes(session.account.role)?
        <Suspense fallback={<p>Memuat pengaturan…</p>}>
          {url.pathname!=='/jadwal/persetujuan'?<Roster {...session} settings initialSite={url.searchParams.get('outlet')}/>:<Approvals {...session} url={url} initialDate={initialDate}/>}
        </Suspense>:<h1>Akses dibatasi</h1>
    case '/jadwal/tim':
      return manages ? <Suspense fallback={<p>Memuat jadwal tim…</p>}><Roster {...session} initialDate={initialDate} initialSite={url.searchParams.get("outlet")}/></Suspense> : <h1>Akses dibatasi</h1>
    case '/profil':
      return <Profile session={session} preference={preference} choose={choose}>
        {session.account.role==='employee'&&management}
      </Profile>
    case '/profil/pasang':
      return <><a href="/profil">← Profil</a><Install /></>
    default:
      return <><h1>Halaman tidak ditemukan</h1><a href="/">Kembali ke Beranda</a></>
  }
}
