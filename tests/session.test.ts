import { expect, it } from 'vitest'
import { copyWeek, type Team } from '../src/features/schedule/Roster'
import type { Day } from '../src/features/schedule/pattern'
import { weekMessage, groupName } from '../src/features/schedule/ShareWeek'
import { sessionAt, themeAt, type Session } from '../src/features/schedule/session'

const zone = 'Asia/Jakarta'
const day = '2027-01-14'
const at = (time:string)=>day+'T'+time+':00+07:00'
const morning: Session = {
  id:'pagi', employeeId:'rani', outletId:'melati', workDate:day, zone, version:1,
  start:at('08:00'), end:at('12:00'), theme:'Rimbun',
}
const split:Session[]=[morning,{...morning,id:'sore',start:at('16:00'),end:at('20:00'),theme:'Senja'}]
it('pesan WA memerlukan semua tanggal penempatan terbit dan tidak memuat alasan internal',()=>{
  const member={id:'rani',name:'Rani',position:'Kasir',captain:false,job:'kasir',kinds:[]}
  const item={id:'1',person:'rani',day,kind:'split',sessions:split,status:'published',version:1,zone,outlet:'Melati',
    author:'id-privat',review:false,ownerOnly:false,reason:'catatan privat'} as const
  const team:Team={staff:[member],production:false,rights:null,requests:[],declined:[],days:[item],
    templates:[],required:['rani|'+day,'rani|2027-01-15']}
  const message=()=>weekMessage(team,'2027-01-11','Melati')
  expect(message()).toBe('')
  team.days.push({...item,day:'2027-01-15',kind:'off',sessions:[]})
  expect(message()).toMatch(/Rani.*Split.*Libur/s)
  expect(message()).toContain('16.00')
  expect(message()).not.toContain('privat')
  team.days.push({...item,status:'draft'})
  expect(message()).toBe('')
  expect(groupName({...member,captain:true})).toBe('Captain')
  expect(groupName(member)).toBe(groupName({...member,position:'Front Runner'}))
  expect(groupName({...member,position:'Kitchen SPV'})).toBe('Kitchen')
})
it('salin dan rotasi hanya memakai jadwal terbit, jam terbaru dan sel kosong',()=>{
  const source:Day={id:'1',person:'rani',day,kind:'regular',sessions:[morning],status:'published',version:1,zone,outlet:'Melati'}
  const team:Team={staff:[{id:'rani',name:'Rani',position:'Kasir',job:'kasir',captain:false,kinds:['regular','off']}],
    production:false,rights:null,requests:[],declined:[],days:[],
    templates:[{job:'kasir',choice:'regular',slots:[{start:'09:00',end:'13:00',theme:'Rimbun'}]}]}
  const previous:Day[]=[source,{...source,day:'2027-01-15',status:'draft'},
    {...source,day:'2027-01-16',kind:'split',sessions:split},{...source,day:'2027-01-17',kind:'off',sessions:[]}]
  const copy=(scope='',shift=0)=>copyWeek(team,previous,'2027-01-18',scope,shift,'2027-01-17')
  expect(copy('job:Dapur')).toEqual([])
  expect(copy('person:rani',1).map(d=>d.day)).toEqual(['2027-01-22','2027-01-18'])
  expect(copy('job:Kasir')[0].sessions[0].start).toBe('09:00')
  team.days=[{...source,day:'2027-01-21',status:'draft',author:'admin',review:false,ownerOnly:false,reason:null}]
  expect(copy().map(d=>d.day)).toEqual(['2027-01-24'])
  expect(copyWeek(team,previous,'2027-01-18','',0,'2027-01-24')).toEqual([])
})
it('jendela sesi terbit tetap berlaku setelah pengaturan outlet berubah',()=>{
  expect(sessionAt([{...morning,openMinutes:30}],at('07:55'),0)?.id).toBe('pagi')
  expect(sessionAt([{...morning,openMinutes:0}],at('07:55'),30)).toBeNull()
})
it('jeda split',()=>expect(themeAt(split,at('15:30'),30,zone)).toBe('Senja'))
it('tema sebelumnya sampai jendela sesi berikutnya dibuka',()=>{
  expect(themeAt(split,at('15:29'),30,zone)).toBe('Rimbun')
  expect(sessionAt(split,at('15:29'),30)).toBeNull()
  expect(sessionAt([...split].reverse(),at('15:30'),30)?.id).toBe('sore')
  expect(sessionAt(split,at('20:00'),30)).toBeNull()
})
it('jam dapur dan prioritas sesi berjalan ketika jendela tumpang tindih',()=>{
  const dapur={...split[1],start:at('12:10')}
  expect(themeAt([dapur,morning],at('11:59'),30,zone)).toBe('Rimbun')
  expect(themeAt([dapur,morning],at('12:00'),30,zone)).toBe('Senja')
  expect(sessionAt([dapur],at('12:00'),5)).toBeNull()
})
it('long shift menggunakan tema sendiri sampai selesai',()=>{
  const long=[{...morning,end:at('18:00')}]
  expect(themeAt(long,at('17:30'),30,zone)).toBe('Rimbun')
  expect(themeAt(long,at('18:00'),30,zone)).toBe('Senja')
})
it('hari libur mengikuti jam outlet',()=>{
  expect(themeAt([],at('14:00'),30,zone)).toBe('Rimbun')
  expect(themeAt([],at('14:00'),30,'Asia/Makassar')).toBe('Senja')
})
it('lintas tahun tetap dihitung sebagai Desember dan tidak memengaruhi libur berikutnya',()=>{
  const night=[{...morning, workDate:'2026-12-31',theme:'Senja' as const,
    start:'2026-12-31T22:00:00+07:00',end:'2027-01-01T02:00:00+07:00'}]
  const now='2027-01-01T01:30:00+07:00'
  expect(sessionAt(night,now,30)?.workDate).toBe('2026-12-31')
  expect(themeAt(night,now,30,zone)).toBe('Senja')
  expect(themeAt(night,'2027-01-01T02:00:00+07:00',30,zone)).toBe('Rimbun')
})

import { slotsFor, type Template } from '../src/features/schedule/ShiftHours'
it('jam khusus jabatan didahulukan, lalu jam outlet, tanpa jam bawaan',()=>{
  const templates:Template[]=[
    {job:'',choice:'regular',slots:[{start:'07:00',end:'14:00',theme:'Rimbun'}]},
    {job:'kasir',choice:'regular',slots:[{start:'07:30',end:'14:30',theme:'Rimbun'}]},
  ]
  expect(slotsFor(templates,'kasir','regular')).toEqual(templates[1].slots)
  expect(slotsFor(templates,'captain','regular')).toEqual(templates[0].slots)
  expect(slotsFor(templates,'kasir','night')).toBeUndefined()
  expect(slotsFor([],'kasir','off')).toEqual([])
  expect(slotsFor([],'','long',true)).toEqual([{start:'08:30',end:'15:30',theme:'Rimbun'}])
})
