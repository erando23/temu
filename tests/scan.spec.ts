import type { Page } from '@playwright/test'
import { test, expect, login } from './fixtures/accounts'
import { clock, monday } from '../src/features/schedule/pattern'
import { localDay } from '../src/features/schedule/session'

const zone='Asia/Jakarta'
const location={latitude:-6.2,longitude:106.8,accuracy:8}
test.describe.configure({timeout:60000})
test.use({suite:'scan',extraWorkers:1,geolocation:location,permissions:['geolocation']})
let site:string, day:string
const slots=new Map<string,string>()
test.beforeAll(async ({accounts:{worker,other,moving,captain,admin,owner,extra0}})=>{
  site=(await captain.db.rpc('my_account').single<{outlet_id:string}>()).data!.outlet_id
  for (const user of [other,moving,captain]) expect((await user.db.rpc('register_device',{device:user.device})).error).toBeNull()
  const start=new Date(Date.now()-3600000)
  day=localDay(start,zone)
  const first_day=monday(day)
  const sessions=[{start:clock(start.toISOString(),zone),end:clock(new Date(+start+4*3600000).toISOString(),zone),theme:'Rimbun'}]
  const entries=[worker,other,moving,captain,extra0].map(({id:person})=>({person,day,kind:'regular',reason:'Uji',sessions}))
  expect((await admin.db.rpc('set_shift_hours',{site,job:'',choice:'regular',slots:sessions})).error).toBeNull()
  expect((await captain.db.rpc('save_schedule',{site,entries})).error).toBeNull()
  const {data}=await admin.db.rpc('team_schedule',{site,first_day})
  const drafts=data.days.map((d:{id:string})=>d.id)
  expect((await owner.db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
  for (const d of data.days) slots.set(d.person,d.sessions[0].id)
})

const startScan=(page:Page)=>page.getByRole('button',{name:'Pindai QR untuk absen'}).click({timeout:12000})
// The actual display canvas is fed into a simulated camera; decoding, signing,
// authentication, geolocation checks and receipt storage run normally.
async function camera(page:Page) {
  await page.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=512
      const ctx=canvas.getContext('2d')!
      ctx.fillRect(0,0,512,512)
      window.addEventListener('frame',e=>{
        const image=new Image()
        image.onload=()=>ctx.drawImage(image,0,0,512,512)
        image.src=(e as CustomEvent).detail
      })
      const stream=canvas.captureStream(10)
      // Unlike a physical camera, a static canvas stops emitting new frames.
      const tick=setInterval(()=>{
        if (!stream.active) return clearInterval(tick)
        ctx.fillRect(0,0,1,1)
      },150)
      return stream
    }
  })
}
async function frame(page:Page,picture:string) {
  await expect(page.getByTestId('pemindai')).toBeVisible()
  await page.evaluate(detail=>window.dispatchEvent(new CustomEvent('frame',{detail})),picture)
}
async function picture(page:Page,credential:string) {
  const screen=await page.context().newPage()
  await screen.goto('/layar-qr')
  await screen.getByLabel('Kode layar').fill(credential)
  await screen.getByRole('button',{name:'Tampilkan QR'}).click()
  const canvas=screen.locator('canvas')
  await expect(canvas).toBeVisible({timeout:6000})
  const png=await canvas.evaluate(c=>(c as HTMLCanvasElement).toDataURL())
  await screen.close()
  return png
}
const settings=()=>({site,lat:-6.2,lng:106.8,radius:80,seconds:60,rotate:true})

test('satu ketuk membuka pemindai',async ({page})=>{
  await camera(page)
  await page.goto('/hari-ini')
  await page.setViewportSize({width:360,height:640})
  const card=page.locator('.hero')
  await expect(card).toContainText('Melati · Kasir')
  await expect(card).toContainText('Shift pagi')
  const action=card.getByRole('button',{name:'Pindai QR untuk absen'})
  await expect(action).toBeInViewport({ratio:1})
  expect(await action.evaluate(b=>b.clientWidth)).toBeGreaterThan(265)
  expect(await action.evaluate(b=>b.clientHeight)).toBeGreaterThanOrEqual(52)
  await startScan(page)
  await expect(page.getByTestId('pemindai')).toBeVisible()
  await expect(page.getByText('GPS siap')).toBeVisible()
  await page.getByRole('button',{name:'Batal'}).click()
  await expect(page.getByTestId('pemindai')).toHaveCount(0)
})

