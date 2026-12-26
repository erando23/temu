import { test, expect } from './fixtures/accounts'

test.use({suite:'shell'})

for (const width of [320, 390, 740, 860, 1024, 1310]) {
  test(`tiga tab dan status terbaca pada ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/')
    const menu = page.getByRole('navigation').getByRole('link')
    await expect(menu).toHaveText(['Beranda', 'Jadwal', 'Profil'])
    await expect(page.getByRole('status')).toContainText(/jadwal belum terbit/i)
    await expect(page.getByText(/semua halaman|demo|pindai QR/i)).toHaveCount(0)
    await page.addStyleTag({ content: 'html {font-size:200% !important}' })
    await page.evaluate(() => document.fonts.ready)
    for (const item of await menu.all()) {
      await expect(item).toBeInViewport({ratio: 1})
    }
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(width)
  })
}

test('tautan langsung, fokus papan ketik, dan tombol kembali', async ({page}) => {
  await page.goto('/jadwal')
  const menu = page.getByRole('navigation')
  await expect(menu.getByRole('link', {name:'Jadwal'})).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Tab')
  const focus = page.locator(':focus-visible')
  await expect(focus).toBeVisible()
  await expect(focus).not.toHaveCSS('outline-style', 'none')
  await menu.getByRole('link', {name:'Profil'}).press('Enter')
  await page.getByText('Pengaturan akun',{exact:true}).click()
  await page.getByRole('link', {name:/pasang temu/i}).click()
  await page.reload()
  await expect(page.getByRole('heading', {name:/pasang temu/i})).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/profil')
})

test('beranda mengikuti jam lokal ketika jadwal belum tersedia', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-12-13T09:00:00+07:00'))
  await page.goto('/')
  await expect(page.getByText('Rimbun')).toBeVisible()
  await page.clock.setFixedTime(new Date('2026-12-13T15:00:00+07:00'))
  await page.reload()
  await expect(page.getByText('Senja')).toBeVisible()
  await expect(page.getByRole('button',{name:'Hubungi Captain'})).toBeVisible()
  await page.getByRole('link', {name:'Jadwal',exact:true}).click()
  await expect(page).toHaveURL('/jadwal')
  await expect(page.getByRole('button', {name:/pekan berikutnya/i})).toBeVisible()
  await page.getByRole('button', {name:/pekan berikutnya/i}).click()
  await expect(page.getByRole('button', {name:/20 desember 2026/i})).toHaveAttribute('aria-pressed','true')
})

test('hanya aset publik disimpan dan tersedia luring', async ({page,context}) => {
  await page.goto('/')
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))).toBe(true)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  const cached = await page.evaluate(async () => {
    await Promise.all(['/profil','/temu.svg?token=test','/api/private'].map(url => fetch(url)))
    const requests = (await Promise.all((await caches.keys()).map(async key => (await caches.open(key)).keys()))).flat()
    return requests.map(request => request.url.replace(location.origin, ''))
  })
  expect(cached).toContain('/temu.svg')
  expect(cached).toContain('/manifest.webmanifest')
  expect(cached.some(path => path.endsWith('.js'))).toBe(true)
  for (const path of cached) {
    expect(path).toMatch(/^\/(?:temu(?:-\d+)?\.(?:svg|png)|manifest\.webmanifest|assets\/[\w.-]+\.(?:css|js|woff2))$/)
  }
  await context.setOffline(true)
  expect(await page.evaluate(async () => (await fetch('/temu.svg')).ok)).toBe(true)
})

test('Beranda karyawan membuka kalender dan riwayat pribadi tanpa tab tambahan',async({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.goto('/')
  await expect(page.getByRole('navigation').getByRole('link')).toHaveText(['Beranda','Jadwal','Profil'])
  const calendar=page.getByRole('region',{name:'Kalender mingguan'})
  await expect(calendar.getByRole('button')).toHaveCount(7)
  const first=calendar.getByRole('button').first()
  await first.click()
  await expect(first).toHaveAttribute('aria-pressed','true')
  await expect(calendar.getByRole('link',{name:'Lihat semua'})).toHaveAttribute('href',/jadwal\?tanggal=\d{4}-\d{2}-\d{2}/)
  const history=page.getByRole('link',{name:/Riwayat hadir/})
  await expect(history).toContainText('Belum tercatat')
  await expect(history.locator('strong')).toHaveText(['0','0','0'])
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await history.click()
  await expect(page.getByRole('heading',{name:'Riwayat hadir'})).toBeVisible()
  expect(await page.getByLabel('Bulan kerja').evaluate(el=>el.clientWidth)).toBeGreaterThanOrEqual(208)
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(320)
  await page.getByRole('link',{name:/← Beranda/}).click()
  await expect(page.getByRole('heading',{name:'Jadwal kerja'})).toBeVisible()
})
