import React from 'react';

export interface GroPulseLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  alt?: string;
}

const SIZE_CLASSES: Record<NonNullable<GroPulseLogoProps['size']>, string> = {
  sm: 'w-8 h-8 rounded-lg p-1',
  md: 'w-9 h-9 rounded-lg p-1',
  lg: 'w-10 h-10 rounded-xl p-1',
};

export const GroPulseLogo: React.FC<GroPulseLogoProps> = ({
  size = 'md',
  className = '',
  alt = 'GroPulse Logo',
}) => {
  return (
    <div
      className={`${SIZE_CLASSES[size]} bg-white border border-slate-200/90 dark:border-white/15 shrink-0 overflow-hidden flex items-center justify-center shadow-xs ${className}`}
    >
      <img
        src="/assets/aistudio/Aixper_Logo_1_bce1791c.png"
        alt={alt}
        draggable={false}
        className="w-full aspect-[459/388] object-contain select-none"
        style={{
          clipPath: 'inset(0 2% 0 0)',
          transform: 'translateY(4%) scale(1.04)',
        }}
      />
    </div>
  );
};
