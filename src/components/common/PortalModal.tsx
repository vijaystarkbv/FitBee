import React, { useEffect } from 'react';
import ReactDOM from 'react-dom';

interface PortalModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  zIndex?: number;
  align?: 'center' | 'bottom';
  children: React.ReactNode;
}

/**
 * Renders modals/sheets into document.body so transformed ancestors never clip position: fixed,
 * locks background scroll, and handles Escape dismissal cleanly.
 */
export const PortalModal: React.FC<PortalModalProps> = ({
  isOpen = true,
  onClose,
  labelledBy,
  ariaLabel,
  zIndex = 1200,
  align = 'center',
  children,
}) => {
  useEffect(() => {
    if (!isOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && onClose) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  return ReactDOM.createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(17, 24, 39, 0.45)',
        backdropFilter: 'blur(5px)',
        WebkitBackdropFilter: 'blur(5px)',
        zIndex,
        display: 'flex',
        alignItems: align === 'bottom' ? 'flex-end' : 'center',
        justifyContent: 'center',
        padding: align === 'bottom' ? '16px 12px 0' : '16px',
        overflowY: 'auto',
        animation: 'fadeIn 180ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {children}
    </div>,
    document.body
  );
};
