import {type ReactNode, useLayoutEffect, useRef} from 'react'

export function ScheduleDialog({close,children}: {close:()=>void,children:ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const sheet=dialog.current!
    sheet.showModal()
    return ()=>sheet.close()
  },[])
  return <dialog ref={dialog} className="shift-sheet" aria-labelledby="sheet-title" onCancel={event=>{event.preventDefault();close()}}>{children}</dialog>
}
