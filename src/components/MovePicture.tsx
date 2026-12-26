import type { ReactNode } from "react";

const PAGE = "#fbf3e2";
const WOOD = "#d9bf94";
const INK = "#2a1708";
const PAINT = "#ffc800";
const FOUND = "#ff7a59";

function Lines({ x, y, widths, step = 16 }: { x: number; y: number; widths: number[]; step?: number }) {
  return widths.map((width, i) => <rect key={`${i}-${width}`} x={x} y={y + i * step} width={width} height={7} rx={3.5} fill={WOOD} />);
}

/** What each tool does to a page: the operation in yellow, and what it finds in red. The text beside it says the same. */
const PICTURES: Record<string, ReactNode> = {
  check_reflow: (
    <>
      <rect x={105} y={24} width={110} height={152} rx={8} fill={PAGE} />
      <Lines x={119} y={42} widths={[60, 82, 70]} />
      <rect x={119} y={104} width={96} height={26} fill={WOOD} />
      <rect x={215} y={104} width={42} height={26} fill={FOUND} />
      <Lines x={119} y={146} widths={[82]} />
      <path d="M28 70h52M64 54l16 16-16 16M292 70h-52M256 54l-16 16 16 16" stroke={PAINT} strokeWidth={9} />
    </>
  ),
  check_text_spacing: (
    <>
      <rect x={60} y={24} width={150} height={152} rx={8} fill={PAGE} />
      <rect x={76} y={40} width={118} height={86} fill="none" stroke={INK} strokeWidth={3} />
      <Lines x={88} y={54} widths={[90, 76, 94]} step={28} />
      <rect x={88} y={138} width={84} height={7} rx={3.5} fill={FOUND} />
      <path d="M252 46v108M236 62l16-16 16 16M236 138l16 16 16-16" stroke={PAINT} strokeWidth={9} />
    </>
  ),
  check_keyboard_focus: (
    <>
      <rect x={28} y={24} width={264} height={78} rx={8} fill={PAGE} />
      <rect x={48} y={46} width={60} height={34} rx={4} fill={WOOD} />
      <rect x={130} y={46} width={60} height={34} rx={4} fill={WOOD} stroke={FOUND} strokeWidth={5} strokeDasharray="8 7" />
      <rect x={212} y={46} width={60} height={34} rx={4} fill={WOOD} stroke={INK} strokeWidth={5} />
      <rect x={34} y={126} width={96} height={52} rx={8} fill={PAINT} />
      <path d="M58 143v18M106 152H72M84 141l-12 11 12 11" stroke={INK} strokeWidth={5} transform="rotate(180 82 152)" />
      <path d="M152 152h108M244 136l16 16-16 16" stroke={PAINT} strokeWidth={9} />
    </>
  ),
  check_interaction: (
    <>
      <rect x={40} y={24} width={240} height={152} rx={8} fill={PAGE} />
      <path d="M100 48h120v44h-46l-14 14-14-14h-46z" fill={FOUND} />
      <Lines x={114} y={58} widths={[92, 64]} />
      <rect x={110} y={118} width={100} height={36} rx={4} fill={WOOD} />
      <path d="M176 128l44 18-19 7-8 19z" fill={PAINT} stroke={INK} strokeWidth={4} />
    </>
  ),
  check_presentation: (
    <>
      <rect x={28} y={24} width={264} height={152} rx={8} fill={PAGE} />
      <rect x={48} y={54} width={62} height={62} rx={4} fill={FOUND} opacity={0.3} />
      <rect x={78} y={54} width={62} height={62} rx={4} fill={FOUND} opacity={0.55} />
      <rect x={108} y={54} width={62} height={62} rx={4} fill={FOUND} />
      <Lines x={48} y={140} widths={[122]} />
      <circle cx={232} cy={85} r={36} fill={PAINT} stroke={INK} strokeWidth={5} />
      <path d="M232 62v23l16 11" stroke={INK} strokeWidth={6} />
    </>
  ),
  audit_site: (
    <>
      <rect x={24} y={30} width={128} height={140} rx={8} fill={PAGE} />
      <rect x={168} y={30} width={128} height={140} rx={8} fill={PAGE} />
      <circle cx={48} cy={56} r={10} fill={INK} />
      <rect x={78} y={46} width={20} height={20} fill={PAINT} stroke={INK} strokeWidth={3} />
      <path d="M128 45l11 21h-22z" fill={WOOD} stroke={INK} strokeWidth={3} />
      <circle cx={192} cy={56} r={10} fill={INK} />
      <path d="M232 45l11 21h-22z" fill={WOOD} stroke={INK} strokeWidth={3} />
      <rect x={262} y={46} width={20} height={20} fill={PAINT} stroke={INK} strokeWidth={3} />
      <rect x={214} y={38} width={75} height={36} rx={5} fill="none" stroke={FOUND} strokeWidth={5} />
      <Lines x={40} y={94} widths={[96, 74, 90]} step={20} />
      <Lines x={184} y={94} widths={[96, 74, 90]} step={20} />
    </>
  ),
};

export function MovePicture({ tool }: { tool: string }) {
  return (
    <svg viewBox="0 0 320 200" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <rect width={320} height={200} fill={INK} />
      {PICTURES[tool]}
    </svg>
  );
}
