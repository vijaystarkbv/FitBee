import React, { useState } from 'react';
import { supabase } from '../../services/supabaseClient';
import { PortalModal } from '../common/PortalModal';

interface DeleteTemplateModalProps {
  templateId: string;
  templateName?: string;
  onClose: () => void;
  onDeleted: () => void;
}

type ModalStep = 'ask_delete_logs' | 'confirm_hard_delete' | 'confirm_soft_delete';

export const DeleteTemplateModal: React.FC<DeleteTemplateModalProps> = ({
  templateId,
  templateName: _templateName = 'Template',
  onClose,
  onDeleted,
}) => {
  const [step, setStep] = useState<ModalStep>('ask_delete_logs');
  const [loading, setLoading] = useState(false);

  // Hard Delete: Deletes template + all day exercises + all logs + all saved sets
  const handleHardDelete = async () => {
    setLoading(true);
    try {
      // 1. Fetch workout logs for this template
      const { data: logs } = await supabase
        .from('workout_logs')
        .select('id')
        .eq('template_id', templateId);

      const logIds = (logs || []).map((l: any) => l.id);
      if (logIds.length > 0) {
        const { error: setsErr } = await supabase.from('workout_log_sets').delete().in('workout_log_id', logIds);
        if (setsErr) throw setsErr;
        const { error: logsErr } = await supabase.from('workout_logs').delete().in('id', logIds);
        if (logsErr) throw logsErr;
      }

      // 2. Fetch template days
      const { data: days } = await supabase
        .from('workout_template_days')
        .select('id')
        .eq('template_id', templateId);

      const dayIds = (days || []).map((d: any) => d.id);
      if (dayIds.length > 0) {
        const { error: exErr } = await supabase.from('workout_template_exercises').delete().in('template_day_id', dayIds);
        if (exErr) throw exErr;
        const { error: daysErr } = await supabase.from('workout_template_days').delete().in('id', dayIds);
        if (daysErr) throw daysErr;
      }

      // 3. Delete template row
      const { error: tmplErr } = await supabase.from('workout_templates').delete().eq('id', templateId);
      if (tmplErr) throw tmplErr;

      onDeleted();
    } catch (err) {
      console.error('Failed to hard delete template:', err);
      alert('Error deleting template. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Soft Delete: Sets deleted_at on template (removes template from user view while preserving logs in Supabase)
  const handleSoftDelete = async () => {
    setLoading(true);
    try {
      const { error: softErr } = await supabase
        .from('workout_templates')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', templateId);
      if (softErr) throw softErr;

      onDeleted();
    } catch (err) {
      console.error('Failed to soft delete template:', err);
      alert('Error deleting template. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PortalModal
      isOpen={true}
      onClose={() => {
        if (!loading) onClose();
      }}
      labelledBy="delete-template-modal-title"
      zIndex={1250}
      align="center"
    >
      <div
        style={{
          backgroundColor: 'var(--fb-surface)',
          border: '1px solid var(--fb-border)',
          borderRadius: 24,
          padding: '28px 24px',
          maxWidth: 380,
          width: '100%',
          boxShadow: 'var(--fb-shadow-modal)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          animation: 'fadeInUp 200ms ease-out',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Step 1: Ask if user wants to delete logs along with template */}
        {step === 'ask_delete_logs' && (
          <>
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: '50%',
                backgroundColor: 'var(--fb-danger-soft)',
                color: 'var(--fb-danger-text)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 16,
              }}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </div>

            <h2 id="delete-template-modal-title" style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 8px' }}>
              Delete Routine?
            </h2>
            <p style={{ fontSize: 14, color: '#6B7280', margin: '0 0 24px', lineHeight: 1.5 }}>
              Do you want your saved workout logs deleted along with this template?
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              {/* Yes (Highlighted in Red) */}
              <button
                type="button"
                onClick={() => setStep('confirm_hard_delete')}
                style={{
                  width: '100%',
                  height: 46,
                  borderRadius: 14,
                  backgroundColor: 'var(--fb-danger)',
                  color: '#FFFFFF',
                  fontSize: 15,
                  fontWeight: 650,
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)',
                }}
              >
                Yes, delete routine &amp; logs
              </button>

              {/* No */}
              <button
                type="button"
                onClick={() => setStep('confirm_soft_delete')}
                style={{
                  width: '100%',
                  height: 46,
                  borderRadius: 14,
                  backgroundColor: 'var(--fb-surface-subtle)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 15,
                  fontWeight: 650,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                No, keep my workout logs
              </button>

              <button
                type="button"
                onClick={onClose}
                style={{
                  width: '100%',
                  height: 42,
                  borderRadius: 14,
                  backgroundColor: 'transparent',
                  color: '#6B7280',
                  fontSize: 14,
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
            </div>
          </>
        )}

        {/* Step 2A: Confirm Hard Delete (Logs + Template) */}
        {step === 'confirm_hard_delete' && (
          <>
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: '50%',
                backgroundColor: 'var(--fb-danger-soft)',
                color: 'var(--fb-danger-text)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 16,
              }}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </div>

            <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 8px' }}>
              Delete All Template Data & Logs
            </h2>
            <p style={{ fontSize: 14, color: '#6B7280', margin: '0 0 24px', lineHeight: 1.5 }}>
              All your data log will be deleted.
            </p>

            <div style={{ display: 'flex', gap: 12, width: '100%' }}>
              {/* Cancel */}
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                style={{
                  flex: 1,
                  height: 46,
                  borderRadius: 14,
                  backgroundColor: 'var(--fb-surface-subtle)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 15,
                  fontWeight: 650,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>

              {/* OK (Red) */}
              <button
                type="button"
                onClick={handleHardDelete}
                disabled={loading}
                style={{
                  flex: 1,
                  height: 46,
                  borderRadius: 14,
                  backgroundColor: 'var(--fb-danger)',
                  color: '#FFFFFF',
                  fontSize: 15,
                  fontWeight: 650,
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)',
                }}
              >
                {loading ? 'Deleting...' : 'OK'}
              </button>
            </div>
          </>
        )}

        {/* Step 2B: Confirm Soft Delete (Template deleted, logs kept) */}
        {step === 'confirm_soft_delete' && (
          <>
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: '50%',
                backgroundColor: 'var(--fb-info-soft)',
                color: 'var(--fb-info)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 16,
              }}
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
            </div>

            <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--fb-text)', margin: '0 0 8px' }}>
              Delete Template Only
            </h2>
            <p style={{ fontSize: 14, color: '#6B7280', margin: '0 0 24px', lineHeight: 1.5 }}>
              Your template is deleted but logs are saved.
            </p>

            <div style={{ display: 'flex', gap: 12, width: '100%' }}>
              {/* Cancel */}
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                style={{
                  flex: 1,
                  height: 46,
                  borderRadius: 14,
                  backgroundColor: 'var(--fb-surface-subtle)',
                  color: 'var(--fb-text-secondary)',
                  fontSize: 15,
                  fontWeight: 650,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>

              {/* OK (In Red) */}
              <button
                type="button"
                onClick={handleSoftDelete}
                disabled={loading}
                style={{
                  flex: 1,
                  height: 46,
                  borderRadius: 14,
                  backgroundColor: 'var(--fb-danger)',
                  color: '#FFFFFF',
                  fontSize: 15,
                  fontWeight: 650,
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)',
                }}
              >
                {loading ? 'Deleting...' : 'OK'}
              </button>
            </div>
          </>
        )}
      </div>
    </PortalModal>
  );
};
