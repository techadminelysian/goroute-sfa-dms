import React, { useEffect, useState } from 'react';

export interface CompanyLogoProps {
  logoUrl?: string | null;
  name?: string | null;
  code?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<CompanyLogoProps['size']>, { box: string; text: string }> = {
  xs: { box: 'w-6 h-6 rounded-md', text: 'text-[9px]' },
  sm: { box: 'w-8 h-8 rounded-lg', text: 'text-[10px]' },
  md: { box: 'w-10 h-10 rounded-xl', text: 'text-xs' },
  lg: { box: 'w-14 h-14 rounded-xl', text: 'text-sm' },
  xl: { box: 'w-16 h-16 rounded-2xl', text: 'text-base' },
};

export function getCompanyMonogram(name?: string | null, code?: string | null): string {
  const cleanName = (name || '').trim();
  if (cleanName) {
    const words = cleanName.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      const first = words[0].replace(/[^a-zA-Z0-9]/g, '').charAt(0);
      const second = words[1].replace(/[^a-zA-Z0-9]/g, '').charAt(0);
      const initials = `${first}${second}`.toUpperCase();
      if (initials.length === 2) return initials;
    }
    const alphaName = cleanName.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (alphaName.length >= 2) return alphaName.slice(0, 2);
  }

  const cleanCode = (code || '').trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (cleanCode.length >= 2) return cleanCode.slice(0, 2);
  if (cleanCode.length === 1) return cleanCode;
  if (cleanName.length === 1) return cleanName.toUpperCase();
  return 'CO';
}

export const CompanyLogo: React.FC<CompanyLogoProps> = ({
  logoUrl,
  name,
  code,
  size = 'md',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const trimmedUrl = (logoUrl || '').trim();

  useEffect(() => {
    setImgError(false);
  }, [trimmedUrl]);

  const dims = SIZE_CLASSES[size];
  const monogram = getCompanyMonogram(name, code);

  return (
    <div
      className={`${dims.box} bg-white border border-[#E2E8F0] shrink-0 overflow-hidden flex items-center justify-center shadow-xs ${className}`}
      title={name || code || 'Principal Company'}
    >
      {trimmedUrl && !imgError ? (
        <img
          src={trimmedUrl}
          alt={name ? `${name} logo` : 'Company logo'}
          className="w-full h-full object-contain p-1"
          loading="lazy"
          onError={() => setImgError(true)}
        />
      ) : (
        <span
          className={`${dims.text} font-bold tracking-tight text-slate-700 select-none font-mono leading-none`}
        >
          {monogram}
        </span>
      )}
    </div>
  );
};
