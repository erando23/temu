import { expect, it } from 'vitest'
import { employeeTabs } from '../src/app/navigation'

it('tiga tab utama', () => {
  expect(employeeTabs()).toEqual(['Beranda', 'Jadwal', 'Profil'])
})
