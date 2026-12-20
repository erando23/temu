import { expect, it } from 'vitest'
import { sessionAt, themeAt, type Session } from '../src/features/schedule/session'

const zone = 'Asia/Jakarta'
const day = '2027-01-14'
const at = (time:string)=>day+'T'+time+':00+07:00'
const morning: Session = {
  id:'pagi', employeeId:'rani', outletId:'melati', workDate:day, zone, version:1,
  start:at('08:00'), end:at('12:00'), theme:'Rimbun',
}
const split:Session[]=[morning,{...morning,id:'sore',start:at('16:00'),end:at('20:00'),theme:'Senja'}]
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
