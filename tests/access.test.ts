import { expect, test } from 'vitest'
import { loginEmail, normalizePhone } from '../supabase/functions/_shared/phone'

test.each(['0812-3456-7890', '6281234567890', '+62 812 3456 7890'])('satu identitas login untuk %s', input => {
  expect(normalizePhone(input)).toBe('6281234567890')
  expect(loginEmail(input)).toBe('6281234567890@temu.invalid')
})
test.each(['', '081', '0812abc34567890', '6281234567890@temu.invalid', '081234567890123456'])('menolak %s', input => {
  expect(loginEmail(input)).toBeNull()
})
