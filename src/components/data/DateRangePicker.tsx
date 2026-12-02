import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Ô chọn khoảng ngày kiểu Shopee: 1 nút gọn, bấm mở bảng
 * - Bên trái: chọn nhanh (Hôm nay, Hôm qua, 1 tuần qua, 1 tháng qua, 3 tháng qua, Tháng này, Tất cả)
 * - Bên phải: 2 tháng liền nhau, bấm ngày bắt đầu rồi ngày kết thúc
 * Ngày dạng 'YYYY-MM-DD'; chuỗi rỗng = không giới hạn.
 */
interface Props {
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
  className?: string;
  /** Cho phép chọn ngày tương lai (mặc định: không) */
  allowFuture?: boolean;
}

const FMT = 'YYYY-MM-DD';
const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

type PresetKey = 'today' | 'yesterday' | 'week' | 'month30' | 'month90' | 'thisMonth' | 'all';
const PRESETS: { key: PresetKey; label: string; range: () => [string, string] }[] = [
  { key: 'today', label: 'Hôm nay', range: () => [dayjs().format(FMT), dayjs().format(FMT)] },
  {
    key: 'yesterday',
    label: 'Hôm qua',
    range: () => [dayjs().subtract(1, 'day').format(FMT), dayjs().subtract(1, 'day').format(FMT)],
  },
  { key: 'week', label: '1 tuần qua', range: () => [dayjs().subtract(6, 'day').format(FMT), dayjs().format(FMT)] },
  { key: 'month30', label: '1 tháng qua', range: () => [dayjs().subtract(29, 'day').format(FMT), dayjs().format(FMT)] },
  { key: 'month90', label: '3 tháng qua', range: () => [dayjs().subtract(89, 'day').format(FMT), dayjs().format(FMT)] },
  { key: 'thisMonth', label: 'Tháng này', range: () => [dayjs().startOf('month').format(FMT), dayjs().format(FMT)] },
  { key: 'all', label: 'Tất cả', range: () => ['', ''] },
];

function presetOf(start: string, end: string): PresetKey | null {
  return PRESETS.find((p) => {
    const [s, e] = p.range();
    return s === start && e === end;
  })?.key ?? null;
}

