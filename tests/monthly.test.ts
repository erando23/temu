import { it, expect } from 'vitest'
import { monthDates } from '../src/features/schedule/Monthly'

it('kalender Februari mencakup tanggal kabisat tanpa menyertakan Maret',()=>{
  const dates=monthDates('2032-02')
  expect(dates).toHaveLength(29)
  expect(dates[0]).toBe('2032-02-01')
  expect(dates.at(-1)).toBe('2032-02-29')
  expect(monthDates('2033-02')).toHaveLength(28)
  expect(monthDates('2033-12').at(-1)).toBe('2033-12-31')
})
