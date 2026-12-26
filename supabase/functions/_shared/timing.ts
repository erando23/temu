// Elapsed time from scheduled start. Do not round to whole minutes.
export function lateCategory(start:string,at:string) {
  const ms=Date.parse(at)-Date.parse(start)
  return ms<=900000?0:ms<=1800000?1:2
}
