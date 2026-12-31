import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-2xl',
  lg: 'max-w-4xl',
  xl: 'max-w-6xl',
};

let openModalCount = 0;
let lockedScrollY = 0;

export const Modal: React.FC<ModalProps> = ({ open, onClose, title, size = 'md', children, footer }) => {
  const backdropMouseDown = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (openModalCount === 0) {
      lockedScrollY = window.scrollY;
      const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.top = `-${lockedScrollY}px`;
      document.body.style.left = '0';
      document.body.style.right = '0';
      document.body.style.width = '100%';
      if (scrollbarWidth > 0) {
        document.body.style.paddingRight = `${scrollbarWidth}px`;
      }
    }
    openModalCount += 1;

    const focusRaf = window.requestAnimationFrame(() => {
      const dlg = dialogRef.current;
      if (dlg && !dlg.contains(document.activeElement)) {
        dlg.focus({ preventScroll: true });
      }
    });

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.cancelAnimationFrame(focusRaf);
      window.removeEventListener('keydown', handleKey);
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.documentElement.style.overflow = '';
        document.body.style.overflow = '';
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.left = '';
        document.body.style.right = '';
        document.body.style.width = '';
        document.body.style.paddingRight = '';
        window.scrollTo({ top: lockedScrollY, behavior: 'auto' });
      }
      if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
        window.requestAnimationFrame(() => {
          if (prevFocus.isConnected) {
            prevFocus.focus({ preventScroll: true });
          }
        });
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-slate-900/60 p-2 sm:p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        backdropMouseDown.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (backdropMouseDown.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDown.current = false;
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${SIZE_CLASSES[size]} max-h-[92vh] sm:max-h-[90vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl outline-none`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2.5 sm:px-5 sm:py-3.5">
          <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 shrink-0"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-3.5 py-3 sm:px-5 sm:py-4">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 sm:px-5 sm:py-3 rounded-b-xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
