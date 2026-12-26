import type {DayInput,Slot} from '../../supabase/functions/_shared/day'
export function slot(time='08:00:00',start='08:00:00',id='am'):Slot{
  return {id,start:'2026-04-01T'+start+'+07:00',verifiedAt:'2026-04-01T'+time+'+07:00',status:'verified'}
}
export const pm=slot('16:00:00','16:00:00','pm')
export const base:DayInput={
  employeeId:'lina',outletId:'a',workDate:'2026-04-01',joined:'2025-01-01',kind:'long',
  sessions:[slot()],salary:3000000,mealRecipient:true
}
