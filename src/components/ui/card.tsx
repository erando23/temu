import type { ComponentProps } from 'react'

// shadcn/ui new-york-v4 Card, styled with Temu's theme in place of utility classes.
export function Card({className='', ...props}:ComponentProps<'div'>) {
  return <div data-slot="card" className={'panel '+className} {...props}/>
}

export function CardHeader(props:ComponentProps<'div'>) {
  return <div data-slot="card-header" {...props}/>
}

export function CardTitle(props:ComponentProps<'h2'>) {
  return <h2 data-slot="card-title" {...props}/>
}

export function CardContent(props:ComponentProps<'div'>) {
  return <div data-slot="card-content" {...props}/>
}
