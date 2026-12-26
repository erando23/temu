import {expect,it} from 'vitest'
import {displayText} from '../src/app/displayText'
import {summarize,workbook} from '../src/features/reporting/report'
const sites=[{id:'a',name:'A'},{id:'b',name:'B'}]
const sessions=sites.map(({id},i)=>({person:'1',site:id,job:'Kasir',name:'Rani',day:'2025-10-01',status:'Hadir',late:i===0,start:'',zone:''}))
it('label Split berubah tanpa mengubah nilai filter laporan',()=>{
  const half={...sessions[0],status:'Split final 0,5'}
  const result=summarize({sites,sessions:[...sessions,half]},'','','Split final 0,5')
  expect(result.sessions).toEqual([half])
  expect(displayText(half.status)).toBe('Split disahkan · 0,5 hari')
  expect(displayText('Hadir')).toBe('Hadir')
})
it('orang pindah tetap satu dan terlambat bagian dari hadir',()=>{
  const r=summarize({sites,sessions})
  expect(r).toMatchObject({people:1,present:2,late:1})
  expect(summarize({sites,sessions},'a','Kasir','Terlambat').sessions).toHaveLength(1)
  expect(summarize({sites,sessions},'b','Kasir','Terlambat').sessions).toHaveLength(0)
  expect(r).not.toHaveProperty('net')
})
it('hanya versi aktif, pembayaran versi lama tetap dihitung',()=>{
  const base={site:'b',person:'1',lastSite:'b',employee:{name:'Rani',job:'Kasir'},rates:{},days:[],joined:'2025-01-01',plan:{remaining:20},version:1,net:1000}
  const r=summarize({sites,sessions,slips:[{...base,current:false,events:[{amount:1000}]},{...base,current:true,version:2,net:2000,events:[]}]})
  expect(r.net).toBe(2000)
  expect(r.outlets.reduce((a,o)=>a+(o.net??0),0)).toBe(r.net)
  expect(r.outlets[1].paid).toBe(1000)
  const data={sites,sessions,slips:[{...base,site:'a',current:false,events:[{amount:1000}]},
    {...base,current:true,version:2,net:800,events:[{amount:-200}]}]}
  expect(summarize(data,'a').outlets[0]).toMatchObject({paid:1000,fixed:0})
  expect(summarize(data,'b').outlets[0]).toMatchObject({paid:-200,fixed:800})
  expect(summarize(data).proofs?.[0][3]).toBe('Lunas')
})
it('biaya makan tetap di outlet transaksi, gaji bulanan mengikuti outlet akhir',()=>{
  const slip={site:'a',person:'1',lastSite:'b',employee:{name:'Rani',job:'Kasir'},rates:{meal:15000,salary:3000000},
    days:[{employeeId:'1',outletId:'a',kind:'long' as const,joined:'2025-01-01',workDate:'2025-10-01',salary:3000000,mealRecipient:true,
      sessions:[{id:'x',status:'verified' as const,start:'2025-10-01T08:00Z',verifiedAt:'2025-10-01T08:00Z'}]}],
    joined:'2025-01-01',plan:{remaining:0},version:1,net:3015000,current:true,events:[]}
  const data={sites,sessions,slips:[slip]}
  expect(summarize(data,'a').net).toBe(15000)
  expect(summarize(data,'b').net).toBe(3000000)
  expect(summarize(data).net).toBe(3015000)
})
it('teks Excel tidak ditafsirkan sebagai rumus',()=>{
  expect(workbook([['=A1<&']])).toContain('ss:Type="String">=A1&lt;&amp;')
})
