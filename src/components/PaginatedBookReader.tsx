import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import type { ReaderThemePalette } from '../utils/readerThemes';

export interface PaginatedBookReaderHandle {
  nextPage: () => void;
  prevPage: () => void;
  goToStep: (step: number) => void;
  goToParagraph: (paraIdx: number) => void;
}

interface PaginatedBookReaderProps {
  pageMode: 'single' | 'double';
  chapterId: string;
  novelTitle: string;
  chapterTitle: string;
  theme: ReaderThemePalette;
  zenMode: boolean;
  isLoading?: boolean;
  hasPrevChapter: boolean;
  hasNextChapter: boolean;
  initialEdge?: 'first' | 'last';
  initialParaIndex?: number | null;
  layoutKey: string;
  onRequestPrevChapter: () => void;
  onRequestNextChapter: () => void;
  onPageProgress?: (percent: number, firstVisibleParaIdx: number | null) => void;
  children: React.ReactNode;
}

export const PaginatedBookReader = forwardRef<
  PaginatedBookReaderHandle,
  PaginatedBookReaderProps
>(
  (
    {
      pageMode,
      chapterId,
      novelTitle,
      chapterTitle,
      theme,
      zenMode,
      isLoading = false,
      hasPrevChapter,
      hasNextChapter,
      initialEdge = 'first',
      initialParaIndex = null,
      layoutKey,
      onRequestPrevChapter,
      onRequestNextChapter,
      onPageProgress,
      children,
    },
    ref
  ) => {
    const outerFrameRef = useRef<HTMLDivElement>(null);
    const viewportRef = useRef<HTMLDivElement>(null);
    const columnsRef = useRef<HTMLDivElement>(null);
    const swipeRef = useRef<{ x: number; y: number; time: number; ignored: boolean } | null>(null);
    const wheelLockRef = useRef(0);
    const pendingInitialApplyRef = useRef<{
      chapterId: string;
      edge: 'first' | 'last';
      paraIdx: number | null;
    } | null>({
      chapterId,
      edge: initialEdge,
      paraIdx: initialParaIndex,
    });
    const lastProgressEmitRef = useRef<{ pct: number; para: number | null }>({
      pct: -1,
      para: null,
    });

    const [dims, setDims] = useState<{ width: number; height: number }>({
      width: 960,
      height: 560,
    });
    const [totalCols, setTotalCols] = useState(1);
    const [currentStep, setCurrentStep] = useState(0);
    const [animateSlide, setAnimateSlide] = useState(false);
    const [flipFx, setFlipFx] = useState<{ dir: 'next' | 'prev'; nonce: number } | null>(null);
    const flipTimerRef = useRef<number | null>(null);

    const initialEdgeRef = useRef(initialEdge);
    const initialParaIndexRef = useRef(initialParaIndex);
    initialEdgeRef.current = initialEdge;
    initialParaIndexRef.current = initialParaIndex;

    const isSpread = pageMode === 'double' && dims.width >= 720;
    const stepSize = isSpread ? 2 : 1;
    const gutter = isSpread ? 68 : 48;
    const colWidth = isSpread
      ? Math.max(240, Math.floor((dims.width - gutter) / 2))
      : Math.max(240, dims.width);
    const stride = colWidth + gutter;
    const totalSteps = Math.max(1, Math.ceil(totalCols / stepSize));

    // Reset target synchronously when chapterId changes (before measurement useLayoutEffect runs)
    useLayoutEffect(() => {
      pendingInitialApplyRef.current = {
        chapterId,
        edge: initialEdgeRef.current,
        paraIdx: initialParaIndexRef.current,
      };
      lastProgressEmitRef.current = { pct: -1, para: null };
      setAnimateSlide(false);
      setCurrentStep(0);
      setFlipFx(null);
    }, [chapterId]);

    // Measure exact available viewport dimensions
    const measureViewport = useCallback(() => {
      const vp = viewportRef.current;
      if (!vp) return;
      const w = Math.max(240, Math.floor(vp.clientWidth));
      const h = Math.max(280, Math.floor(vp.clientHeight));
      setDims((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    }, []);

    useLayoutEffect(() => {
      measureViewport();
      const vp = viewportRef.current;
      if (!vp || typeof ResizeObserver === 'undefined') {
        window.addEventListener('resize', measureViewport);
        return () => window.removeEventListener('resize', measureViewport);
      }
      const ro = new ResizeObserver(() => measureViewport());
      ro.observe(vp);
      return () => ro.disconnect();
    }, [measureViewport, zenMode, pageMode]);

    // Measure total generated columns after content / fonts / layout change
    const measureColumns = useCallback(() => {
      if (isLoading) return;
      const el = columnsRef.current;
      if (!el || stride <= 0) return;
      const rawScrollW = el.scrollWidth;
      // Subtract small subpixel tolerance so trailing rounding never creates a phantom blank page
      const computedCols = Math.max(1, Math.ceil((rawScrollW - 16) / stride));
      const nextTotalSteps = Math.max(1, Math.ceil(computedCols / stepSize));

      setTotalCols(computedCols);

      const pending = pendingInitialApplyRef.current;
      if (pending && pending.chapterId === chapterId) {
        pendingInitialApplyRef.current = null;
        if (pending.edge === 'last') {
          setAnimateSlide(false);
          setCurrentStep(Math.max(0, nextTotalSteps - 1));
          return;
        }
        if (pending.paraIdx !== null && pending.paraIdx >= 0) {
          const paraEl = el.querySelector<HTMLElement>(`[data-para-index="${pending.paraIdx}"]`);
          if (paraEl) {
            const colIdx = Math.max(0, Math.floor((paraEl.offsetLeft + 4) / stride));
            const targetStep = Math.min(nextTotalSteps - 1, Math.floor(colIdx / stepSize));
            setAnimateSlide(false);
            setCurrentStep(targetStep);
            return;
          }
        }
        setAnimateSlide(false);
        setCurrentStep(0);
        return;
      }

      setCurrentStep((prev) => Math.min(prev, Math.max(0, nextTotalSteps - 1)));
    }, [stride, stepSize, chapterId, isLoading]);

    useLayoutEffect(() => {
      measureColumns();
      const raf1 = window.requestAnimationFrame(measureColumns);
      const timer = window.setTimeout(measureColumns, 160);
      let cancelled = false;
      if (document.fonts && document.fonts.ready) {
        void document.fonts.ready.then(() => {
          if (!cancelled) measureColumns();
        });
      }
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(raf1);
        window.clearTimeout(timer);
      };
    }, [measureColumns, layoutKey, dims.width, dims.height, isSpread, isLoading]);

    // Trigger clean 3D page-flip overlay
    const triggerFlip = useCallback((dir: 'next' | 'prev') => {
      if (flipTimerRef.current !== null) {
        window.clearTimeout(flipTimerRef.current);
      }
      setFlipFx({ dir, nonce: Date.now() });
      flipTimerRef.current = window.setTimeout(() => {
        flipTimerRef.current = null;
        setFlipFx(null);
      }, 390);
    }, []);

    useEffect(() => {
      return () => {
        if (flipTimerRef.current !== null) {
          window.clearTimeout(flipTimerRef.current);
        }
      };
    }, []);

    const goToStep = useCallback(
      (targetStep: number) => {
        const clamped = Math.min(Math.max(0, targetStep), Math.max(0, totalSteps - 1));
        setCurrentStep((prev) => {
          if (clamped === prev) return prev;
          setAnimateSlide(true);
          triggerFlip(clamped > prev ? 'next' : 'prev');
          return clamped;
        });
      },
      [totalSteps, triggerFlip]
    );

    const nextPage = useCallback(() => {
      if (currentStep < totalSteps - 1) {
        setAnimateSlide(true);
        setCurrentStep((s) => Math.min(totalSteps - 1, s + 1));
        triggerFlip('next');
      } else if (hasNextChapter) {
        onRequestNextChapter();
      }
    }, [currentStep, totalSteps, hasNextChapter, onRequestNextChapter, triggerFlip]);

    const prevPage = useCallback(() => {
      if (currentStep > 0) {
        setAnimateSlide(true);
        setCurrentStep((s) => Math.max(0, s - 1));
        triggerFlip('prev');
      } else if (hasPrevChapter) {
        onRequestPrevChapter();
      }
    }, [currentStep, hasPrevChapter, onRequestPrevChapter, triggerFlip]);

    const goToParagraph = useCallback(
      (paraIdx: number) => {
        const el = columnsRef.current;
        if (!el || stride <= 0) return;
        const paraEl = el.querySelector<HTMLElement>(`[data-para-index="${paraIdx}"]`);
        if (!paraEl) return;
        const colIdx = Math.max(0, Math.floor((paraEl.offsetLeft + 4) / stride));
        const targetStep = Math.min(totalSteps - 1, Math.floor(colIdx / stepSize));
        goToStep(targetStep);
      },
      [stride, totalSteps, stepSize, goToStep]
    );

    useImperativeHandle(
      ref,
      () => ({
        nextPage,
        prevPage,
        goToStep,
        goToParagraph,
      }),
      [nextPage, prevPage, goToStep, goToParagraph]
    );

    // Emit reading progress & first visible paragraph whenever page changes
    useEffect(() => {
      if (!onPageProgress || isLoading) return;
      const lastVisibleCol = Math.min(totalCols, (currentStep + 1) * stepSize);
      const pct = totalCols > 0 ? Math.min(100, Math.round((lastVisibleCol / totalCols) * 100)) : 0;

      let firstPara: number | null = null;
      const el = columnsRef.current;
      if (el && stride > 0) {
        const viewLeft = currentStep * stepSize * stride;
        const paraNodes = el.querySelectorAll<HTMLElement>('[data-para-index]');
        for (let i = 0; i < paraNodes.length; i++) {
          const node = paraNodes[i];
          if (node.offsetLeft >= viewLeft - 8) {
            const parsed = Number(node.getAttribute('data-para-index'));
            if (Number.isFinite(parsed) && parsed >= 0) {
              firstPara = parsed;
              break;
            }
          }
        }
      }

      if (
        lastProgressEmitRef.current.pct !== pct ||
        lastProgressEmitRef.current.para !== firstPara
      ) {
        lastProgressEmitRef.current = { pct, para: firstPara };
        onPageProgress(pct, firstPara);
      }
    }, [currentStep, totalCols, stepSize, stride, isLoading, onPageProgress]);

    // Touch swipe left / right to flip entire page or spread
    const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      const ignored = Boolean(target?.closest('button, a, input, select, textarea, label'));
      swipeRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        time: Date.now(),
        ignored,
      };
    };

    const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
      const start = swipeRef.current;
      swipeRef.current = null;
      if (!start || start.ignored || e.changedTouches.length !== 1) return;
      const selection = window.getSelection?.();
      if (selection && selection.toString().trim().length > 0) return;

      const dx = e.changedTouches[0].clientX - start.x;
      const dy = e.changedTouches[0].clientY - start.y;
      const dt = Date.now() - start.time;
      if (dt < 650 && Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) nextPage();
        else prevPage();
      }
    };

    // Throttled mouse wheel flip inside book frame
    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('textarea, select, input, [role="dialog"]')) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 16) return;
      const now = Date.now();
      if (now - wheelLockRef.current < 340) return;
      wheelLockRef.current = now;
      if (delta > 0) {
        if (currentStep < totalSteps - 1 || hasNextChapter) {
          e.preventDefault();
          nextPage();
        }
      } else if (currentStep > 0 || hasPrevChapter) {
        e.preventDefault();
        prevPage();
      }
    };

    const translateX = currentStep * stepSize * stride;
    const leftPageNum = currentStep * stepSize + 1;
    const rightPageNum = Math.min(totalCols, leftPageNum + stepSize - 1);
    const pageLabel =
      leftPageNum === rightPageNum
        ? `Trang ${leftPageNum} / ${totalCols}`
        : `Trang ${leftPageNum}–${rightPageNum} / ${totalCols}`;
    const progressPct =
      totalCols > 0 ? Math.min(100, Math.round((rightPageNum / totalCols) * 100)) : 0;

    const frameHeightClass = zenMode
      ? 'h-[calc(100dvh-56px)]'
      : 'h-[calc(100dvh-190px)] min-h-[480px] max-h-[820px]';

    const spineShadowBg = theme.isDark
      ? 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.28) 38%, rgba(0,0,0,0.62) 50%, rgba(0,0,0,0.28) 62%, transparent 100%)'
      : 'linear-gradient(to right, transparent 0%, rgba(60,48,28,0.04) 36%, rgba(60,48,28,0.13) 49.5%, rgba(255,255,255,0.4) 50.5%, rgba(60,48,28,0.04) 64%, transparent 100%)';

    const flipSheetBg = theme.isDark
      ? 'linear-gradient(to right, rgba(255,255,255,0.03), rgba(0,0,0,0.45))'
      : 'linear-gradient(to right, rgba(255,252,245,0.92), rgba(220,210,190,0.85))';

    const canPrev = currentStep > 0 || hasPrevChapter;
    const canNext = currentStep < totalSteps - 1 || hasNextChapter;

    return (
      <div
        ref={outerFrameRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onWheel={handleWheel}
        style={{
          backgroundColor: theme.pageBg,
          color: theme.text,
          borderColor: theme.border,
          boxShadow: zenMode
            ? undefined
            : isSpread
            ? theme.isDark
              ? 'inset 0 0 0 1px rgba(255,255,255,0.03), -4px 0 0 -1px rgba(20,24,22,0.9), 4px 0 0 -1px rgba(20,24,22,0.9), 0 18px 44px -20px rgba(0,0,0,0.72)'
              : 'inset 0 0 0 1px rgba(84,70,44,0.04), -5px 0 0 -2px #f0e8da, -6px 0 0 -2px rgba(84,70,44,0.18), 5px 0 0 -2px #f0e8da, 6px 0 0 -2px rgba(84,70,44,0.18), 0 20px 44px -24px rgba(50,38,20,0.32)'
            : theme.isDark
            ? '0 14px 36px -18px rgba(0,0,0,0.7)'
            : '4px 0 0 -2px #f0e8da, 5px 0 0 -2px rgba(84,70,44,0.16), 0 16px 36px -22px rgba(50,38,20,0.25)',
        }}
        className={`relative flex flex-col overflow-hidden select-text transition-colors duration-200 ${frameHeightClass} ${
          zenMode ? 'w-full' : 'rounded-md border mx-auto w-full'
        }`}
      >
        {/* Top Running Book Header */}
        <div
          style={{ borderColor: theme.border, color: theme.muted }}
          className={`shrink-0 flex items-center justify-between gap-4 border-b text-[11px] font-medium tracking-wide ${
            isSpread ? 'px-10 sm:px-14 h-10' : 'px-6 sm:px-10 h-10'
          }`}
        >
          <span className="truncate opacity-80">{novelTitle}</span>
          {isSpread && (
            <span className="hidden md:block truncate opacity-80 text-right max-w-[45%]">
              {chapterTitle}
            </span>
          )}
          {!isSpread && (
            <span className="truncate opacity-75 text-right max-w-[50%]">{chapterTitle}</span>
          )}
        </div>

        {/* Center Book Spine Shadow (2-page Spread Mode on desktop) */}
        {isSpread && (
          <div
            aria-hidden="true"
            style={{ background: spineShadowBg }}
            className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-12 z-10"
          />
        )}

        {/* Paginated Viewport */}
        <div
          className={`relative flex-1 min-h-0 overflow-hidden ${
            isSpread ? 'px-8 sm:px-14 py-6 sm:py-8' : 'px-6 sm:px-12 py-6 sm:py-8'
          }`}
        >
          <div ref={viewportRef} className="relative w-full h-full overflow-hidden">
            {isLoading ? (
              <div className="h-full flex flex-col items-center justify-center gap-3 text-sm opacity-75">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Đang tải trang sách...</span>
              </div>
            ) : (
              <div
                ref={columnsRef}
                style={{
                  height: `${dims.height}px`,
                  columnWidth: `${colWidth}px`,
                  columnGap: `${gutter}px`,
                  columnFill: 'auto',
                  transform: `translate3d(-${translateX}px, 0, 0)`,
                  transition: animateSlide
                    ? 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1)'
                    : 'none',
                  willChange: 'transform',
                }}
                className="vmc-paginated-prose h-full"
              >
                {children}
              </div>
            )}

            {/* 3D Page-Flip Overlay Sheet */}
            {flipFx && (
              <div
                key={flipFx.nonce}
                aria-hidden="true"
                style={{
                  background: flipSheetBg,
                  borderLeft:
                    flipFx.dir === 'next' ? `1px solid ${theme.border}` : undefined,
                  borderRight:
                    flipFx.dir === 'prev' ? `1px solid ${theme.border}` : undefined,
                }}
                className={`pointer-events-none absolute inset-y-0 z-20 ${
                  isSpread
                    ? flipFx.dir === 'next'
                      ? 'left-1/2 right-0 vmc-flip-sheet-next'
                      : 'left-0 right-1/2 vmc-flip-sheet-prev'
                    : flipFx.dir === 'next'
                    ? 'inset-x-0 vmc-flip-sheet-next'
                    : 'inset-x-0 vmc-flip-sheet-prev'
                }`}
              />
            )}
          </div>

          {/* Left Edge Click-to-Flip Zone */}
          <button
            type="button"
            disabled={!canPrev}
            onClick={prevPage}
            aria-label={currentStep > 0 ? 'Lật về trang trước' : 'Về chương trước'}
            title={currentStep > 0 ? 'Trang trước (←)' : 'Chương trước (←)'}
            className="group absolute inset-y-0 left-0 w-12 sm:w-16 flex items-center justify-start pl-2 sm:pl-3 z-10 cursor-pointer disabled:cursor-default focus:outline-none"
          >
            {canPrev && (
              <span
                style={{
                  backgroundColor: theme.surfaceBg,
                  borderColor: theme.border,
                  color: theme.heading,
                }}
                className="p-1.5 rounded-full border shadow-sm opacity-0 group-hover:opacity-90 group-focus-visible:opacity-90 transition-opacity duration-150"
              >
                <ChevronLeft className="w-4 h-4" />
              </span>
            )}
          </button>

          {/* Right Edge Click-to-Flip Zone */}
          <button
            type="button"
            disabled={!canNext}
            onClick={nextPage}
            aria-label={currentStep < totalSteps - 1 ? 'Lật sang trang tiếp' : 'Sang chương sau'}
            title={currentStep < totalSteps - 1 ? 'Trang sau (→)' : 'Chương sau (→)'}
            className="group absolute inset-y-0 right-0 w-12 sm:w-16 flex items-center justify-end pr-2 sm:pr-3 z-10 cursor-pointer disabled:cursor-default focus:outline-none"
          >
            {canNext && (
              <span
                style={{
                  backgroundColor: theme.surfaceBg,
                  borderColor: theme.border,
                  color: theme.heading,
                }}
                className="p-1.5 rounded-full border shadow-sm opacity-0 group-hover:opacity-90 group-focus-visible:opacity-90 transition-opacity duration-150"
              >
                <ChevronRight className="w-4 h-4" />
              </span>
            )}
          </button>
        </div>

        {/* Bottom Running Footer — Page Number & Controls */}
        <div
          style={{ borderColor: theme.border, color: theme.muted }}
          className={`shrink-0 flex items-center justify-between gap-3 border-t text-xs tabular-nums ${
            isSpread ? 'px-6 sm:px-14 h-12' : 'px-4 sm:px-10 h-12'
          }`}
        >
          <button
            type="button"
            disabled={!canPrev}
            onClick={prevPage}
            style={{ borderColor: theme.border, color: theme.heading }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11.5px] font-medium disabled:opacity-30 hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>{currentStep > 0 ? 'Trang trước' : 'Chương trước'}</span>
          </button>

          <div className="flex items-center gap-3 min-w-0">
            <span className="font-medium opacity-85 whitespace-nowrap">{pageLabel}</span>
            <span className="hidden sm:inline opacity-55">·</span>
            <span className="hidden sm:inline opacity-70">{progressPct}%</span>
            {totalSteps > 1 && (
              <input
                type="range"
                aria-label="Chọn nhanh trang trong chương"
                min={0}
                max={totalSteps - 1}
                value={currentStep}
                onChange={(e) => goToStep(Number(e.target.value))}
                style={{ accentColor: theme.accent }}
                className="hidden md:block w-28 h-1 cursor-pointer opacity-70 hover:opacity-100 transition-opacity"
              />
            )}
          </div>

          <button
            type="button"
            disabled={!canNext}
            onClick={nextPage}
            style={{ borderColor: theme.border, color: theme.heading }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11.5px] font-medium disabled:opacity-30 hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <span>{currentStep < totalSteps - 1 ? 'Lật trang' : 'Chương sau'}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }
);

PaginatedBookReader.displayName = 'PaginatedBookReader';