function monthDays(month: Dayjs): (Dayjs | null)[] {
  const first = month.startOf('month');
  const cells: (Dayjs | null)[] = Array(first.day()).fill(null);
  for (let d = 0; d < month.daysInMonth(); d++) cells.push(first.add(d, 'day'));
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function DateRangePicker({ start, end, onChange, className, allowFuture = false }: Props) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<string | null>(null); // ngày bắt đầu đang chọn dở
  const [hover, setHover] = useState<string | null>(null);
  // Tháng bên phải đang hiển thị (bên trái = tháng trước đó)
  const [rightMonth, setRightMonth] = useState(() => dayjs(end || undefined).startOf('month'));
  const boxRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // Bảng chọn hiển thị ở lớp trên cùng (không bị khung cha cắt mất), đặt ngay dưới nút
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const today = dayjs().format(FMT);

  useEffect(() => {
    if (!open) return;
    setAnchor(null);
    setHover(null);
    setRightMonth(dayjs(end || undefined).startOf('month'));
    const place = () => {
      const r = boxRef.current?.getBoundingClientRect();
      if (!r) return;
      const popW = window.innerWidth >= 768 ? 640 : 360;
      setPos({ top: r.bottom + 6, left: Math.max(12, Math.min(r.left, window.innerWidth - popW - 12)) });
    };
    place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (boxRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const active = presetOf(start, end);
  const label = useMemo(() => {
    if (!start && !end) return 'Tất cả thời gian';
    const f = (d: string) => (d ? dayjs(d).format('DD/MM/YYYY') : '...');
    return start === end ? f(start) : `${f(start)} - ${f(end)}`;
  }, [start, end]);

  // Khoảng đang tô: đang chọn dở → từ anchor tới ngày đang trỏ chuột; xong → start..end
  const [lo, hi] = useMemo(() => {
    if (anchor) {
      const other = hover || anchor;
      return anchor <= other ? [anchor, other] : [other, anchor];
    }
    return [start, end];
  }, [anchor, hover, start, end]);

  const pick = (d: string) => {
    if (!anchor) {
      setAnchor(d);
      return;
    }
    const [s, e] = anchor <= d ? [anchor, d] : [d, anchor];
    onChange(s, e);
    setAnchor(null);
    setOpen(false);
  };

  const renderMonth = (month: Dayjs, side: 'left' | 'right') => (
    <div className="w-[224px] sm:w-[238px]">
      <div className="flex items-center justify-between h-8 mb-1">
        <div className="flex items-center gap-0.5 w-12">
          {side === 'left' && (
            <>
              <NavBtn title="Năm trước" onClick={() => setRightMonth((m) => m.subtract(1, 'year'))}>
                <ChevronsLeft size={15} />
              </NavBtn>
              <NavBtn title="Tháng trước" onClick={() => setRightMonth((m) => m.subtract(1, 'month'))}>
                <ChevronLeft size={15} />
              </NavBtn>
            </>
          )}
        </div>
        <span className="text-sm font-semibold text-foreground">
          Tháng {month.month() + 1} {month.year()}
        </span>
        <div className="flex items-center justify-end gap-0.5 w-12">
          {side === 'right' && (
            <>
              <NavBtn title="Tháng sau" onClick={() => setRightMonth((m) => m.add(1, 'month'))}>
                <ChevronRight size={15} />
              </NavBtn>
              <NavBtn title="Năm sau" onClick={() => setRightMonth((m) => m.add(1, 'year'))}>
                <ChevronsRight size={15} />
              </NavBtn>
            </>
          )}
        </div>
      </div>
      <div className="grid grid-cols-7 text-center">
        {WEEKDAYS.map((w) => (
          <div key={w} className="h-8 flex items-center justify-center text-xs font-medium text-muted-foreground">
            {w}
          </div>
        ))}
        {monthDays(month).map((d, i) => {
          if (!d) return <div key={i} className="h-8" />;
          const iso = d.format(FMT);
          const disabled = !allowFuture && iso > today;
          const isEdge = !!lo && (iso === lo || iso === hi);
          const inRange = !!lo && !!hi && iso > lo && iso < hi;
          return (
            <div key={i} className={cn('h-8 flex items-center justify-center', inRange && 'bg-primary/10')}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => pick(iso)}
                onMouseEnter={() => anchor && setHover(iso)}
                className={cn(
                  'h-8 w-8 rounded-md text-sm tabular-nums transition-colors',
                  disabled && 'text-muted-foreground/40 cursor-not-allowed',
                  !disabled && !isEdge && 'text-foreground hover:bg-primary/15',
                  isEdge && 'bg-primary text-primary-foreground font-semibold',
                  iso === today && !isEdge && 'text-rose-500 font-semibold',
                )}
              >
                {d.date()}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div ref={boxRef} className={cn('relative shrink-0', className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'h-8 pl-2.5 pr-2 flex items-center gap-2 rounded-lg border text-sm transition-all whitespace-nowrap',
          open ? 'border-primary ring-2 ring-primary/20 bg-background' : 'border-border/60 bg-muted/40 hover:bg-muted/60',
        )}
        title="Chọn khoảng ngày"
      >
        <Calendar size={14} className="text-primary shrink-0" />
        <span className="text-xs text-muted-foreground hidden xl:inline">Thời gian:</span>
        <span className="font-medium text-foreground tabular-nums">{label}</span>
        {start || end ? (
          <span
            role="button"
            tabIndex={-1}
            title="Bỏ lọc ngày"
            onClick={(e) => {
              e.stopPropagation();
              onChange('', '');
            }}
            className="p-0.5 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10"
          >
            <X size={13} />
          </span>
        ) : (
          <ChevronDown size={14} className="text-muted-foreground" />
        )}
      </button>

      {open && pos && createPortal(
        <div
          ref={popRef}
          style={{ position: 'fixed', top: pos.top, left: pos.left }}
          className="z-[1000] flex rounded-xl border border-border bg-popover shadow-xl max-w-[calc(100vw-24px)] max-h-[calc(100vh-24px)] overflow-auto"
        >
          {/* Chọn nhanh */}
          <div className="w-24 sm:w-28 shrink-0 border-r border-border py-2">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => {
                  const [s, e] = p.range();
                  onChange(s, e);
                  setOpen(false);
                }}
                className={cn(
                  'w-full text-left px-3 py-1.5 text-sm transition-colors',
                  active === p.key ? 'text-primary font-semibold bg-primary/5' : 'text-foreground hover:bg-muted',
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          {/* Lịch 2 tháng */}
          <div className="p-2.5 sm:p-3">
            <div className="flex gap-5">
              <div className="hidden md:block">{renderMonth(rightMonth.subtract(1, 'month'), 'left')}</div>
              {renderMonth(rightMonth, 'right')}
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">
              {anchor
                ? `Từ ${dayjs(anchor).format('DD/MM/YYYY')} — bấm ngày kết thúc`
                : 'Bấm ngày bắt đầu, rồi bấm ngày kết thúc'}
            </p>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function NavBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted"
    >
      {children}
    </button>
  );
}
