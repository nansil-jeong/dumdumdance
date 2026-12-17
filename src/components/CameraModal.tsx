import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createTransparentCutout,
  CutoutMode,
  CutoutResult,
  downloadCutoutPng,
} from '../utils/cutout';

export interface SavedCutoutPayload {
  canvas: HTMLCanvasElement;
  dataUrl: string;
  width: number;
  height: number;
  mode: CutoutMode;
  downloadedAlready: boolean;
}

interface CameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyCutout: (payload: SavedCutoutPayload) => void;
  onSaveCutoutOnly: (payload: SavedCutoutPayload) => void;
  onToast?: (msg: string) => void;
}

type CameraStatus = 'idle' | 'loading' | 'ready' | 'error';
type ModalStep = 'camera' | 'preview';

interface RawCapture {
  source: HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
}

export const CameraModal: React.FC<CameraModalProps> = ({
  isOpen,
  onClose,
  onApplyCutout,
  onSaveCutoutOnly,
  onToast,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestIdRef = useRef(0);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<ModalStep>('camera');
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [isMirrored, setIsMirrored] = useState(false);
  const [isFlashing, setIsFlashing] = useState(false);

  // Cutout preview state
  const [rawCapture, setRawCapture] = useState<RawCapture | null>(null);
  const [cutoutMode, setCutoutMode] = useState<CutoutMode>('paper');
  const [cutoutStrength, setCutoutStrength] = useState<number>(48);
  const [cutoutResult, setCutoutResult] = useState<CutoutResult | null>(null);
  const [hasDownloadedCurrent, setHasDownloadedCurrent] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track stop error
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
  }, []);

  const formatCameraError = (err: unknown): string => {
    if (!window.isSecureContext) {
      return '보안 연결(HTTPS)이 아니어서 실시간 카메라를 열 수 없습니다. 아래 버튼으로 사진을 불러와 주세요.';
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return '이 브라우저는 실시간 카메라를 지원하지 않습니다. 아래 버튼으로 사진을 불러와 주세요.';
    }
    const name = err instanceof Error ? err.name : '';
    switch (name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return '카메라 권한이 거부되었거나 차단되었습니다. 브라우저 주소창에서 카메라 권한을 허용한 뒤 [다시 시도]를 눌러주세요.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return '연결된 카메라를 찾을 수 없습니다. 카메라 연결을 확인하거나 아래에서 사진 파일을 선택해 주세요.';
      case 'NotReadableError':
      case 'TrackStartError':
        return '다른 앱이나 탭에서 카메라를 사용 중입니다. 다른 앱을 종료한 뒤 [다시 시도]를 눌러주세요.';
      case 'OverconstrainedError':
        return '선택한 카메라 모드를 사용할 수 없습니다. [다시 시도] 또는 파일 불러오기를 이용해 주세요.';
      default:
        return '카메라를 실행하지 못했습니다. 권한을 확인하거나 아래 버튼으로 사진 파일을 선택해 주세요.';
    }
  };

  const startCamera = useCallback(
    async (targetFacing: 'environment' | 'user', targetDeviceId: string | null) => {
      const currentReqId = ++requestIdRef.current;
      stopStream();
      setStatus('loading');
      setErrorMessage('');

      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorMessage(formatCameraError(null));
        return;
      }

      const constraintCandidates: MediaStreamConstraints[] = targetDeviceId
        ? [
            {
              video: {
                deviceId: { exact: targetDeviceId },
                width: { ideal: 1080 },
                height: { ideal: 1080 },
              },
              audio: false,
            },
            {
              video: {
                deviceId: { exact: targetDeviceId },
              },
              audio: false,
            },
            {
              video: true,
              audio: false,
            },
          ]
        : [
            {
              video: {
                facingMode: { ideal: targetFacing },
                width: { ideal: 1080 },
                height: { ideal: 1080 },
              },
              audio: false,
            },
            {
              video: {
                facingMode: targetFacing,
              },
              audio: false,
            },
            {
              video: true,
              audio: false,
            },
          ];

      let acquiredStream: MediaStream | null = null;
      let lastError: unknown = null;

      for (const constraints of constraintCandidates) {
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastError = err;
          const errName = err instanceof Error ? err.name : '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            break;
          }
        }
      }

      if (currentReqId !== requestIdRef.current) {
        if (acquiredStream) {
          acquiredStream.getTracks().forEach((t) => t.stop());
        }
        return;
      }

      if (!acquiredStream) {
        console.warn('Camera access failed:', lastError);
        setStatus('error');
        setErrorMessage(formatCameraError(lastError));
        return;
      }

      streamRef.current = acquiredStream;

      try {
        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          setVideoDevices(videoInputs);
        }
      } catch {
        // ignore enumerateDevices error
      }

      const videoTrack = acquiredStream.getVideoTracks()[0];
      const trackSettings = videoTrack?.getSettings ? videoTrack.getSettings() : {};
      if (trackSettings.facingMode === 'user') {
        setIsMirrored(true);
      } else if (trackSettings.facingMode === 'environment') {
        setIsMirrored(false);
      } else if (!targetDeviceId) {
        setIsMirrored(targetFacing === 'user');
      }

      const videoEl = videoRef.current;
      if (!videoEl) {
        stopStream();
        return;
      }

      videoEl.srcObject = acquiredStream;

      try {
        await new Promise<void>((resolve, reject) => {
          if (videoEl.readyState >= 1 && videoEl.videoWidth > 0) {
            resolve();
            return;
          }
          const timeoutId = window.setTimeout(() => {
            cleanup();
            resolve();
          }, 3000);

          const onLoaded = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error('Video load error'));
          };
          const cleanup = () => {
            window.clearTimeout(timeoutId);
            videoEl.removeEventListener('loadedmetadata', onLoaded);
            videoEl.removeEventListener('canplay', onLoaded);
            videoEl.removeEventListener('error', onErr);
          };

          videoEl.addEventListener('loadedmetadata', onLoaded);
          videoEl.addEventListener('canplay', onLoaded);
          videoEl.addEventListener('error', onErr);
        });

        if (currentReqId !== requestIdRef.current) {
          stopStream();
          return;
        }

        await videoEl.play();
        setStatus('ready');
      } catch (playErr) {
        console.warn('Video play failed:', playErr);
        if (currentReqId === requestIdRef.current) {
          setStatus('error');
          setErrorMessage(
            '카메라 영상을 재생하지 못했습니다. [다시 시도]를 누르거나 사진 파일을 불러와 주세요.'
          );
        }
      }
    },
    [stopStream]
  );

  // Start/stop camera based on modal open & step
  useEffect(() => {
    if (isOpen && step === 'camera') {
      startCamera(facingMode, selectedDeviceId);
    } else {
      requestIdRef.current++;
      stopStream();
      if (!isOpen) {
        setStatus('idle');
        setErrorMessage('');
        setStep('camera');
        setRawCapture(null);
        setCutoutResult(null);
        setHasDownloadedCurrent(false);
      }
    }
    return () => {
      requestIdRef.current++;
      stopStream();
    };
  }, [isOpen, step, facingMode, selectedDeviceId, startCamera, stopStream]);

  // Recompute transparent cutout whenever rawCapture, mode, or strength changes
  useEffect(() => {
    if (step !== 'preview' || !rawCapture) return;
    const result = createTransparentCutout(
      rawCapture.source,
      rawCapture.width,
      rawCapture.height,
      cutoutMode,
      cutoutStrength
    );
    setCutoutResult(result);
    setHasDownloadedCurrent(false);
  }, [step, rawCapture, cutoutMode, cutoutStrength]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleSwitchCamera = () => {
    if (videoDevices.length > 1) {
      const currentTrack = streamRef.current?.getVideoTracks()[0];
      const currentId = currentTrack?.getSettings?.().deviceId || selectedDeviceId;
      const currentIdx = videoDevices.findIndex((d) => d.deviceId === currentId);
      const nextDevice = videoDevices[(currentIdx + 1) % videoDevices.length];
      if (nextDevice?.deviceId) {
        setSelectedDeviceId(nextDevice.deviceId);
        return;
      }
    }
    setSelectedDeviceId(null);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const enterCutoutPreview = (capture: RawCapture) => {
    stopStream();
    setRawCapture(capture);
    setStep('preview');
  };

  const handleCaptureFromVideo = () => {
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      onToast?.('카메라 화면이 아직 준비 중입니다. 잠시 후 다시 눌러주세요.');
      return;
    }

    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const side = Math.min(vw, vh);
    const sx = (vw - side) / 2;
    const sy = (vh - side) / 2;

    const captureCanvas = document.createElement('canvas');
    captureCanvas.width = side;
    captureCanvas.height = side;
    const ctx = captureCanvas.getContext('2d');
    if (!ctx) return;

    if (isMirrored) {
      ctx.translate(side, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(videoEl, sx, sy, side, side, 0, 0, side, side);

    setIsFlashing(true);
    window.setTimeout(() => {
      setIsFlashing(false);
      enterCutoutPreview({
        source: captureCanvas,
        width: side,
        height: side,
      });
    }, 120);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result;
      if (typeof result !== 'string') return;
      const img = new Image();
      img.onload = () => {
        enterCutoutPreview({
          source: img,
          width: img.width,
          height: img.height,
        });
      };
      img.onerror = () => {
        onToast?.('이미지 파일을 불러오지 못했습니다. 다른 사진을 선택해 주세요.');
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSavePngOnly = () => {
    if (!cutoutResult) return;
    downloadCutoutPng(cutoutResult.dataUrl, 'nukki-character');
    setHasDownloadedCurrent(true);
    onSaveCutoutOnly({
      canvas: cutoutResult.canvas,
      dataUrl: cutoutResult.dataUrl,
      width: cutoutResult.width,
      height: cutoutResult.height,
      mode: cutoutMode,
      downloadedAlready: true,
    });
  };

  const handleSaveAndApply = () => {
    if (!cutoutResult) return;
    if (!hasDownloadedCurrent) {
      downloadCutoutPng(cutoutResult.dataUrl, 'nukki-character');
    }
    onApplyCutout({
      canvas: cutoutResult.canvas,
      dataUrl: cutoutResult.dataUrl,
      width: cutoutResult.width,
      height: cutoutResult.height,
      mode: cutoutMode,
      downloadedAlready: true,
    });
    onClose();
  };

  const handleRetake = () => {
    setRawCapture(null);
    setCutoutResult(null);
    setHasDownloadedCurrent(false);
    setStep('camera');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-slate-900 border-2 border-emerald-500/60 rounded-3xl p-4 flex flex-col gap-3 shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-emerald-300 flex items-center gap-2">
            {step === 'camera' ? (
              <>
                <i className="fa-solid fa-camera" /> 종이 그림 카메라로 찍기
              </>
            ) : (
              <>
                <i className="fa-solid fa-scissors" /> 배경 제거 (누끼) 미리보기
              </>
            )}
          </h3>
          <div className="flex items-center gap-1.5">
            {step === 'camera' && status === 'ready' && (
              <>
                <button
                  type="button"
                  onClick={() => setIsMirrored((m) => !m)}
                  title="좌우 반전"
                  className={`px-2.5 h-8 rounded-full text-xs border transition-colors flex items-center gap-1 ${
                    isMirrored
                      ? 'bg-emerald-700/70 border-emerald-400 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-300'
                  }`}
                >
                  <i className="fa-solid fa-left-right" />
                </button>
                {videoDevices.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    title="카메라 전환"
                    className="px-2.5 h-8 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs flex items-center gap-1"
                  >
                    <i className="fa-solid fa-camera-rotate" /> 전환
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="카메라 닫기"
              className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        </div>

        {/* Hidden file inputs */}
        <input
          ref={nativeCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileChange}
          className="hidden"
        />
        <input
          ref={fileUploadInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />

        {step === 'camera' ? (
          <>
            {/* Live Camera Viewport */}
            <div className="relative w-full aspect-square bg-black rounded-2xl overflow-hidden border border-slate-700">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover transition-opacity duration-200 ${
                  status === 'ready' ? 'opacity-100' : 'opacity-0'
                } ${isMirrored ? '-scale-x-100' : ''}`}
              />

              {isFlashing && (
                <div className="pointer-events-none absolute inset-0 bg-white/80 z-20" />
              )}

              {status === 'loading' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-emerald-300 p-4 text-center">
                  <i className="fa-solid fa-spinner fa-spin text-3xl" />
                  <p className="text-sm font-bold">카메라를 연결하고 있어요...</p>
                  <p className="text-xs text-slate-400">
                    브라우저 권한 창이 뜨면 [허용]을 눌러주세요
                  </p>
                </div>
              )}

              {status === 'error' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center bg-slate-950/95">
                  <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 text-xl">
                    <i className="fa-solid fa-video-slash" />
                  </div>
                  <p className="text-sm text-rose-200 leading-relaxed">{errorMessage}</p>
                  <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                    <button
                      type="button"
                      onClick={() => startCamera(facingMode, selectedDeviceId)}
                      className="btn-pop px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-rotate-right" /> 다시 시도
                    </button>
                    <button
                      type="button"
                      onClick={() => nativeCameraInputRef.current?.click()}
                      className="btn-pop px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-mobile-screen" /> 기기 카메라
                    </button>
                    <button
                      type="button"
                      onClick={() => fileUploadInputRef.current?.click()}
                      className="btn-pop px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 text-xs font-bold flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-image" /> 사진 선택
                    </button>
                  </div>
                </div>
              )}

              {status === 'ready' && (
                <div className="pointer-events-none absolute inset-4 border-2 border-dashed border-emerald-400/60 rounded-xl flex items-end justify-center pb-2">
                  <span className="text-xs bg-black/65 text-emerald-200 px-2.5 py-1 rounded-full">
                    밝은 곳에서 캐릭터를 네모 안에 맞춰주세요
                  </span>
                </div>
              )}
            </div>

            {/* Camera Actions */}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={status !== 'ready'}
                onClick={handleCaptureFromVideo}
                className={`btn-pop flex-1 py-3 rounded-2xl font-black text-base flex items-center justify-center gap-2 shadow-lg ${
                  status === 'ready'
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                }`}
              >
                <i className="fa-solid fa-circle-dot" /> 찰칵! 누끼 따기
              </button>
              <button
                type="button"
                onClick={() => fileUploadInputRef.current?.click()}
                title="파일에서 이미지 선택"
                className="btn-pop px-4 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm border border-slate-600 flex items-center gap-1.5"
              >
                <i className="fa-solid fa-folder-open" /> 파일
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Transparent Cutout Preview over Checkerboard */}
            <div className="relative w-full aspect-square checkerboard-bg rounded-2xl overflow-hidden border border-emerald-500/40 flex items-center justify-center p-4">
              {cutoutResult ? (
                <img
                  src={cutoutResult.dataUrl}
                  alt="배경이 제거된 누끼 미리보기"
                  className="max-w-full max-h-full object-contain drop-shadow-[0_6px_16px_rgba(0,0,0,0.45)]"
                />
              ) : (
                <div className="text-emerald-300 text-sm flex items-center gap-2">
                  <i className="fa-solid fa-spinner fa-spin" /> 누끼 처리 중...
                </div>
              )}
              <div className="pointer-events-none absolute top-2.5 left-2.5 bg-black/70 text-emerald-300 text-[11px] px-2.5 py-1 rounded-full border border-emerald-500/30">
                투명 배경 PNG
              </div>
              {cutoutResult && cutoutResult.foregroundRatio < 0.005 && (
                <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 bg-amber-950/90 text-amber-200 text-xs px-3 py-1 rounded-full border border-amber-500/40 whitespace-nowrap">
                  강도를 조금 낮추거나 모드를 바꿔보세요!
                </div>
              )}
            </div>

            {/* Cutout Mode Toggle */}
            <div className="grid grid-cols-2 gap-1.5 bg-slate-950/70 p-1.5 rounded-2xl border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setCutoutMode('paper');
                  setCutoutStrength(48);
                }}
                className={`py-2 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
                  cutoutMode === 'paper'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <i className="fa-solid fa-pen-nib" /> 종이 그림 누끼
              </button>
              <button
                type="button"
                onClick={() => {
                  setCutoutMode('photo');
                  setCutoutStrength(42);
                }}
                className={`py-2 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
                  cutoutMode === 'photo'
                    ? 'bg-emerald-600 text-white shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <i className="fa-solid fa-wand-magic-sparkles" /> 일반 배경 누끼
              </button>
            </div>

            {/* Cutout Strength Slider */}
            <div className="flex items-center gap-2.5 bg-slate-950/70 px-3 py-2 rounded-xl border border-slate-800">
              <span className="text-xs text-slate-300 whitespace-nowrap">배경 제거 강도</span>
              <input
                type="range"
                min={10}
                max={90}
                value={cutoutStrength}
                onChange={(e) => setCutoutStrength(Number(e.target.value))}
                className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-emerald-400"
              />
              <span className="text-xs text-emerald-300 font-mono w-7 text-right">
                {cutoutStrength}
              </span>
            </div>

            {/* Preview Actions */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleRetake}
                className="btn-pop px-3 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-600 flex items-center gap-1 whitespace-nowrap"
              >
                <i className="fa-solid fa-rotate-left" /> 다시
              </button>
              <button
                type="button"
                disabled={!cutoutResult}
                onClick={handleSavePngOnly}
                className="btn-pop px-3.5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-lg whitespace-nowrap"
              >
                <i className="fa-solid fa-download" /> PNG 저장
              </button>
              <button
                type="button"
                disabled={!cutoutResult}
                onClick={handleSaveAndApply}
                className="btn-pop flex-1 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-white font-black text-sm flex items-center justify-center gap-1.5 shadow-lg whitespace-nowrap"
              >
                <i className="fa-solid fa-floppy-disk" /> 저장 & 적용
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
