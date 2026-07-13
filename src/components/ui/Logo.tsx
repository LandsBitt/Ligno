/** Ligno brand mark — an open book on an amber tile. Self-contained SVG
 *  (no font dependency), scales from favicon to header. */
export function Logo({ size = 30, className }: { size?: number; className?: string }) {
  const gid = 'ligno-tile';
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label="Ligno">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#D0A05B" />
          <stop offset="1" stopColor="#B67E3C" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill={`url(#${gid})`} />
      <g fill="#FBF5E6">
        <path d="M32 20 C26 16,18 15,13 17 C12.5 17.2,12 17.8,12 18.6 L12 43 C12 43.8,12.6 44.4,13.4 44.2 C18.5 43,26 43.4,32 47 Z" />
        <path d="M32 20 C38 16,46 15,51 17 C51.5 17.2,52 17.8,52 18.6 L52 43 C52 43.8,51.4 44.4,50.6 44.2 C45.5 43,38 43.4,32 47 Z" />
      </g>
      <path d="M32 20.5 L32 46" stroke="#B67E3C" strokeWidth="1.6" strokeLinecap="round" />
      <g stroke="#C7914A" strokeWidth="1.4" strokeLinecap="round" opacity="0.55">
        <path d="M17 23.5 C21 22.6,25 22.6,28.5 23.4" />
        <path d="M16.5 28.5 C21 27.5,25.5 27.5,29 28.4" />
        <path d="M16.5 33.5 C21 32.6,25.5 32.6,29 33.4" />
        <path d="M35.5 23.4 C39 22.6,43 22.6,47 23.5" />
        <path d="M35 28.4 C39 27.5,43.5 27.5,47.5 28.5" />
        <path d="M35 33.4 C39 32.6,43.5 32.6,47.5 33.5" />
      </g>
    </svg>
  );
}
