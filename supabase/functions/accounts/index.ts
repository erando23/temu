import { loginEmail } from '../_shared/phone.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const respond = (status: number, message: string) => Response.json({ message }, { status, headers: cors })
const url = Deno.env.get('SUPABASE_URL')!
const apikey = Deno.env.get('SUPABASE_ANON_KEY')!

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, {headers: cors})
  if (request.method !== 'POST') return respond(405, 'Gunakan POST.')
  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return respond(401, 'Masuk kembali.')
  try {
    const headers = { apikey, authorization, 'Content-Type': 'application/json' }
    const auth = await fetch(url + '/auth/v1/user', {headers})
    if (!auth.ok) return respond(401, 'Masuk kembali.')
    const user = await auth.json()
    const result = await fetch(url + '/rest/v1/rpc/my_account', {method: 'POST', headers, body: '{}'})
    const account = result.ok && (await result.json())[0]
    if (!account || account.id !== user.id || !['owner','admin'].includes(account.role)) {
      return respond(403, 'Anda tidak dapat membuat akun.')
    }
    const body = await request.json().catch(() => null)
    if (!body || !['phone','password','name','position','role','outlet_id','starts_on'].every(
      key => typeof body[key] === 'string' && body[key].trim().length > 0)) {
      return respond(400, 'Lengkapi data akun.')
    }
    const { phone, password, name, position, role, outlet_id, starts_on } = body
    const email = loginEmail(phone)
    if (!email || password.length < 8 || password.length > 72 || name.length > 80 || position.length > 80 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(starts_on)) return respond(400, 'Periksa nomor HP, kata sandi, dan data karyawan.')
    if (!['employee','captain','purchasing'].includes(role) && !(role === 'admin' && account.role === 'owner')) {
      return respond(403, 'Peran ini memerlukan izin lain.')
    }
    const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const created = await fetch(url + '/auth/v1/admin/users', {
      method: 'POST',
      headers: { apikey: secret, Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email, password, email_confirm: true,
        app_metadata: { temu_hire: { invited_by: user.id, name, position, role, outlet_id, starts_on } },
      }),
    })
    await created.body?.cancel()
    return created.ok ? respond(201, 'Akun dibuat.') : respond(409, 'Periksa nomor HP, outlet, atau tanggal mulai.')
  } catch {
    return respond(503, 'Layanan akun tidak tersedia saat ini.')
  }
})
