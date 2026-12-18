import type { Session } from '../../../src/features/schedule/session.ts'
import type { Receipt } from '../../../src/features/attendance/Scan.tsx'
import type { ImportPreview } from './parse.ts'

type Log=Pick<ImportPreview['rows'][number],'occurredAt'|'verification'> & {clockOk:boolean,uploadedAt:string}
export type Evidence={session:Session,receipt:Receipt|null,logs:Log[],covered:boolean,now:string,risk?:boolean}
export type MatchPolicy={toleranceSeconds:number|null}
export type SessionResult={
  sessionId:string,workDate:string,status:'pending'|'verified'|'review'|'missing',verifiedAt:string|null,reason:string
}

export function lateCategory(start:string,at:string) {
  const ms=Date.parse(at)-Date.parse(start)
  return ms<=900000?0:ms<=1800000?1:2
}

export function sessionResult({session:s,receipt,logs,covered,now,risk}:Evidence,policy:MatchPolicy):SessionResult {
  function result(status:SessionResult['status'],reason:string,verifiedAt:string|null=null):SessionResult {
    return {sessionId:s.id,workDate:s.workDate,status,reason,verifiedAt}
  }
  if (risk) return result('review','Periksa perubahan lokasi.')
  if (!logs.length) {
    if (!receipt) return Date.parse(now)<Date.parse(s.start)?result('pending','Sesi belum dimulai.'):
      result('missing','Belum ada data. Periksa izin, gangguan dan cakupan impor.')
    return covered?result('review','Hanya QR setelah impor lengkap.'):result('pending','Menunggu impor P208 lengkap.')
  }
  if (logs.length>1) return result('review','Lebih dari satu transaksi dalam sesi.')
  const log=logs[0]
  if (!log.clockOk || log.verification!=='FP') return result('review','Periksa jam atau metode mesin.')
  if (!receipt || receipt.sessionId!==s.id) return result('review','Tidak ada QR sesi ini.')
  if (lateCategory(s.start,receipt.receivedAt)!==lateCategory(s.start,log.occurredAt))
    return result('review','Kategori keterlambatan berbeda.')
  const delta=Math.abs(Date.parse(receipt.receivedAt)-Date.parse(log.occurredAt))
  const limit=policy.toleranceSeconds
  if (limit===null) return result('review','Toleransi jam belum disepakati.')
  if (!Number.isFinite(limit) || !(delta<=limit*1000)) return result('review','Selisih jam di luar toleransi.')
  return result('verified','QR dan sidik jari sesuai.',log.occurredAt)
}

export function match(evidence:Evidence,policy:MatchPolicy) {
  return sessionResult(evidence,policy).status
}
