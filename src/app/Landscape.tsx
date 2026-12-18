export function Landscape() {
  return <svg className="landscape" preserveAspectRatio="xMaxYMid slice" viewBox="0 0 480 300" aria-hidden="true">
    <defs>
      <radialGradient id="sky" cx="76%" cy="38%" r="62%">
        <stop stopColor="var(--glow)" />
        <stop offset="1" stopColor="var(--forest)" />
      </radialGradient>
      <linearGradient id="shade">
        <stop stopColor="var(--forest)" offset=".16" />
        <stop stopColor="var(--forest)" stopOpacity="0" offset=".76" />
      </linearGradient>
      <path id="pine" d="M0 0l-7 17h3l-6 10h4l-7 12h26L6 27h4L4 17h3Z" />
      <g id="grove">
        <use href="#pine" />
        <use href="#pine" transform="translate(14 11) scale(.72)" />
        <use href="#pine" transform="translate(-12 13) scale(.67)" />
      </g>
    </defs>
    <path fill="url(#sky)" d="M0 0h480v300H0z" />
    <g fill="#ffedab">
      <circle cx="387" cy="92" r="78" opacity=".12" />
      <circle cx="387" cy="92" r="60" opacity=".2" />
      <circle cx="387" cy="92" r="41" />
    </g>
    <path fill="#fff9da" opacity=".35" d="M230 66q16-7 31-5 14-21 37 0l29 5ZM315 88q27-12 41-8 10-9 31 4l24 4ZM410 47q11-5 34-5 15-14 36-9v14Z" />
    <path className="birds" fill="none" stroke="var(--forest)" strokeWidth="2.3" strokeLinecap="round" d="M303 45q5-2 10 3 4-6 11-4m-49-12q6-1 9 3 4-5 8-4m-4 26q7-1 12 4 3-5 8-6" />
    <path fill="var(--ridge)" d="M0 145 188 81l73 48 29-13 55 28 21-5 26 9 76-53 12 7v198H0Z" />
    <path fill="var(--hill)" d="M0 121q164-18 258 24c90 39 148-13 222-21v176H0Z" />
    <path fill="var(--field)" d="M0 219c216-88 252-8 480-86v167H0Z" />
    <path fill="#ebdf9b" opacity=".55" d="M239 200q12-16 103-24-64 12-70 21t111-1l-25 12Z" />
    <g fill="var(--forest)">
      <use href="#grove" transform="translate(353 149) scale(.75)" />
      <use href="#grove" transform="translate(327 156) scale(.56)" />
      <use href="#grove" transform="translate(463 130)" />
    </g>
    <path fill="#ffe6ac" d="M383 167l20-19 22 19v22h-42Z" />
    <path fill="#ffad69" d="M422 162h24v23h-24Z" />
    <path fill="#a94e30" d="M403 146h32l19 21h-32Z" />
    <path fill="#ffcf8d" d="M403 146l-26 21h7l19-15 18 15h6Z" />
    <path fill="var(--forest)" d="M396 172h10v16h-10zm33-2h9v8h-9zM0 241c309-52 383-39 480-83v142H0Z" />
    <path fill="var(--field)" d="M0 271c320-24 310-30 480-94v123H0Z" />
    <path fill="none" stroke="#ffeaac" opacity=".48" strokeWidth="1.4" d="M127 269c223-28 241-45 353-81m-268 79q94-8 268-66m-208 65q95-11 208-52" />
    <path fill="var(--deep)" d="M0 286c293 11 353-47 480-60v74H0Z" />
    <g fill="var(--deep)">
      <use href="#grove" transform="translate(463 192)" />
      <use href="#grove" transform="translate(434 212) scale(.66)" />
      <use href="#grove" transform="translate(414 223) scale(.47)" />
    </g>
    <path fill="url(#shade)" d="M0 0h480v300H0z" />
  </svg>
}
