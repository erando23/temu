import { useState } from 'react'
import type { Person, Outlet } from '../people/Directory'
import type { Id } from '../../../supabase/functions/_shared/types'

export type Permission = {
  employee_id: Id
  outlet_id: Id
  custom_role: string
  action: 'team_roster' | 'team_pay'
}
const actions = { team_roster: 'Daftar tim', team_pay: 'Nominal gaji tim' }

export function Roles({people, outlets, grants, revoke}: {
  people: Person[], outlets: Outlet[], grants: Permission[], revoke: (grant: Permission) => void
}) {
  const [recipient, setRecipient] = useState('')
  const admin = people.find(p => p.id === recipient)?.role === 'admin'
  return <>
    <p className="muted">Hanya Admin yang diberi izin dan Owner dapat melihat nominal tim. Captain tetap hanya dapat melihat slip sendiri.</p>
    <label>Penerima<select name="person" required value={recipient} onChange={e => setRecipient(e.target.value)}>
      <option value="" disabled>Pilih karyawan</option>
      {people.filter(p => p.active && p.role !== 'owner').map(p =>
        <option key={p.id} value={p.id}>{p.name} · {p.nik}</option>)}
    </select></label>
    <label>Nama peran khusus<input required maxLength={48} name="label" placeholder="Contoh: Koordinator"/></label>
    <label>Izin<select name="capability">
      <option value="team_roster">{actions.team_roster}</option>
      {admin && <option value="team_pay">{actions.team_pay}</option>}
    </select></label>
    <label>Outlet<select name="site">{outlets.map(o => <option value={o.id} key={o.id}>{o.name}</option>)}</select></label>
    <button className="primary">Berikan izin</button>
    <h2>Izin tambahan</h2>
    {!grants.length && <p className="muted">Belum ada izin tambahan.</p>}
    {grants.map(g => <div className="team-row" key={JSON.stringify(g)}>
      <span>{people.find(p => p.id === g.employee_id)?.name} · {g.custom_role}<br/>
        <small>{outlets.find(o => o.id === g.outlet_id)?.name} · {actions[g.action]}</small></span>
      <button type="button" onClick={() => revoke(g)}>Cabut</button>
    </div>)}
  </>
}
