import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Wifi } from 'lucide-react';

type PaymentCardPreviewProps = {
  flipped: boolean;
  name?: string;
  number?: string;
  expiry?: string;
  cvv?: string;
  frontContent?: ReactNode;
};

export default function PaymentCardPreview({
  flipped, name = 'CODEXR', number = '•••• •••• •••• ••••', expiry = 'MM/YY', cvv = '•••', frontContent,
}: PaymentCardPreviewProps) {
  const reduceMotion = useReducedMotion();
  return <div className={`relative w-full [perspective:1200px] ${frontContent ? '' : 'aspect-[1.586]'}`} aria-hidden={!frontContent}>
    <motion.div
      data-testid="payment-card"
      data-side={flipped ? 'back' : 'front'}
      animate={{ rotateY: flipped ? 180 : 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.7, ease: [0.22, 1, 0.36, 1] }}
      className="relative h-full w-full [transform-style:preserve-3d]"
    >
      <div aria-hidden={flipped} inert={flipped} className={`${frontContent ? 'relative min-h-[240px]' : 'absolute inset-0'} overflow-hidden rounded-[20px] border border-white/15 bg-gradient-to-br from-[#1a4fad] via-[#0f2d7a] to-[#071440] p-[6%] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_25px_45px_-18px_rgba(0,0,0,0.7)] [backface-visibility:hidden]`}>
        <div className="pointer-events-none absolute -right-[20%] -top-[70%] aspect-square w-full rounded-full border-[25px] border-white/[0.025] ring-[30px] ring-white/[0.025]" />
        <div className="pointer-events-none absolute -left-[10%] bottom-[-100%] aspect-square w-full rounded-full border border-violet-200/15 ring-[40px] ring-violet-200/[0.04]" />
        <div className="relative flex items-start justify-between">
          <span className="text-sm font-semibold tracking-tight sm:text-base">StageLink<span className="text-amber-300">.</span></span>
          <span className="text-[9px] tracking-[0.23em] text-slate-300">PLATINUM</span>
        </div>
        {frontContent ? <div className="relative mt-4">{frontContent}</div> : <>
          <div className="relative mt-[8%] flex items-center gap-3">
            <svg width="38" height="28" viewBox="0 0 38 28" fill="none" aria-hidden="true"><rect x=".5" y=".5" width="37" height="27" rx="5" fill="#cfbc87" stroke="#f7eac2" /><path d="M14 0v8H0m38 0H24V0M14 28v-8H0m38 0H24v8M14 8h10v12H14zM0 14h14m10 0h14" stroke="#80744f" strokeWidth=".8" /></svg>
            <Wifi size={23} strokeWidth={1.4} className="rotate-90 text-slate-300" />
          </div>
          <p className="relative mt-[6%] whitespace-nowrap font-mono text-[clamp(12px,3.7vw,21px)] tracking-[0.08em] text-slate-100">{number}</p>
          <div className="absolute inset-x-[6%] bottom-[9%] flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1"><p className="mb-1 text-[7px] tracking-[0.16em] text-slate-400">CARDHOLDER NAME</p><p className="truncate text-[10px] font-medium uppercase tracking-[0.1em]">{name}</p></div>
            <div><p className="mb-1 text-[7px] tracking-[0.16em] text-slate-400">VALID THRU</p><p className="text-[10px] tracking-widest">{expiry}</p></div>
            <span className="ml-2 text-2xl font-black italic tracking-tighter text-amber-100 sm:text-3xl">VISA</span>
          </div>
        </>}
      </div>
      <div aria-hidden={!flipped} className="absolute inset-0 overflow-hidden rounded-[20px] border border-white/15 bg-gradient-to-br from-[#1a4fad] to-[#071440] text-white shadow-xl [backface-visibility:hidden] [transform:rotateY(180deg)]">
        <div className="mt-[10%] h-[22%] bg-black/90" />
        <div className="mx-[7%] mt-[7%] flex h-[18%] items-center rounded-sm bg-slate-100 px-3 text-slate-800"><span className="flex-1 truncate font-serif italic text-slate-400">{name}</span><span className="border-l border-slate-300 pl-3 font-mono text-sm">{cvv}</span></div>
        <div className="mx-[7%] mt-2 text-right text-[8px] tracking-widest text-slate-400">SECURITY CODE</div>
        <p className="absolute bottom-[8%] left-[7%] text-[9px] text-slate-400">StageLink · Demo card preview</p>
      </div>
    </motion.div>
  </div>;
}
