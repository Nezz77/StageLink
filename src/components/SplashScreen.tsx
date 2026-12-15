import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

interface SplashScreenProps {
  canReveal: boolean;
  onComplete: () => void;
}

const minimumSplashMs = 2000;
const maximumSplashMs = 15000;

export default function SplashScreen({ canReveal, onComplete }: SplashScreenProps) {
  const [progress, setProgress] = useState(0);
  const [logoReady, setLogoReady] = useState(false);
  const logo = useRef<HTMLImageElement>(null);
  const completed = useRef(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const timer = window.setTimeout(onComplete, 0);
      return () => window.clearTimeout(timer);
    }
    if (logo.current?.complete) setLogoReady(true);
    const started = performance.now();
    const progressTimer = window.setInterval(() => {
      setProgress(Math.min(Math.floor((performance.now() - started) / (minimumSplashMs / 95)), 95));
    }, 40);
    const deadline = window.setTimeout(() => {
      if (!completed.current) {
        completed.current = true;
        onComplete();
      }
    }, maximumSplashMs);
    return () => {
      window.clearInterval(progressTimer);
      window.clearTimeout(deadline);
    };
  }, [onComplete]);

  useEffect(() => {
    if (progress === 95 && logoReady && canReveal && !completed.current) {
      completed.current = true;
      onComplete();
    }
  }, [canReveal, logoReady, onComplete, progress]);

  return (
    <motion.div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black"
      role="status"
      initial={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, transition: { duration: 1.15, ease: [0.22, 1, 0.36, 1] } }}
    >
      <div className="mb-6">
        <motion.img
          ref={logo}
          layoutId="stagelink-logo"
          src="/stagelink-loading-logo.webp"
          width={768}
          height={512}
          alt="StageLink"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          onLoad={() => setLogoReady(true)}
          onError={() => setLogoReady(true)}
          className="h-auto w-64 md:w-80 object-contain"
          transition={{ layout: { type: 'spring', stiffness: 52, damping: 19, mass: 1.25 } }}
          style={{ filter: 'drop-shadow(0 0 24px rgba(124,58,237,0.6)) drop-shadow(0 0 48px rgba(245,158,11,0.2))' }}
        />
      </div>

      <motion.p
        className="text-slate-400 text-sm tracking-[0.3em] uppercase font-medium mb-8"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.4, duration: 0.6 }}
      >
        People &nbsp;|&nbsp; Talent &nbsp;|&nbsp; Events
      </motion.p>

      {/* Progress Bar Container */}
      <div className="w-64 md:w-96 h-1 bg-white/10 rounded-full overflow-hidden">
        {/* Progress Fill */}
        <motion.div
          className="h-full bg-violet-500 rounded-full"
          initial={{ width: '0%' }}
          animate={{ width: `${progress}%` }}
          transition={{ ease: "linear" }}
        />
      </div>
      
      {/* Loading Text */}
      <motion.div 
        className="mt-4 text-xs text-slate-500 font-mono tracking-widest uppercase"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5, duration: 1 }}
      >
        Connecting...
      </motion.div>
    </motion.div>
  );
}
