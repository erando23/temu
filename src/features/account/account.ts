import {displayText} from '../../app/displayText'
import { useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

export const labels = {photo:'Foto',identity:'KTP',family:'Kartu keluarga',bpjs:'BPJS',agreement:'Perjanjian kerja'}
export type DocumentKind = keyof typeof labels
export type Contact = {address:string,contact:string,phone:string}
export type Documents = {documents:DocumentKind[],missing:DocumentKind[]}
export type Account = Documents & {
  id:string, name:string, nik:string, role:string, outlet_id:string, outlet:string, position:string, time_zone:string,
  password_changed:boolean, profile:Contact|null, profile_pending:boolean,
  registered:boolean, first_device:boolean, pending:boolean, requested:boolean
}
export type Props = {
  client:SupabaseClient, account:Account, device:string, reload:()=>void, logout:()=>void
}

export function useAction() {
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  async function run(action:()=>Promise<void>) {
    if (busy) return
    setError('')
    setBusy(true)
    try { await action() }
    catch (e) { setError(typeof e==='string' ? displayText(e) : 'Belum berhasil. Periksa isian, koneksi, dan hak akses. Coba lagi.') }
    finally { setBusy(false) }
  }
  return {error,busy,run}
}
