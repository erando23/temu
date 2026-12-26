export type Manifest={
  objects:Record<string,string>,versions:number,debt:string,cash:string,
  tables:Record<string,string>
}
export function compareRestore(before:Manifest,after:Manifest){
  const changes:string[]=[]
  for(const key of ['versions','debt','cash'] as const)if(before[key]!==after[key])changes.push(key)
  for(const group of ['objects','tables'] as const){
    const a=before[group],b=after[group]
    for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
      if(a[key]!==b[key]||!Object.hasOwn(a,key)||!Object.hasOwn(b,key))changes.push(key)
    }
  }
  return changes.sort()
}
