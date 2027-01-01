import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';

interface SafeConfettiProps {
  burstId: number;
  onComplete?: () => void;
}

interface Particle {
  id: number;
  x: number[];
  y: number[];
  rotate: number[];
  scaleX: number[];
  scaleY: number[];
  opacity: number[];
  times: number[];
  delay: number;
  duration: number;
  colorClass: string;
  sizeClass: string;
  shapeClass: string;
}

const TOTAL_DURATION_MS = 2500;
const TOTAL_DURATION_S = TOTAL_DURATION_MS / 1000;
const SAMPLE_COUNT = 25; // 26 keyframes (every ~0.1s) for smooth continuous arcs & flutter
const SIM_DT = 0.01;

const COLORS = [
  'bg-[#26ccff]',
  'bg-[#a25afd]',
  'bg-[#ff5e7e]',
  'bg-[#88ff5a]',
  'bg-[#fcff42]',
  'bg-[#ffa62d]',
  'bg-[#ff36ff]',
];

const SIZES = ['w-2 h-2', 'w-2.5 h-1.5', 'w-3 h-1.5', 'w-2 h-2.5'];

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * Lightweight DOM/transform confetti burst.
 * Avoids canvas-confetti's default OffscreenCanvas + Web Worker pipeline,
 * which can crash the GPU compositor and turn the screen white on some
 * Android devices (e.g., AQUOS sense9).
 */
