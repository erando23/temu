import { offset, weekdays } from './pattern'

export type WeekTable={
  outlet:string,first:string,period:string,legend:Map<string,{code:string,times:string}>,
  groups:{title:string,rows:{name:string,shifts:string[]}[]}[]
}

const palette:Record<string,string[]>={
  pagi:['#e2f4df','#185b36'],malam:['#ffe9d6','#8c3716'],
  Full:['#e4efff','#204892'],Split:['#f1eaff','#593799'],
  Cuti:['#ffefd0','#794701'],Libur:['#eef1f1','#465953'],
}
const ink='#153b33',green='#075345',muted='#526f67'
const font=(size:number,weight:number)=>weight+' '+size+'px "Plus Jakarta Sans Variable", sans-serif'

export async function makePng(table:WeekTable){
  await document.fonts.ready
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d')!
  function wrap(value:string,width:number,size:number){
    ctx.font=font(size,750)
    const lines:string[]=[]
    let line=''
    for(const char of value){
      if(ctx.measureText(line+char).width>width){
        const space=line.lastIndexOf(' ')
        lines.push(space>0?line.slice(0,space):line)
        line=space>0?line.slice(space+1):''
      }
      line=(line+char).trimStart()
    }
    return [...lines,line]
  }
  const title=wrap(table.outlet,990,54)
  const header=146+title.length*66
  const groups=table.groups.map(group=>({
    title:group.title,rows:group.rows.map(row=>{
      const names=wrap(row.name,207,32)
      return {...row,names,height:Math.max(92,names.length*40+22)}
    })
  }))
  const boardHeight=groups.reduce((n,g)=>n+76+g.rows.reduce((h,r)=>h+r.height,0),0)
  canvas.width=1080
  canvas.height=header+126+boardHeight+54+(table.legend.size?90+table.legend.size*70:0)
  ctx.textBaseline='middle'
  function box(x:number,y:number,w:number,h:number,color:string,r=0){
    ctx.fillStyle=color
    ctx.beginPath()
    ctx.roundRect(x,y,w,h,r)
    ctx.fill()
  }
  function text(value:string,x:number,y:number,size:number,color=ink,center=false,width=1000,weight=750){
    ctx.font=font(size,weight)
    ctx.fillStyle=color
    ctx.textAlign=center?'center':'left'
    ctx.fillText(value,x,y,width)
  }
  function chip(label:string,x:number,y:number,width:number){
    const [bg,fg]=palette[label.split(' ')[0]]??['#fafbfa',muted]
    box(x,y-32,width,64,bg,15)
    text(label[0].toUpperCase()+label.slice(1),x+width/2,y,29,fg,true,width-12)
  }
  box(0,0,1080,canvas.height,'#ffffff')
  box(0,0,1080,header,green)
  text('JADWAL TIM',38,46,28,'#cefa89')
  text('Temu',975,46,34,'#ffffff',true)
  title.forEach((line,i)=>text(line,36,109+i*66,54,'#ffffff'))
  text(table.period,38,header-44,35,'#e2f3e9')
  let y=header+16
  text('Karyawan',34,y+54,32,muted)
  weekdays.forEach((day,i)=>{
    const x=300+i*116
    text(day,x,y+32,28,muted,true)
    text(offset(table.first,i).slice(-2),x,y+76,36,ink,true)
  })
  y+=110
  for(const group of groups){
    box(28,y+6,1024,64,'#e8f3ee',14)
    text(group.title,48,y+38,32,green,false,980)
    y+=76
    for(const row of group.rows){
      const middle=y+row.height/2
      row.names.forEach((line,i)=>text(line,34,middle+40*(i-(row.names.length-1)/2),32))
      row.shifts.forEach((label,i)=>chip(label,246+116*i,middle,108))
      y+=row.height
      box(32,y-1,1016,2,'#e5ece8')
    }
  }
  if(table.legend.size){
    text('Jam shift',34,y+53,35,green)
    text('Waktu setempat di outlet',881,y+53,27,muted,true,328,600)
    y+=90
    for(const {code,times} of table.legend.values()){
      chip(code,34,y+35,174)
      text(times,234,y+35,32,ink,false,812,650)
      y+=70
    }
  }
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'))
  if(!blob) throw Error('PNG tidak tersedia')
  const site=table.outlet.replace(/[^\p{L}\p{N}]+/gu,'-')
  return new File([blob],'Jadwal-'+site+'-'+table.first+'.png',{type:'image/png'})
}
