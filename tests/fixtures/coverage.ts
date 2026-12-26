import {expect} from '@playwright/test'
import type {SupabaseClient} from '@supabase/supabase-js'
import {offset} from '../../src/features/schedule/pattern'

// November fixture has one worked shift. Publish explicit days off for all remaining dates.
export async function publishRest(author:SupabaseClient,db:SupabaseClient,site:string,person:string){
  for(const first_day of ['2025-10-27','2025-11-03','2025-11-10','2025-11-17','2025-11-24']){
    const entries=Array.from({length:7},(_,i)=>offset(first_day,i))
      .filter(day=>day.startsWith('2025-11')&&day!=='2025-11-03')
      .map(day=>({person,day,kind:'off',sessions:[],reason:'Libur uji'}))
    expect((await author.rpc('save_schedule',{site,entries})).error).toBeNull()
    const {data}=await db.rpc('team_schedule',{site,first_day})
    const drafts=data.days.filter((d:{status:string})=>d.status==='draft').map((d:{id:string})=>d.id)
    expect(drafts).toHaveLength(entries.length)
    expect((await db.rpc('publish_schedule',{site,first_day,drafts})).error).toBeNull()
  }
}