export const SafeConfetti: React.FC<SafeConfettiProps> = ({ burstId, onComplete }) => {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    setReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);

  const particles = useMemo<Particle[]>(() => {
    if (typeof window === 'undefined') return [];

    const isMobile = window.innerWidth <= 640;
    const count = isMobile ? 42 : 64;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxRise = vh * 0.54;
    const maxSpread = Math.min(vw * 0.46, 360);

    return Array.from({ length: count }, (_, idx) => {
      // Distribute angles naturally in an upward fan (-58deg to +58deg)
      const angleBase = ((idx + 0.5) / count - 0.5) * 2; // -1 to 1
      const jitter = (Math.random() - 0.5) * 0.28;
      const clampedNorm = Math.max(-1, Math.min(1, angleBase + jitter));
      const angle = clampedNorm * 1.02; // ~±58.4 deg

      const speedScale = 0.72 + Math.random() * 0.42;
      const delay = Math.random() * 0.04;
      const duration = TOTAL_DURATION_S - delay;

      // Energetic upward launch: even outer particles soar high into a wide umbrella
      let vx = Math.sin(angle) * maxSpread * 3.85 * speedScale;
      let vy = -(0.68 + 0.32 * Math.cos(angle)) * maxRise * 4.25 * speedScale;
      let x = 0;
      let y = 0;

      // Paper-like air resistance & terminal fall properties
      const dragAscent = 3.15 + Math.random() * 0.45;
      const dragFall = 2.1 + Math.random() * 0.4;
      const gravityAscent = 580;
      const gravityFall = 285 + Math.random() * 115;

      // Flutter parameters (gentle left-right leaf sway + subtle air-catch lift)
      const flutterFreq = 4.4 + Math.random() * 2.8;
      const flutterPhase = Math.random() * Math.PI * 2;
      const swayAmp = 48 + Math.random() * 52;
      const liftAmp = 22 + Math.random() * 22;

      // Spin during launch that smoothly transitions into fluttering tilt
      const spinDir = clampedNorm >= 0 ? 1 : -1;
      const initialSpinRate = spinDir * (380 + Math.random() * 340);
      let angleZ = Math.random() * 40 - 20;

      // Simulated paper flip via scaleX/scaleY (compositor-safe alternative to 3D rotateX/Y)
      const flipFreq = 5.2 + Math.random() * 4.0;
      const flipPhase = Math.random() * Math.PI * 2;
      const isCircle = idx % 3 === 0;
      const isHorizontalFlip = idx % 2 === 0;

      const xs: number[] = [];
      const ys: number[] = [];
      const rotates: number[] = [];
      const scaleXs: number[] = [];
      const scaleYs: number[] = [];
      const opacities: number[] = [];
      const times: number[] = [];

      const totalSteps = Math.round(duration / SIM_DT);
      let nextSampleIdx = 0;

      for (let step = 0; step <= totalSteps; step++) {
        const t = step * SIM_DT;
        const progress = Math.min(1, t / duration);

        const targetProgress = nextSampleIdx / SAMPLE_COUNT;
        if (step === totalSteps || (nextSampleIdx < SAMPLE_COUNT && progress >= targetProgress - 1e-6)) {
          const flipValue = Math.cos(flipFreq * t + flipPhase);
          const paperFlip = 0.22 + 0.78 * Math.abs(flipValue); // avoid disappearing into zero-width slivers
          const launchPop = smoothstep(0, 0.14, t);
          const baseScale = 0.45 + 0.55 * launchPop;

          // Smooth fade out in the last ~38% of flight so it disappears cleanly at 2.5s
          const fadeOut = 1 - smoothstep(0.6, 1.0, progress);

          xs.push(x);
          ys.push(y);
          rotates.push(angleZ);
          scaleXs.push(isCircle || !isHorizontalFlip ? baseScale : baseScale * paperFlip);
          scaleYs.push(isCircle || isHorizontalFlip ? baseScale : baseScale * paperFlip);
          opacities.push(fadeOut);
          times.push(step === totalSteps ? 1 : progress);

          nextSampleIdx++;
        }

        if (step === totalSteps) break;

        // Exponential air drag & gravity
        const ascending = vy < 0;
        const drag = ascending ? dragAscent : dragFall;
        const gravity = ascending ? gravityAscent : gravityFall;

        vx *= Math.exp(-drag * SIM_DT);
        vy = vy * Math.exp(-drag * SIM_DT) + gravity * SIM_DT;

        // Smoothly introduce fluttering paper sway as upward momentum decays
        const flutterBlend = smoothstep(0.28, 0.85, t);
        const swayPhase = flutterFreq * t + flutterPhase;
        const swayVx = Math.cos(swayPhase) * swayAmp * flutterBlend;
        const flutterLift = Math.abs(Math.cos(swayPhase)) * liftAmp * flutterBlend;

        x += (vx + swayVx) * SIM_DT;
        y += (vy - flutterLift) * SIM_DT;

        // Fast launch tumble slows into gentle rocking aligned with horizontal sway
        const spinDecay = Math.exp(-2.4 * t);
        const rockRate = Math.cos(swayPhase) * 95 * flutterBlend;
        angleZ += (initialSpinRate * spinDecay + rockRate) * SIM_DT;
      }

      return {
        id: idx,
        x: xs,
        y: ys,
        rotate: rotates,
        scaleX: scaleXs,
        scaleY: scaleYs,
        opacity: opacities,
        times,
        delay,
        duration,
        colorClass: COLORS[idx % COLORS.length],
        sizeClass: isCircle ? 'w-2 h-2' : SIZES[idx % SIZES.length],
        shapeClass: isCircle ? 'rounded-full' : 'rounded-[1px]',
      };
    });
  }, [burstId]);

  useEffect(() => {
    if (reducedMotion) {
      onComplete?.();
      return;
    }
    const timer = window.setTimeout(() => {
      onComplete?.();
    }, TOTAL_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [burstId, onComplete, reducedMotion]);

  if (reducedMotion || particles.length === 0) {
    return null;
  }

  return (
    <div
      key={burstId}
      aria-hidden="true"
      className="fixed inset-0 z-[100] pointer-events-none overflow-hidden"
    >
      {particles.map((p) => (
        <motion.span
          key={p.id}
          initial={{ x: 0, y: 0, scaleX: 0.45, scaleY: 0.45, rotate: p.rotate[0] ?? 0, opacity: 1 }}
          animate={{
            x: p.x,
            y: p.y,
            rotate: p.rotate,
            scaleX: p.scaleX,
            scaleY: p.scaleY,
            opacity: p.opacity,
          }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            times: p.times,
            ease: 'linear',
          }}
          className={`absolute left-1/2 top-[65%] ${p.colorClass} ${p.sizeClass} ${p.shapeClass}`}
        />
      ))}
    </div>
  );
};
