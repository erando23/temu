// Local only. The live database is read for DDL only. Both databases use random names.
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync,copyFileSync,readdirSync,mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {compareRestore,type Manifest} from './check-restore.ts'

const name='temu_drill_'+randomUUID().replaceAll('-','')
const created=new Set<string>()
function pg(args:string[],input?:Buffer|string){
  return execFileSync('docker',['exec','-i','supabase_db_temu-fondasi',args[0],'-U','supabase_admin',...args.slice(1)],
    {input,maxBuffer:128*1024*1024,stdio:['pipe','pipe','inherit']})
}
function sql(db:string,input:string){
  return pg(['psql','-X','-qAt','-v','ON_ERROR_STOP=1','-d',db],input).toString().trim()
}
function make(suffix:string,dump:Buffer){
  const db=name+suffix
  pg(['createdb','-T','template0',db])
  created.add(db)
  pg(['pg_restore','--exit-on-error','-d',db],dump)
  return db
}
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
function manifest(db:string,dir:string):Manifest{
  const tables:Record<string,string>={}
  const names=sql(db,"select format('%I.%I',schemaname,tablename) from pg_tables where schemaname in ('public','private','auth','storage') order by 1")
  const checks=names.split('\n').map(n=>"select '"+n+"',count(*),md5(coalesce(string_agg(row_to_json(t)::text,'' order by row_to_json(t)::text),'')) from "+n+" as t")
  for(const row of sql(db,checks.join(';\n')+';').split('\n')){
    const [table,count,checksum]=row.split('|')
    tables[table]=count+':'+checksum
  }
  const [versions,debt,cash]=sql(db,'select (select count(*) from private.payslips),(select sum(amount) from private.loan_entries),(select sum(amount) from private.cash_events)').split('|')
  return {versions:Number(versions),debt,cash,tables,objects:Object.fromEntries(readdirSync(dir).map(f=>[f,hash(readFileSync(join(dir,f)))]))}
}
mkdirSync('.temu-build',{recursive:true})
const root=mkdtempSync('.temu-build/drill-')
const objects=join(root,'objects'),copy=join(root,'restored')
mkdirSync(objects);mkdirSync(copy)
try{
  const source=make('_a',pg(['pg_dump','-Fc','--schema-only','--no-publications','--no-subscriptions','-d','postgres']))
  sql(source,readFileSync('supabase/tests/accounts.inc','utf8')+`
  do $$
  declare who uuid:='10000000-0000-4000-8000-000000000002';
    boss uuid:='10000000-0000-4000-8000-000000000005';
    biz uuid:='10000000-0000-4000-8000-000000000010'; loan uuid:=gen_random_uuid(); slip uuid:=gen_random_uuid();
  begin
    insert into private.loans(id,business_id,person,kind,description,principal,requested,author,state,issued,first_due)
    values(loan,biz,who,'cash','Drill',250000,'2025-01-01',boss,'active','2025-01-01','2025-01-01');
    insert into private.loan_entries(id,loan_id,action,amount,occurred,period,note,actor)
    values(gen_random_uuid(),loan,'opening',250000,'2025-01-01','2025-01-01','Drill',boss);
    insert into private.payslips(id,business_id,person,period,actor,request_id,snapshot,result)
    values(slip,biz,who,'2025-01-01',boss,gen_random_uuid(),'{}','{"net":2500000}');
    insert into private.cash_events(slip,actor,kind,amount,actual) values(slip,boss,'hand',2500000,'2025-02-01');
  end $$;`)
  writeFileSync(join(objects,'bukti-fiktif.txt'),'Bukti sintetis Temu')
  const before=manifest(source,objects)
  const archive=pg(['pg_dump','-Fc','--no-publications','--no-subscriptions','-d',source])
  writeFileSync(join(root,'fixture.dump'),archive)
  const target=make('_b',readFileSync(join(root,'fixture.dump')))
  if(!compareRestore(before,manifest(target,copy)).includes('bukti-fiktif.txt'))throw Error('Missing object not detected')
  for(const f of readdirSync(objects))copyFileSync(join(objects,f),join(copy,f))
  const diff=compareRestore(before,manifest(target,copy))
  if(diff.length||before.versions!==1||before.cash!=='2500000'||before.debt!=='250000')throw Error('Restore mismatch '+diff.join(','))
  sql('postgres',"insert into private.recovery_checks(kind,success,objects) values ('drill',true,1)")
  console.log({root,tables:Object.keys(before.tables).length,objects:Object.keys(before.objects).length,diff})
}finally{
  for(const db of created){
    if(db===name+'_a'||db===name+'_b')pg(['dropdb',db])
  }
}
