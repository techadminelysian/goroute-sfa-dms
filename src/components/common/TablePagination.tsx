import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { THEME_CLASSES } from '../../theme/tokens';

export const ALLOWED_PAGE_SIZES = [10, 20, 30] as const;
export type AllowedPageSize = (typeof ALLOWED_PAGE_SIZES)[number];

interface TablePaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: AllowedPageSize;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: AllowedPageSize) => void;
  itemLabel?: string;
  className?: string;
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'orders',
  className = '',
}) => {
  if (totalItems <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startItem = (safePage - 1) * pageSize + 1;
  const endItem = Math.min(safePage * pageSize, totalItems);

  return (
    <div
      className={`px-4 py-3 border-t border-border bg-muted/40 flex flex-wrap items-center justify-between gap-3 text-xs ${className}`}
    >
      {/* Left: Item Count Summary */}
      <div className="text-fg-muted tabular-nums">
        Showing{' '}
        <strong className="text-fg-emphasized">
          {startItem}–{endItem}
        </strong>{' '}
        of <strong className="text-fg-emphasized">{totalItems}</strong> {itemLabel}
      </div>

      {/* Right: Rows Per Page Selector + Page Navigation */}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-fg-muted">
          <span className="font-medium">Rows per page:</span>
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => {
              const nextSize = Number(e.target.value) as AllowedPageSize;
              if (ALLOWED_PAGE_SIZES.includes(nextSize)) {
                onPageSizeChange(nextSize);
              }
            }}
            className={`${THEME_CLASSES.select} !py-1 !px-2 font-semibold tabular-nums cursor-pointer`}
          >
            {ALLOWED_PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            disabled={safePage <= 1}
            className={`${THEME_CLASSES.buttonSecondary} !px-2.5 !py-1`}
          >
            <ChevronLeft size={14} />
            <span>Previous</span>
          </button>

          <span className="px-2.5 py-1 text-fg-muted font-medium tabular-nums">
            Page <strong className="text-fg-emphasized">{safePage}</strong> of{' '}
            <strong className="text-fg-emphasized">{totalPages}</strong>
          </span>

          <button
            type="button"
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            disabled={safePage >= totalPages}
            className={`${THEME_CLASSES.buttonSecondary} !px-2.5 !py-1`}
          >
            <span>Next</span>
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
