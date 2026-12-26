import { useEffect, useState } from 'react'
import { Download, Share2 } from 'lucide-react'
import { makePng, type WeekTable } from './weekImage'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Team } from './Roster'
import type { Member } from './ShiftHours'
import { display, hours, offset, shiftName, weekdays } from './pattern'
import { ScheduleDialog } from './ScheduleDialog'
import { useAction } from '../account/account'

export function groupName(p:Member){
  if(p.captain) return 'Captain'
  if(/^(kasir|front runner)$/i.test(p.position.trim())) return 'Kasir / Front Runner'
  if(/kitchen|dapur/i.test(p.position)) return 'Kitchen'
  return p.position
}

export function grouped(staff:Member[]){
  const groups=new Map<string,Member[]>()
  for(const person of staff){
    const label=groupName(person)
    if(!groups.has(label)) groups.set(label,[])
    groups.get(label)!.push(person)
  }
  return [...groups].sort(([a],[b])=>a==='Captain'?-1:b==='Captain'?1:a.localeCompare(b,'id'))
}

function weekTable(team:Team,first:string,outlet:string){
  if(!team.required?.length||team.days.some(d=>d.status!=='published')) return
  const days=new Map(team.days.map(d=>[d.person+'|'+d.day,d]))
  if(team.required.some(key=>!days.has(key))) return
  const period=display(first)+' – '+display(offset(first,6),{dateStyle:'medium'})
  const lines=['*Jadwal '+outlet+'*',period+' · waktu setempat di outlet']
  const groups:WeekTable['groups']=[]
  const legend:WeekTable['legend']=new Map()
  for(const [title,people] of grouped(team.staff)){
    lines.push('','*'+title+'*')
    const rows=people.map(p=>{
      const shifts=weekdays.map((_,i)=>{
        const d=days.get(p.id+'|'+offset(first,i))
        if(!d) return '–'
        const label=shiftName(d)
        if(!d.sessions.length) return label==='Hari libur'?'Libur':label
        const times=d.sessions.map(hours).join(' & ')
        const detail=label+' '+times
        if(!legend.has(detail)){
          const name=label.replace('Shift ','').replace(' shift','')
          const variants=[...legend.keys()].filter(key=>key.startsWith(label+' ')).length
          legend.set(detail,{code:variants?name+' '+(variants+1):name,times})
        }
        return legend.get(detail)!.code
      })
      lines.push(p.name+' · '+shifts.join(' / '))
      return {name:p.name,shifts}
    })
    groups.push({title,rows})
  }
  lines.splice(2,0,weekdays.join(' / '),...[...legend].map(([detail,{code}])=>code+' = '+detail))
  return {outlet,first,period,groups,legend,message:lines.join('\n')}
}

export function weekMessage(team:Team,first:string,outlet:string){
  return weekTable(team,first,outlet)?.message??''
}

function Preview({table,close}:{table:WeekTable & {message:string},close:()=>void}){
  const [image,setImage]=useState<{file:File,url:string}>()
  const [warning,warn]=useState('')
  useEffect(()=>{
    let disposed=false,url=''
    makePng(table).then(file=>{
      if(disposed) return
      url=URL.createObjectURL(file)
      setImage({file,url})
    }).catch(()=>{if(!disposed) warn('Gagal membuat gambar. Coba lagi atau kirim jadwal sebagai teks.')})
    return ()=>{disposed=true;if(url) URL.revokeObjectURL(url)}
  },[table])
  const native=image&&typeof navigator.share==='function'&&navigator.canShare?.({files:[image.file]})
  async function share(file:File){
    try{await navigator.share({files:[file]})}
    catch(e){
      if(!(e instanceof Error&&e.name==='AbortError')) warn('Tidak dapat membagikan gambar langsung. Unduh PNG. Lampirkan di WhatsApp.')
    }
  }
  return <ScheduleDialog close={close}>
    <div className="account week-preview">
      <div className="intro"><h2 id="sheet-title">Pratinjau jadwal tim</h2>
        <button className="plain" onClick={close}>Batal</button></div>
      {image?<><a href={image.url} target="_blank" rel="noopener">
        <img src={image.url} alt={'Jadwal '+table.outlet+' · '+table.period+' · Buka ukuran penuh'}/>
      </a>
      <p>{native?'Pilih WhatsApp di menu berbagi. Pilih grup outlet.':'Unduh gambar. Lampirkan di grup WhatsApp outlet.'}</p>
      <div className="actions">
        {native&&<button className="primary" onClick={()=>share(image.file)}><Share2 size={17} aria-hidden/>Bagikan gambar</button>}
        <a className={native?'plain':'primary'} href={image.url} download={image.file.name}><Download size={17} aria-hidden/>Unduh PNG</a>
      </div></>:!warning&&<p role="status">Menyiapkan gambar…</p>}
      {warning&&<p role="alert">{warning}</p>}
      <details className="week-details">
        <summary>Kirim sebagai teks</summary>
        <p className="week-message">{table.message}</p>
        <a className="primary" target="_blank" rel="noopener noreferrer" href={'https://wa.me/?text='+encodeURIComponent(table.message)}>Buka WhatsApp</a>
      </details>
    </div>
  </ScheduleDialog>
}

export function ShareWeek({team,client,site,first,disabled,refresh}:{
  team:Team,client:SupabaseClient,site:{id:string,name:string},first:string,disabled:boolean,refresh:()=>void
}){
  const [table,setTable]=useState<ReturnType<typeof weekTable>>()
  const {run,busy,error}=useAction()
  const ready=!disabled&&!!weekMessage(team,first,site.name)
  function preview(){
    void run(async()=>{
      const {data,error}=await client.rpc('team_schedule',{site:site.id,first_day:first})
      if(error||!data) throw 'Gagal memeriksa jadwal. Muat ulang jadwal. Coba lagi.'
      const latest=weekTable(data,first,site.name)
      if(!latest){refresh();throw 'Jadwal berubah. Lengkapi jadwal setiap hari. Setujui semua hari sebelum membagikan jadwal.'}
      setTable(latest)
    })
  }
  return <div className="share-week">
    <button className="primary share-trigger" disabled={!ready||busy} onClick={preview}>
      <Share2 size={19} aria-hidden/>Bagikan jadwal
    </button>
    {!ready&&<small>Anda dapat membagikan jadwal setelah jadwal seluruh tim untuk pekan ini lengkap dan disetujui.</small>}
    {error&&<p role="alert">{error}</p>}
    {table&&ready&&<Preview table={table} close={()=>setTable(undefined)}/>}
  </div>
}