test('izin kamera ditolak dan luring tidak membuat antrean',async ({page,context,accounts})=>{
  await page.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('','NotAllowedError')}
  })
  await page.goto('/hari-ini')
  await startScan(page)
  await expect(page.getByRole('alert')).toContainText(/kamera/i)
  await context.setOffline(true)
  await page.getByRole('button',{name:'Coba lagi'}).click()
  await expect(page.getByRole('alert')).toContainText(/internet/i)
  await context.setOffline(false)
  await page.reload()
  await expect(page.getByRole('button',{name:'Pindai QR untuk absen'})).toBeVisible()
  expect((await accounts.worker.db.rpc('my_schedule',{first_day:day})).data.receipts).toEqual([])
})

test('izin lokasi ditolak menghentikan pemindai',async ({page,context})=>{
  await context.clearPermissions()
  await camera(page)
  await page.addInitScript(()=>{
    navigator.geolocation.getCurrentPosition=(_ok,failure)=>failure?.({code:1} as GeolocationPositionError)
  })
  await page.goto('/hari-ini')
  await startScan(page)
  await expect(page.getByRole('alert')).toContainText(/lokasi/i)
  await expect(page.getByTestId('pemindai')).toHaveCount(0)
})

test.describe('masuk baru',()=>{
  test.use({saved:false})
  test('Manager mengatur outlet dan layar tanpa akses tim berhenti ketika luring',async ({page,context,accounts})=>{
    await page.goto('/')
    await login(page,accounts.admin.phone)
    await page.getByText('Kelola outlet',{exact:true}).click()
    await page.getByRole('link',{name:'Aturan absensi'}).click({timeout:12000})
    await page.getByRole('combobox',{name:'Outlet',exact:true}).selectOption(site)
    await page.getByRole('button',{name:/Lokasi dan radius/}).click()
    await page.getByRole('button',{name:'Gunakan lokasi saya'}).click({timeout:5500})
    await expect(page.getByLabel('Lintang')).toHaveValue('-6.2')
    await expect(page.getByLabel('Bujur')).toHaveValue('106.8')
    await expect(page.getByText(/Akurasi GPS/)).toContainText('8 m')
    await expect(page.getByLabel('Kode layar baru')).toHaveCount(0)
    await page.getByRole('spinbutton',{name:'Radius (m)'}).fill('80')
    await page.getByRole('button',{name:'Buat kode layar'}).click()
    const credential=await page.getByRole('textbox',{name:'Kode layar baru'}).inputValue()
    await page.getByRole('button',{name:'Sembunyikan kode'}).click()
    await page.getByRole('link',{name:'Profil',exact:true}).click()
    await page.getByRole('button',{name:'Keluar'}).click()
    await page.setViewportSize({width:320,height:740})
    await page.goto('/layar-qr')
    await page.getByLabel('Kode layar').fill(credential)
    await page.getByRole('button',{name:'Tampilkan QR'}).click()
    await expect(page.locator('canvas')).toBeVisible()
    const box=(await page.locator('canvas').boundingBox())!
    expect(box.width).toBeGreaterThan(180)
    expect.soft(box.width).toBeCloseTo(box.height,0)
    expect.soft(box.x).toBeGreaterThanOrEqual(0)
    expect.soft(box.x+box.width).toBeLessThanOrEqual(320)
    expect.soft(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
    await expect(page.getByRole('heading',{name:'Melati'})).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await context.setOffline(true)
    await expect(page.locator('canvas')).toHaveCount(0)
    await expect(page.getByRole('alert')).toContainText(/internet/i)
  })

  test('login dicabut saat kamera terbuka, pindai QR baru setelah masuk kembali',async ({page,accounts:{worker,admin}})=>{
    await camera(page)
    await page.addInitScript(device=>localStorage.setItem('temu.browser',device),worker.device)
    await page.goto('/')
    await login(page,worker.phone)
    await startScan(page)
    const {data:credential}=await admin.db.rpc('configure_qr',settings())
    const old=await picture(page,credential)
    const bearer=await page.evaluate(()=>JSON.parse(localStorage.getItem('temu.session')!).access_token)
    expect((await worker.db.auth.admin.signOut(bearer,'local')).error).toBeNull()
    await frame(page,old)
    await expect(page.getByLabel('Nomor HP')).toBeVisible()
    await login(page,worker.phone)
    await startScan(page)
    await frame(page,old)
    await expect(page.getByRole('alert')).toContainText(/QR baru/i,{timeout:12000})
    await page.context().setGeolocation({...location,accuracy:250})
    await page.getByRole('button',{name:'Coba lagi'}).click()
    await frame(page,await picture(page,credential))
    await expect(page.getByRole('alert')).toContainText(/lemah/i)
  })
})

test('respons terputus sesudah penyimpanan, bukti pertama terlihat lagi tanpa pindai ulang',async ({page,accounts:{worker,admin}})=>{
  await camera(page)
  await page.setViewportSize({width:320,height:740})
  await page.goto('/hari-ini')
  const {data:credential}=await admin.db.rpc('configure_qr',settings())
  const png=await picture(page,credential)
  // Keep two browser tabs on the same unrecorded session. One gets the
  // receipt, the other loses the response after the very same DB commit.
  const peer=await page.context().newPage()
  await camera(peer)
  await peer.goto('/hari-ini')
  const rpc='**/rest/v1/rpc/my_schedule'
  for (const tab of [page,peer]) {
    await expect(tab.getByRole('button',{name:'Pindai QR untuk absen'})).toBeVisible()
    await tab.route(rpc,route=>route.abort('failed'))
  }
  let first:string|undefined
  await page.route('**/functions/v1/check-in',async route=>{
    const response=await route.fetch()
    first=(await response.json()).id
    await route.abort('failed')
  })
  await startScan(page)
  await frame(page,png)
  await expect(page.getByText(/Gagal memuat jadwal/)).toBeVisible({timeout:15000})
  await expect.soft(page.getByText('Bantuan dari Captain')).toBeVisible({timeout:1000})
  // A slower GPS fix must not require a second camera scan.
  await peer.evaluate(()=>{
    const locate=navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
    navigator.geolocation.getCurrentPosition=(...args)=>{
      window.addEventListener('release-gps',()=>locate(...args),{once:true})
    }
  })
  await startScan(peer)
  await frame(peer,png)
  await expect(peer.getByText('QR terbaca')).toBeVisible()
  await expect(peer.getByText('Mencari lokasi')).toBeVisible()
  await peer.evaluate(()=>window.dispatchEvent(new Event('release-gps')))
  await expect(peer.getByText(/Gagal memuat jadwal/)).toBeVisible({timeout:15000})
  await expect.soft(peer.getByText(/Absen masuk tercatat/)).toBeVisible({timeout:1000})
  await expect(peer.getByText(/sidik jari|P208/i)).toHaveCount(0)
  await peer.close()
  await expect(page.getByRole('button',{name:'Pindai QR untuk absen'})).toHaveCount(0)
  await page.unroute(rpc)
  await page.getByRole('button',{name:'Muat ulang jadwal'}).click({timeout:2500})
  await expect(page.getByText(/Absen masuk tercatat/)).toBeVisible({timeout:10000})
  await expect(page.getByText(/sidik jari|P208/i)).toHaveCount(0)
  await page.reload()
  await expect(page.getByText(/Absen masuk tercatat/)).toBeVisible()
  const receipt=page.locator('.scan-receipt')
  await expect(receipt).toContainText('Melati')
  await expect(receipt).toContainText('QR dan lokasi diterima')
  await expect(page.getByRole('button',{name:'Pindai QR untuk absen'})).toHaveCount(0)
  const {data}=await worker.db.rpc('my_schedule',{first_day:day})
  expect(data.receipts).toHaveLength(1)
  await page.getByRole('link',{name:'Lihat bukti'}).click()
  await expect(page.getByText(/Terverifikasi ·/)).toBeVisible({timeout:12000})
  await expect(page.locator('.proof')).toContainText('Terlambat')
  expect(new URL(page.url()).searchParams.get('tanggal')).toBe(day)
  expect(first).toBeTruthy()
  expect(data.receipts[0].id).toBe(first)
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
})
test('25 pengiriman bersamaan membagi satu QR tanpa menggandakan bukti per karyawan',async ({accounts:{admin,other,moving}})=>{
  test.setTimeout(60000)
  const {data:credential}=await admin.db.rpc('configure_qr',settings())
  const {data}=await admin.db.functions.invoke('issue-qr',{body:{credential}})
  expect(!!data?.qr).toBe(true)
  const answers=await Promise.all(Array.from({length:25},async (_,i)=>{
    const user=i%2?other:moving
    const sessionId=slots.get(user.id)
    const response=await user.db.functions.invoke('check-in',{body:{sessionId,deviceId:user.device,qr:data.qr,location}})
    expect(response.error?.message).toBeUndefined()
    expect(response.data).toMatchObject({sessionId,status:'recorded'})
    return response.data
  }))
  expect(new Set(answers.map(r=>r.id)).size).toBe(2)
  const home=await admin.db.rpc('manager_home')
  expect(home.error).toBeNull()
  const outlet=home.data.sites.find((o:{id:string})=>o.id===site)
  expect(outlet.scheduled).toBe(5)
  expect(outlet.present).toBeGreaterThanOrEqual(2)
  for (const [i,r] of answers.entries()) expect(r).toEqual(answers[i%2])
})

test('lompatan posisi memerlukan selfie privat untuk pemeriksaan Owner',async({page,accounts:{admin,captain,owner}})=>{
  await page.addInitScript(({session,device})=>{
    localStorage.setItem('temu.session',session)
    localStorage.setItem('temu.browser',device)
  },{session:JSON.stringify((await captain.db.auth.getSession()).data.session),device:captain.device})
  await camera(page)
  await page.goto('/')
  const {data:credential}=await admin.db.rpc('configure_qr',settings())
  const png=await picture(page,credential)
  await expect(page.getByText(/Absen saya ·/)).toBeVisible()
  await page.context().setGeolocation({...location,latitude:0})
  await startScan(page)
  await frame(page,png)
  await expect(page.getByRole('alert')).toContainText(/luar radius/i)
  await expect(page.getByText('Bantuan dari Manager')).toBeVisible()
  await page.context().setGeolocation(location)
  await page.getByRole('button',{name:'Coba lagi'}).click()
  await frame(page,png)
  await page.getByRole('button',{name:'Buka kamera depan'}).click({timeout:8000})
  await page.getByRole('button',{name:'Ambil swafoto'}).click()
  await page.getByRole('button',{name:'Pindai QR baru'}).click()
  await frame(page,await picture(page,credential))
  await expect(page.getByText(/Absen masuk tercatat/)).toBeVisible()
  const slot=slots.get(captain.id)
  expect((await captain.db.rpc('view_selfie',{slot})).error?.code).toBe('42501')
  expect((await admin.db.rpc('view_selfie',{slot})).data).toMatch(/^\/9j\//)
  const board=await owner.db.functions.invoke('team-status',{body:{site,day}})
  expect(JSON.stringify(board.data)).not.toContain('/9j/')
  expect(board.data.rows.find((r:{id:string})=>r.id===slot)).toMatchObject({state:'review',hasSelfie:true})
  const result=await owner.db.rpc('view_selfie',{slot})
  expect(result.data).toMatch(/^\/9j\//)
})

test.describe('Karyawan baru di HP',()=>{
  test.use({saved:false,viewport:{width:360,height:740}})
  test('login, daftar perangkat, absen dan buka bukti tanpa mesin',async({page,accounts:{extra0,admin}})=>{
    await camera(page)
    await page.goto('/layar-qr')
    await page.getByRole('link',{name:'Masuk sebagai karyawan'}).click({timeout:6000})
    await login(page,extra0.phone)
    await expect(page.getByText('Langkah 3 dari 3')).toBeVisible()
    await expect(page.getByRole('heading',{name:'Perangkat absen'})).toBeVisible()
    await page.getByRole('button',{name:'Daftarkan perangkat ini'}).click()
    const scan=page.getByRole('button',{name:'Pindai QR untuk absen'})
    await expect(scan).toBeInViewport()
    const calendar=page.getByRole('region',{name:'Kalender mingguan'})
    await calendar.getByRole('button').last().click()
    await expect(scan).toBeVisible()
    const {data:credential}=await admin.db.rpc('configure_qr',settings())
    const png=await picture(page,credential)
    await startScan(page)
    await frame(page,png)
    await expect(page.getByText(/Absen masuk tercatat/)).toBeVisible({timeout:12000})
    await expect(page.getByText('QR dan lokasi diterima')).toBeVisible()
    await expect(page.locator('.scan-receipt')).toContainText('Melati')
    await expect(page.getByText(/P208|sidik jari|sementara/i)).toHaveCount(0)
    await page.getByRole('link',{name:'Lihat bukti'}).click()
    await expect(page.getByText(/Terverifikasi ·/)).toBeVisible()
    await page.getByRole('link',{name:/Riwayat hadir/}).click()
    await expect(page.getByText(/Terverifikasi ·/)).toBeVisible()
    await expect(page.getByText(/P208|sidik jari|cakupan|mesin/i)).toHaveCount(0)
    expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(360)
  })
})
