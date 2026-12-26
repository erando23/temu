import { useEffect, useState, type ReactNode } from 'react'
import { CalendarDays, House, UserRound } from 'lucide-react'
import { employeeTabs, tabs, navigate } from './navigation'
import {DeviceAlerts} from '../features/messages/DeviceAlerts'
import { Page } from './routes'
import type { Props } from '../features/account/account'
import { useWeek } from '../features/schedule/Today'
import { monday } from '../features/schedule/pattern'
import { localDay, themeAt } from '../features/schedule/session'

export type ShellProps = {
  owner?: boolean
  name?: string
  timeZone: string
  session: Props
  management?: ReactNode
}

const symbols = [House, CalendarDays, UserRound]
const teamTitles:Record<string,string>={
  '/jadwal/tim':'Jadwal tim','/profil/kehadiran':'Kehadiran tim',
  '/profil/tim':'Karyawan','/profil/rekonsiliasi':'Koreksi jam'
}

export function Brand() {
  return <span className="brand"><img src="/temu.svg" width="36" height="36" alt="" />Temu</span>
}

export function Shell(props: ShellProps) {
  const [url, setUrl] = useState(() => new URL(location.href))
  const captain=props.session.account.role==='captain'
  const titles=employeeTabs()
  if(captain) titles[1]='Jadwal saya'
  const [now, setNow] = useState(() => new Date())
  const zone = props.timeZone
  const hour = Number(now.toLocaleString('en-GB', {timeZone:zone, hour:'2-digit', hourCycle:'h23'}))
  const preferenceKey='temu.theme.'+props.session.account.id
  const [preference,setPreference]=useState(()=>localStorage.getItem(preferenceKey)??'')
  function choose(value:string) {
    localStorage.setItem(preferenceKey,value)
    setPreference(value)
  }
  const snapshot=useWeek(props.session.client,props.owner?null:monday(localDay(now,zone)))
  const automatic=themeAt(snapshot.week?.days.flatMap(d=>d.sessions)??[],now.toISOString(),snapshot.week?.openMinutes??0,zone)
  const theme=(preference||automatic)==='Senja'?'senja':'rimbun'
  const teamPage=captain?teamTitles[url.pathname]:undefined
  const active=teamPage?undefined:tabs.find(tab=>tab.path===url.pathname||url.pathname.startsWith(tab.path+'/'))

  useEffect(() => {
    const open = () => {
      setUrl(new URL(location.href))
      window.scrollTo(0, 0)
    }
    const tick = window.setInterval(() => setNow(new Date()), 30000)
    window.addEventListener('popstate', open)
    return () => {
      clearInterval(tick)
      window.removeEventListener('popstate', open)
    }
  }, [])

  useEffect(() => {
    document.title = (teamPage ?? active?.title ?? 'Halaman tidak ditemukan') + ' · Temu'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'rimbun' ? '#075345' : '#71331e')
  }, [active, teamPage, theme])

  return <div className="temu" data-theme={theme}>
    <DeviceAlerts key={props.session.account.id} {...props.session}/>
    <header className="masthead">
      <div className="bar">
        <Brand />
        <nav aria-label="Navigasi utama" className={props.owner?"owner-tabs":undefined}>
          {tabs.map((tab, index) => {
            if (props.owner && tab.path!=='/hari-ini' && tab.path!=='/profil') return null
            const Icon = symbols[index]
            return <a key={tab.path} href={tab.path}
              aria-current={active === tab ? 'page' : undefined}
              onClick={event => {
                if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
                event.preventDefault()
                navigate(tab.path)
              }}>
              <Icon aria-hidden size={21} /><span>{titles[index]}</span>
            </a>
          })}
        </nav>
        <time className="clock">{now.toLocaleTimeString('id-ID', {timeZone:zone, hour:'2-digit', minute:'2-digit', hourCycle:'h23', timeZoneName:'short'})}</time>
      </div>
    </header>
    <main className="workspace">
      <Page key={url.href} {...props} url={url} now={now} hour={hour} theme={theme} snapshot={snapshot} preference={preference} choose={choose} />
    </main>
  </div>
}
