import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  captureVideoFrameForMeal,
  compressImageFileForMeal,
  CompressedMealPhoto,
} from '../../utils/mealImageHelper';

interface MealPhotoCaptureModalProps {
  mode: 'camera' | 'upload_preview';
  initialPhoto?: CompressedMealPhoto | null;
  onSelectPhoto: (photo: CompressedMealPhoto) => void;
  onClose: () => void;
}

export const MealPhotoCaptureModal: React.FC<MealPhotoCaptureModalProps> = ({
  mode,
  initialPhoto = null,
  onSelectPhoto,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackCameraInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [stagedPhoto, setStagedPhoto] = useState<CompressedMealPhoto | null>(initialPhoto);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startCameraStream = useCallback(async () => {
    setCameraError(null);
    setCameraReady(false);
    stopCameraStream();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError('Live camera preview is unavailable on this browser. Use device camera below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        setCameraReady(true);
      }
    } catch (err: any) {
      console.warn('Camera stream failed:', err);
      setCameraError(
        err?.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow access or use device capture below.'
          : 'Could not start live camera preview. Use device camera below.'
      );
    }
  }, [facingMode, stopCameraStream]);

  useEffect(() => {
    if (mode === 'camera' && !stagedPhoto) {
      startCameraStream();
    } else {
      stopCameraStream();
    }
    return () => {
      stopCameraStream();
    };
  }, [mode, stagedPhoto, startCameraStream, stopCameraStream]);

  const handleCaptureFromVideo = () => {
    if (!videoRef.current || !cameraReady) return;
    try {
      const compressed = captureVideoFrameForMeal(videoRef.current);
      stopCameraStream();
      setStagedPhoto(compressed);
    } catch (err: any) {
      setCameraError(err?.message || 'Could not capture frame.');
    }
  };

  const handleFallbackFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFileForMeal(file);
      stopCameraStream();
      setStagedPhoto(compressed);
    } catch (err: any) {
      setCameraError(err?.message || 'Could not process captured photo.');
    }
  };

  const handleRetake = () => {
    if (mode === 'upload_preview') {
      fallbackCameraInputRef.current?.click();
      return;
    }
    setStagedPhoto(null);
  };

  const handleSelectConfirm = () => {
    if (!stagedPhoto) return;
    stopCameraStream();
    onSelectPhoto(stagedPhoto);
  };

  return (
    <div
      className="nut-camera-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'camera' ? 'Take meal photo' : 'Review selected meal photo'}
    >
      <div className="nut-camera-sheet">
        <div className="nut-camera-header">
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--fb-text)' }}>
              {stagedPhoto
                ? 'Use this meal photo?'
                : mode === 'camera'
                ? 'Take a Meal Photo'
                : 'Selected Meal Photo'}
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fb-text-secondary)' }}>
              {stagedPhoto
                ? `Optimized (${stagedPhoto.width}×${stagedPhoto.height}, ~${stagedPhoto.approxKb} KB)`
                : 'Frame your food plate cleanly; avoid personal items or documents.'}
            </p>
          </div>
          <button
            type="button"
            className="nut-camera-close-btn"
            onClick={() => {
              stopCameraStream();
              onClose();
            }}
            aria-label="Close photo dialog"
          >
            ✕
          </button>
        </div>

        {/* Hidden file input for mobile native camera or gallery re-pick */}
        <input
          ref={fallbackCameraInputRef}
          type="file"
          accept="image/*"
          capture={mode === 'camera' ? 'environment' : undefined}
          style={{ display: 'none' }}
          onChange={handleFallbackFileChange}
        />

        <div className="nut-camera-viewport">
          {stagedPhoto ? (
            <img
              src={stagedPhoto.previewDataUrl}
              alt="Captured meal preview"
              style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
            />
          ) : cameraError ? (
            <div style={{ textAlign: 'center', padding: 24, color: 'var(--fb-text-secondary)' }}>
              <p style={{ margin: '0 0 14px', fontSize: 13 }}>{cameraError}</p>
              <button
                type="button"
                className="nut-photo-action-btn is-primary"
                onClick={() => fallbackCameraInputRef.current?.click()}
              >
                Open Device Camera
              </button>
            </div>
          ) : (
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          )}
        </div>

        <div className="nut-camera-footer">
          {stagedPhoto ? (
            <>
              <button type="button" className="nut-photo-action-btn" onClick={handleRetake}>
                {mode === 'camera' ? 'Take Again' : 'Choose Another'}
              </button>
              <button
                type="button"
                className="nut-photo-action-btn is-primary"
                onClick={handleSelectConfirm}
              >
                Select Photo
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="nut-photo-action-btn"
                onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                disabled={Boolean(cameraError)}
              >
                Flip Camera
              </button>
              <button
                type="button"
                className="nut-photo-action-btn is-primary"
                onClick={handleCaptureFromVideo}
                disabled={!cameraReady}
              >
                Capture Photo
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
