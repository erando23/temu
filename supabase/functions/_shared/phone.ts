export function normalizePhone(input: string): string | null {
  const digits = input.trim().replace(/[ -]/g, '').replace(/^(?:\+62|0)/, '62')
  return /^628\d{8,11}$/.test(digits) ? digits : null
}

export function loginEmail(input: string): string | null {
  const number = normalizePhone(input)
  return number && number + '@temu.invalid'
}
