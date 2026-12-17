import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as Tone from 'tone';
import { CameraModal, SavedCutoutPayload } from './components/CameraModal';
import { downloadCutoutPng } from './utils/cutout';

type DanceStyle = 'bounce' | 'hiphop' | 'jelly' | 'moonwalk';
type StageTheme = 'disco' | 'chalkboard' | 'outerspace';

interface SpriteData {
  image: HTMLImageElement;
  width: number;
  height: number;
}

interface SavedCutoutItem {
  id: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: number;
}

const SAVED_CUTOUTS_STORAGE_KEY = 'doodle-dance-saved-cutouts-v1';
const MAX_SAVED_CUTOUTS = 12;

const PALETTE = [
  '#000000', // 검정
  '#ef4444', // 빨강
  '#f97316', // 주황
  '#eab308', // 노랑
  '#22c55e', // 초록
  '#06b6d4', // 하늘
  '#3b82f6', // 파랑
  '#a855f7', // 보라
  '#ec4899', // 핑크
  '#78350f', // 갈색
];

const DANCE_STYLES: { id: DanceStyle; label: string }[] = [
  { id: 'bounce', label: '방방뜀' },
  { id: 'hiphop', label: '둠칫쉐킷' },
  { id: 'jelly', label: '젤리회전' },
  { id: 'moonwalk', label: '문워크' },
];

class Dancer {
  sprite: SpriteData;
  danceStyle: DanceStyle;
  w: number;
  h: number;
  x: number;
  groundY: number;
  y: number;
  vx: number;
  vy: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  phase: number;
  speed: number;
  bounceHeight: number;
  colorShadow: string;
  name: string;
  isDragged: boolean;
  squishEffect: number;
  deleteBtnRadius: number;

  constructor(sprite: SpriteData, style: DanceStyle, stageRect: DOMRect, index: number) {
    this.sprite = sprite;
    this.danceStyle = style;

    const targetH = Math.min(Math.max(sprite.height, 90), 160);
    const aspect = sprite.width / Math.max(1, sprite.height);
    this.w = targetH * aspect;
    this.h = targetH;

    this.x = stageRect.width * 0.2 + Math.random() * (stageRect.width * 0.6);
    this.groundY = stageRect.height - 40 - Math.random() * 80;
    this.y = this.groundY;

    this.vx = (Math.random() - 0.5) * 1.5;
    this.vy = 0;
    this.rotation = 0;
    this.scaleX = 1;
    this.scaleY = 1;
    this.phase = Math.random() * Math.PI * 2;
    this.speed = 0.08 + Math.random() * 0.04;
    this.bounceHeight = 35 + Math.random() * 25;
    this.colorShadow = ['#ff007f', '#00e5ff', '#ffeb3b', '#76ff03'][
      Math.floor(Math.random() * 4)
    ];
    this.name = '댄서 #' + (index + 1);
    this.isDragged = false;
    this.squishEffect = 1;
    this.deleteBtnRadius = 14;
  }

  update(canvasW: number) {
    if (this.isDragged) return;

    this.phase += this.speed;

    switch (this.danceStyle) {
      case 'bounce': {
        const jumpCycle = Math.abs(Math.sin(this.phase));
        this.y = this.groundY - jumpCycle * this.bounceHeight;
        this.rotation = Math.sin(this.phase * 0.5) * 0.15;
        this.scaleY = 1 + 0.35 * (jumpCycle - 0.5);
        this.scaleX = 1 - 0.25 * (jumpCycle - 0.5);
        break;
      }

      case 'hiphop':
        this.y = this.groundY - Math.abs(Math.sin(this.phase * 2)) * 12;
        this.rotation = Math.sin(this.phase) * 0.35;
        this.scaleX = 1 + Math.sin(this.phase * 2) * 0.15;
        this.scaleY = 1 - Math.sin(this.phase * 2) * 0.1;
        this.x += Math.sin(this.phase * 0.8) * 1.2;
        break;

      case 'jelly':
        this.y = this.groundY - Math.sin(this.phase * 1.5) * 18;
        this.rotation = Math.sin(this.phase * 1.2) * 0.6;
        this.scaleX = Math.cos(this.phase * 2) * 0.9;
        this.scaleY = 1 + Math.sin(this.phase * 3) * 0.2;
        break;

      case 'moonwalk':
        this.x += Math.sin(this.phase * 0.5) > 0 ? 1.8 : -1.8;
        this.y = this.groundY - Math.abs(Math.sin(this.phase * 2)) * 8;
        this.rotation = this.vx > 0 ? 0.18 : -0.18;
        this.scaleX = this.vx > 0 ? 1 : -1;
        this.scaleY = 1 + Math.sin(this.phase * 4) * 0.08;
        break;
    }

    if (this.x < 30) this.x = canvasW - 40;
    if (this.x > canvasW - 30) this.x = 40;
  }

  getDeleteBtnPos() {
    return {
      x: this.x + this.w / 2 + 2,
      y: this.y - this.h / 2 - 4,
    };
  }

  isDeleteBtnClicked(px: number, py: number) {
    const btnPos = this.getDeleteBtnPos();
    const dist = Math.hypot(px - btnPos.x, py - btnPos.y);
    return dist <= this.deleteBtnRadius + 6;
  }

  draw(ctx: CanvasRenderingContext2D) {
    if (!this.sprite.image.complete) return;

    ctx.save();
    ctx.translate(this.x, this.y);

    // Ground stage shadow
    ctx.save();
    const shadowScale = Math.max(0.3, 1 - (this.groundY - this.y) / 120);
    ctx.scale(shadowScale * Math.abs(this.scaleX), shadowScale * 0.35);
    ctx.beginPath();
    ctx.arc(0, this.h / 2, this.w * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fill();
    ctx.restore();

    // Dance Character Transform
    ctx.rotate(this.rotation);
    ctx.scale(this.scaleX, this.scaleY);

    ctx.shadowColor = this.colorShadow;
    ctx.shadowBlur = 18;

    ctx.drawImage(this.sprite.image, -this.w / 2, -this.h / 2, this.w, this.h);

    ctx.restore();

    // Floating Delete (X) Badge over head
    const bPos = this.getDeleteBtnPos();
    ctx.save();
    ctx.translate(bPos.x, bPos.y);

    ctx.beginPath();
    ctx.arc(0, 0, this.deleteBtnRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#e11d48';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.beginPath();
    const iconS = 5;
    ctx.moveTo(-iconS, -iconS);
    ctx.lineTo(iconS, iconS);
    ctx.moveTo(iconS, -iconS);
    ctx.lineTo(-iconS, iconS);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.restore();
  }

  containsPoint(px: number, py: number) {
    const left = this.x - this.w / 2;
    const right = this.x + this.w / 2;
    const top = this.y - this.h / 2;
    const bottom = this.y + this.h / 2;
    return px >= left && px <= right && py >= top && py <= bottom;
  }
}

class StageParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  rotation: number;
  rotSpeed: number;

  constructor(x: number, y: number, color?: string) {
    this.x = x;
    this.y = y;
    this.vx = (Math.random() - 0.5) * 8;
    this.vy = -Math.random() * 8 - 3;
    this.size = Math.random() * 8 + 4;
    this.color =
      color ||
      ['#ec4899', '#3b82f6', '#facc15', '#a855f7', '#22c55e'][
        Math.floor(Math.random() * 5)
      ];
    this.alpha = 1;
    this.rotation = Math.random() * Math.PI;
    this.rotSpeed = (Math.random() - 0.5) * 0.2;
  }

  update() {
    this.x += this.vx;
    this.y += this.vy;
    this.vy += 0.25;
    this.rotation += this.rotSpeed;
    this.alpha -= 0.02;
  }

  draw(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, this.alpha);
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);
    ctx.fillStyle = this.color;
    ctx.fillRect(-this.size / 2, -this.size / 2, this.size, this.size * 0.6);
    ctx.restore();
  }
}

export default function App() {
  const [isMusicPlaying, setIsMusicPlaying] = useState(false);
  const [brushColor, setBrushColor] = useState('#000000');
  const [brushSize, setBrushSize] = useState(8);
  const [isEraser, setIsEraser] = useState(false);
  const [selectedDance, setSelectedDance] = useState<DanceStyle>('bounce');
  const [stageTheme, setStageTheme] = useState<StageTheme>('disco');
  const [dancerCount, setDancerCount] = useState(0);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
  const [savedCutouts, setSavedCutouts] = useState<SavedCutoutItem[]>(() => {
    try {
      const raw = window.localStorage.getItem(SAVED_CUTOUTS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, MAX_SAVED_CUTOUTS) : [];
    } catch {
      return [];
    }
  });
  const [toastMsg, setToastMsg] = useState('');
  const [toastVisible, setToastVisible] = useState(false);

  const stageContainerRef = useRef<HTMLElement | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const dancersRef = useRef<Dancer[]>([]);
  const particlesRef = useRef<StageParticle[]>([]);
  const drawingHistoryRef = useRef<ImageData[]>([]);
  const historyIndexRef = useRef(-1);
  const isDrawingRef = useRef(false);
  const lastDrawPosRef = useRef({ x: 0, y: 0 });
  const beatTickRef = useRef(0);
  const activeDragDancerRef = useRef<Dancer | null>(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const toastTimerRef = useRef<number | null>(null);
  const loadedCutoutSpriteRef = useRef<SpriteData | null>(null);

  // Synced refs for event/canvas loops
  const brushColorRef = useRef(brushColor);
  const brushSizeRef = useRef(brushSize);
  const isEraserRef = useRef(isEraser);
  const stageThemeRef = useRef(stageTheme);
  const isMusicPlayingRef = useRef(isMusicPlaying);

  useEffect(() => {
    brushColorRef.current = brushColor;
  }, [brushColor]);

  useEffect(() => {
    brushSizeRef.current = brushSize;
  }, [brushSize]);

  useEffect(() => {
    isEraserRef.current = isEraser;
  }, [isEraser]);

  useEffect(() => {
    stageThemeRef.current = stageTheme;
  }, [stageTheme]);

  useEffect(() => {
    isMusicPlayingRef.current = isMusicPlaying;
  }, [isMusicPlaying]);

  // Tone.js refs
  const audioInitRef = useRef(false);
  const drumLoopRef = useRef<Tone.Loop | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMsg(message);
    setToastVisible(true);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastVisible(false);
    }, 2400);
  }, []);

  const initToneAudio = useCallback(() => {
    if (audioInitRef.current) return;
    try {
      const synthBass = new Tone.MonoSynth({
        oscillator: { type: 'sawtooth' },
        envelope: { attack: 0.01, decay: 0.2, sustain: 0.1, release: 0.2 },
        filterEnvelope: { attack: 0.01, decay: 0.1, sustain: 0.2, baseFrequency: 200, octaves: 3.3 },
      }).toDestination();
      synthBass.volume.value = -8;

      const synthLead = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.02, decay: 0.15, sustain: 0.2, release: 0.4 },
      }).toDestination();
      synthLead.volume.value = -12;

      const noiseSynth = new Tone.NoiseSynth({
        noise: { type: 'white' },
        envelope: { attack: 0.001, decay: 0.1, sustain: 0 },
      }).toDestination();
      noiseSynth.volume.value = -16;

      const bassNotes = ['C2', 'C2', 'D#2', 'F2', 'G2', 'F2', 'D#2', 'A#1'];
      let step = 0;

      drumLoopRef.current = new Tone.Loop((time) => {
        const note = bassNotes[step % bassNotes.length];
        synthBass.triggerAttackRelease(note, '16n', time);

        if (step % 4 === 2) {
          noiseSynth.triggerAttackRelease('16n', time);
        }

        if (step % 8 === 0 || step % 8 === 3 || step % 8 === 6) {
          const chords = [
            ['C4', 'G4'],
            ['D#4', 'A#4'],
            ['F4', 'C5'],
          ];
          const chord = chords[Math.floor(step / 3) % chords.length];
          synthLead.triggerAttackRelease(chord, '8n', time);
        }

        step++;
      }, '8n');

      Tone.getTransport().bpm.value = 126;
      audioInitRef.current = true;
    } catch (err) {
      console.warn('Audio initialization postponed until user action.', err);
    }
  }, []);

  const toggleMusic = useCallback(async () => {
    try {
      if (!audioInitRef.current) {
        await Tone.start();
        initToneAudio();
      }

      if (!isMusicPlayingRef.current) {
        Tone.getTransport().start();
        drumLoopRef.current?.start(0);
        setIsMusicPlaying(true);
        showToast('🎵 신나는 댄스 비트 ON! 박자에 맞춰 춤춰요!');
      } else {
        drumLoopRef.current?.stop();
        Tone.getTransport().stop();
        setIsMusicPlaying(false);
        showToast('음악 정지');
      }
    } catch (e) {
      console.error(e);
    }
  }, [initToneAudio, showToast]);

  const playSpawnSound = useCallback(() => {
    if (!audioInitRef.current) return;
    try {
      const pop = new Tone.MembraneSynth().toDestination();
      pop.volume.value = -6;
      pop.triggerAttackRelease('C4', '16n');
      window.setTimeout(() => pop.triggerAttackRelease('G4', '16n'), 80);
    } catch {
      // ignore
    }
  }, []);

  const playBoingSound = useCallback(() => {
    if (!audioInitRef.current) return;
    try {
      const boing = new Tone.FMSynth({
        harmonicity: 3,
        modulationIndex: 10,
        envelope: { attack: 0.01, decay: 0.3 },
      }).toDestination();
      boing.volume.value = -10;
      boing.triggerAttackRelease('E5', '8n');
    } catch {
      // ignore
    }
  }, []);

  const playPoofTypeSound = useCallback(() => {
    if (!audioInitRef.current) return;
    try {
      const synth = new Tone.MembraneSynth().toDestination();
      synth.volume.value = -7;
      synth.triggerAttackRelease('G2', '8n');
    } catch {
      // ignore
    }
  }, []);

  const burstConfetti = useCallback((x: number, y: number, count = 25) => {
    for (let i = 0; i < count; i++) {
      particlesRef.current.push(new StageParticle(x, y));
    }
  }, []);

  const getPaintCtx = useCallback(() => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return null;
    return canvas.getContext('2d', { willReadFrequently: true });
  }, []);

  const saveDrawHistory = useCallback(() => {
    const canvas = paintCanvasRef.current;
    const ctx = getPaintCtx();
    if (!canvas || !ctx) return;

    if (historyIndexRef.current < drawingHistoryRef.current.length - 1) {
      drawingHistoryRef.current = drawingHistoryRef.current.slice(
        0,
        historyIndexRef.current + 1
      );
    }
    drawingHistoryRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (drawingHistoryRef.current.length > 15) {
      drawingHistoryRef.current.shift();
    }
    historyIndexRef.current = drawingHistoryRef.current.length - 1;
  }, [getPaintCtx]);

  const undoDraw = useCallback(() => {
    const ctx = getPaintCtx();
    if (!ctx) return;
    if (historyIndexRef.current > 0) {
      loadedCutoutSpriteRef.current = null;
      historyIndexRef.current--;
      const previousState = drawingHistoryRef.current[historyIndexRef.current];
      ctx.putImageData(previousState, 0, 0);
      showToast('이전 획을 되돌렸습니다 ↩️');
    } else {
      showToast('되돌릴 선이 없습니다.');
    }
  }, [getPaintCtx, showToast]);

  const clearPaintCanvas = useCallback(
    (silent = false) => {
      const canvas = paintCanvasRef.current;
      const ctx = getPaintCtx();
      if (!canvas || !ctx) return;
      loadedCutoutSpriteRef.current = null;
      const width = canvas.width / 2;
      const height = canvas.height / 2;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      saveDrawHistory();
      if (!silent) {
        showToast('새 캔버스가 준비되었습니다 ✨');
      }
    },
    [getPaintCtx, saveDrawHistory, showToast]
  );

  const drawRandomPreset = useCallback(() => {
    const canvas = paintCanvasRef.current;
    const ctx = getPaintCtx();
    if (!canvas || !ctx) return;

    clearPaintCanvas(true);
    const w = canvas.width / 2;
    const h = canvas.height / 2;
    const presets = ['cat', 'starman', 'alien'] as const;
    const chosen = presets[Math.floor(Math.random() * presets.length)];

    ctx.lineWidth = 8;
    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#000000';

    if (chosen === 'cat') {
      ctx.beginPath();
      ctx.arc(w / 2, h / 2 - 20, 50, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(w / 2 - 40, h / 2 - 55);
      ctx.lineTo(w / 2 - 25, h / 2 - 95);
      ctx.lineTo(w / 2 - 10, h / 2 - 68);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w / 2 + 10, h / 2 - 68);
      ctx.lineTo(w / 2 + 25, h / 2 - 95);
      ctx.lineTo(w / 2 + 40, h / 2 - 55);
      ctx.stroke();

      ctx.fillRect(w / 2 - 22, h / 2 - 25, 8, 8);
      ctx.fillRect(w / 2 + 14, h / 2 - 25, 8, 8);
      ctx.beginPath();
      ctx.arc(w / 2, h / 2 - 10, 8, 0, Math.PI);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(w / 2, h / 2 + 30);
      ctx.lineTo(w / 2, h / 2 + 95);
      ctx.moveTo(w / 2, h / 2 + 50);
      ctx.lineTo(w / 2 - 45, h / 2 + 30);
      ctx.moveTo(w / 2, h / 2 + 50);
      ctx.lineTo(w / 2 + 45, h / 2 + 30);
      ctx.moveTo(w / 2, h / 2 + 95);
      ctx.lineTo(w / 2 - 30, h / 2 + 145);
      ctx.moveTo(w / 2, h / 2 + 95);
      ctx.lineTo(w / 2 + 30, h / 2 + 145);
      ctx.stroke();
    } else if (chosen === 'starman') {
      ctx.strokeStyle = '#f97316';
      ctx.beginPath();
      const cx = w / 2;
      const cy = h / 2 - 10;
      const spikes = 5;
      const outer = 70;
      const inner = 32;
      let rot = (Math.PI / 2) * 3;
      const step = Math.PI / spikes;
      ctx.moveTo(cx, cy - outer);
      for (let i = 0; i < spikes; i++) {
        let x = cx + Math.cos(rot) * outer;
        let y = cy + Math.sin(rot) * outer;
        ctx.lineTo(x, y);
        rot += step;
        x = cx + Math.cos(rot) * inner;
        y = cy + Math.sin(rot) * inner;
        ctx.lineTo(x, y);
        rot += step;
      }
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = '#000000';
      ctx.fillRect(cx - 30, cy - 15, 24, 14);
      ctx.fillRect(cx + 6, cy - 15, 24, 14);
      ctx.strokeRect(cx - 32, cy - 16, 64, 16);
    } else {
      ctx.strokeStyle = '#06b6d4';
      ctx.strokeRect(w / 2 - 45, h / 2 - 70, 90, 75);
      ctx.beginPath();
      ctx.moveTo(w / 2, h / 2 - 70);
      ctx.lineTo(w / 2, h / 2 - 95);
      ctx.arc(w / 2, h / 2 - 100, 6, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(w / 2 - 20, h / 2 - 35, 12, 0, Math.PI * 2);
      ctx.arc(w / 2 + 20, h / 2 - 35, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(w / 2 - 15, h / 2 - 15, 30, 8);

      ctx.beginPath();
      ctx.moveTo(w / 2 - 25, h / 2 + 5);
      ctx.lineTo(w / 2 - 35, h / 2 + 65);
      ctx.moveTo(w / 2 + 25, h / 2 + 5);
      ctx.lineTo(w / 2 + 35, h / 2 + 65);
      ctx.stroke();
    }

    saveDrawHistory();
    showToast('재미있는 예시 그림이 소환되었습니다! 🪄');
  }, [clearPaintCanvas, getPaintCtx, saveDrawHistory, showToast]);

  const persistCutouts = useCallback((nextItems: SavedCutoutItem[]) => {
    try {
      window.localStorage.setItem(SAVED_CUTOUTS_STORAGE_KEY, JSON.stringify(nextItems));
    } catch {
      // Storage quota full: trim older items and retry once
      try {
        const trimmed = nextItems.slice(0, Math.max(1, Math.floor(nextItems.length / 2)));
        window.localStorage.setItem(SAVED_CUTOUTS_STORAGE_KEY, JSON.stringify(trimmed));
      } catch {
        // ignore storage quota errors
      }
    }
  }, []);

  const addToSavedCutouts = useCallback(
    (dataUrl: string, width: number, height: number) => {
      setSavedCutouts((prev) => {
        if (prev[0]?.dataUrl === dataUrl) return prev;
        const item: SavedCutoutItem = {
          id: `cutout-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl,
          width,
          height,
          createdAt: Date.now(),
        };
        const next = [item, ...prev.filter((p) => p.dataUrl !== dataUrl)].slice(
          0,
          MAX_SAVED_CUTOUTS
        );
        persistCutouts(next);
        return next;
      });
    },
    [persistCutouts]
  );

  const drawCutoutOntoPaintCanvas = useCallback(
    (source: HTMLCanvasElement | HTMLImageElement, srcW: number, srcH: number, dataUrl: string) => {
      const canvas = paintCanvasRef.current;
      const ctx = getPaintCtx();
      if (!canvas || !ctx || !srcW || !srcH) return;

      const w = canvas.width / 2;
      const h = canvas.height / 2;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const scale = Math.min((w - 24) / srcW, (h - 24) / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const offsetX = (w - drawW) / 2;
      const offsetY = (h - drawH) / 2;

      ctx.drawImage(source, offsetX, offsetY, drawW, drawH);

      // Keep the lossless transparent PNG cutout ready for immediate spawning
      const spriteImg = new Image();
      spriteImg.src = dataUrl;
      loadedCutoutSpriteRef.current = {
        image: spriteImg,
        width: drawW,
        height: drawH,
      };

      saveDrawHistory();
    },
    [getPaintCtx, saveDrawHistory]
  );

  const handleSaveCutoutOnly = useCallback(
    ({ dataUrl, width, height }: SavedCutoutPayload) => {
      addToSavedCutouts(dataUrl, width, height);
      showToast('💾 배경이 제거된 투명 누끼 PNG를 저장했어요!');
    },
    [addToSavedCutouts, showToast]
  );

  const handleApplyCutout = useCallback(
    ({ canvas: cutoutCanvas, dataUrl, width, height }: SavedCutoutPayload) => {
      addToSavedCutouts(dataUrl, width, height);
      drawCutoutOntoPaintCanvas(cutoutCanvas, width, height, dataUrl);
      showToast('✂️ 누끼 저장 & 캔버스 적용 완료! 바로 춤추게 해보세요!');
    },
    [addToSavedCutouts, drawCutoutOntoPaintCanvas, showToast]
  );

  const handleLoadSavedCutout = useCallback(
    (item: SavedCutoutItem) => {
      const img = new Image();
      img.onload = () => {
        drawCutoutOntoPaintCanvas(img, img.width || item.width, img.height || item.height, item.dataUrl);
        showToast('✂️ 저장된 누끼를 캔버스에 불러왔어요!');
      };
      img.src = item.dataUrl;
    },
    [drawCutoutOntoPaintCanvas, showToast]
  );

  const handleDeleteSavedCutout = useCallback(
    (id: string) => {
      setSavedCutouts((prev) => {
        const next = prev.filter((item) => item.id !== id);
        persistCutouts(next);
        return next;
      });
      showToast('저장된 누끼를 삭제했습니다.');
    },
    [persistCutouts, showToast]
  );

  const extractCharacterSprite = useCallback((): SpriteData | null => {
    if (loadedCutoutSpriteRef.current) {
      return loadedCutoutSpriteRef.current;
    }

    const canvas = paintCanvasRef.current;
    const ctx = getPaintCtx();
    if (!canvas || !ctx) return null;

    const w = canvas.width;
    const h = canvas.height;
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    let nonWhitePixelCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];

        if (a > 30 && (r < 240 || g < 240 || b < 240)) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          nonWhitePixelCount++;
        }
      }
    }

    if (nonWhitePixelCount < 60) {
      showToast('⚠️ 먼저 캔버스에 캐릭터를 그려주세요!');
      return null;
    }

    const pad = 16;
    minX = Math.max(0, minX - pad);
    minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad);
    maxY = Math.min(h - 1, maxY + pad);

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;

    const offscreen = document.createElement('canvas');
    offscreen.width = cropW;
    offscreen.height = cropH;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return null;

    const croppedData = ctx.getImageData(minX, minY, cropW, cropH);
    const cData = croppedData.data;

    for (let i = 0; i < cData.length; i += 4) {
      const r = cData[i];
      const g = cData[i + 1];
      const b = cData[i + 2];
      if (r > 230 && g > 230 && b > 230) {
        cData[i + 3] = 0;
      }
    }
    offCtx.putImageData(croppedData, 0, 0);

    const spriteImg = new Image();
    spriteImg.src = offscreen.toDataURL();

    return {
      image: spriteImg,
      width: cropW / 2,
      height: cropH / 2,
    };
  }, [getPaintCtx, showToast]);

  const spawnCharacter = useCallback(() => {
    const sprite = extractCharacterSprite();
    const stageCanvas = stageCanvasRef.current;
    if (!sprite || !stageCanvas) return;

    const rect = stageCanvas.getBoundingClientRect();
    const newDancer = new Dancer(sprite, selectedDance, rect, dancersRef.current.length);
    dancersRef.current.push(newDancer);

    setDancerCount(dancersRef.current.length);
    burstConfetti(newDancer.x, newDancer.y, 40);
    playSpawnSound();
    showToast(`🎉 새로운 댄서 합류 완료! (총 ${dancersRef.current.length}명)`);

    if (!isMusicPlayingRef.current) {
      toggleMusic();
    }
  }, [burstConfetti, extractCharacterSprite, playSpawnSound, selectedDance, showToast, toggleMusic]);

  const removeDancerAt = useCallback(
    (index: number) => {
      if (index < 0 || index >= dancersRef.current.length) return;
      const target = dancersRef.current[index];
      burstConfetti(target.x, target.y, 35);
      playPoofTypeSound();
      dancersRef.current.splice(index, 1);
      setDancerCount(dancersRef.current.length);
      showToast('댄서 1명이 퇴장했습니다 👋');
    },
    [burstConfetti, playPoofTypeSound, showToast]
  );

  const removeLastDancer = useCallback(() => {
    if (dancersRef.current.length === 0) {
      showToast('무대에 퇴장할 댄서가 없습니다.');
      return;
    }
    removeDancerAt(dancersRef.current.length - 1);
  }, [removeDancerAt, showToast]);

  const clearAllDancers = useCallback(() => {
    if (dancersRef.current.length === 0) {
      showToast('무대에 댄서가 아직 없습니다.');
      return;
    }
    const stageCanvas = stageCanvasRef.current;
    if (stageCanvas) {
      const dpr = window.devicePixelRatio || 1;
      const w = stageCanvas.width / dpr;
      const h = stageCanvas.height / dpr;
      burstConfetti(w * 0.3, h * 0.5, 25);
      burstConfetti(w * 0.7, h * 0.5, 25);
    }
    playPoofTypeSound();
    dancersRef.current = [];
    setDancerCount(0);
    showToast('모든 댄서가 퇴장했습니다 👋');
  }, [burstConfetti, playPoofTypeSound, showToast]);

  // Initialize paint canvas & preset on mount
  useEffect(() => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const size = Math.min(rect.width || 380, 420);
    canvas.width = size * 2;
    canvas.height = size * 2;
    ctx.setTransform(2, 0, 0, 2, 0, 0);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    saveDrawHistory();

    const presetTimer = window.setTimeout(() => {
      drawRandomPreset();
    }, 200);

    return () => {
      window.clearTimeout(presetTimer);
    };
  }, [drawRandomPreset, saveDrawHistory]);

  // Paint canvas drawing listeners
  useEffect(() => {
    const canvas = paintCanvasRef.current;
    if (!canvas) return;

    const getCoords = (e: MouseEvent | TouchEvent) => {
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      return {
        x: (clientX - rect.left) * (canvas.width / 2 / rect.width),
        y: (clientY - rect.top) * (canvas.height / 2 / rect.height),
      };
    };

    const startDrawing = (e: MouseEvent | TouchEvent) => {
      e.preventDefault();
      const ctx = getPaintCtx();
      if (!ctx) return;
      loadedCutoutSpriteRef.current = null;
      isDrawingRef.current = true;
      const coords = getCoords(e);
      lastDrawPosRef.current = coords;

      const color = isEraserRef.current ? '#ffffff' : brushColorRef.current;
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = brushSizeRef.current;
      ctx.arc(coords.x, coords.y, brushSizeRef.current / 2, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    };

    const drawStroke = (e: MouseEvent | TouchEvent) => {
      if (!isDrawingRef.current) return;
      e.preventDefault();
      const ctx = getPaintCtx();
      if (!ctx) return;
      const coords = getCoords(e);

      const color = isEraserRef.current ? '#ffffff' : brushColorRef.current;
      ctx.beginPath();
      ctx.moveTo(lastDrawPosRef.current.x, lastDrawPosRef.current.y);
      ctx.lineTo(coords.x, coords.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = brushSizeRef.current;
      ctx.stroke();

      lastDrawPosRef.current = coords;
    };

    const stopDrawing = () => {
      if (isDrawingRef.current) {
        isDrawingRef.current = false;
        saveDrawHistory();
      }
    };

    canvas.addEventListener('mousedown', startDrawing);
    canvas.addEventListener('mousemove', drawStroke);
    window.addEventListener('mouseup', stopDrawing);

    canvas.addEventListener('touchstart', startDrawing, { passive: false });
    canvas.addEventListener('touchmove', drawStroke, { passive: false });
    window.addEventListener('touchend', stopDrawing);

    return () => {
      canvas.removeEventListener('mousedown', startDrawing);
      canvas.removeEventListener('mousemove', drawStroke);
      window.removeEventListener('mouseup', stopDrawing);
      canvas.removeEventListener('touchstart', startDrawing);
      canvas.removeEventListener('touchmove', drawStroke);
      window.removeEventListener('touchend', stopDrawing);
    };
  }, [getPaintCtx, saveDrawHistory]);

  // Stage animation loop, resize, and drag/delete interaction
  useEffect(() => {
    const stageCanvas = stageCanvasRef.current;
    const stageContainer = stageContainerRef.current;
    if (!stageCanvas || !stageContainer) return;
    const stageCtx = stageCanvas.getContext('2d');
    if (!stageCtx) return;

    const resizeStage = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = stageContainer.getBoundingClientRect();
      stageCanvas.width = rect.width * dpr;
      stageCanvas.height = rect.height * dpr;
      stageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      dancersRef.current.forEach((dancer) => {
        dancer.groundY = rect.height - 50 - Math.random() * 70;
      });
    };

    resizeStage();
    window.addEventListener('resize', resizeStage);

    const renderStageTheme = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const theme = stageThemeRef.current;
      if (theme === 'disco') {
        const grad = ctx.createLinearGradient(0, 0, 0, height);
        grad.addColorStop(0, '#0f051d');
        grad.addColorStop(0.6, '#180b33');
        grad.addColorStop(1, '#05010a');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);

        ctx.strokeStyle = 'rgba(236, 72, 153, 0.25)';
        ctx.lineWidth = 1.5;
        const horizon = height * 0.65;
        for (let i = -width; i <= width * 2; i += 70) {
          ctx.beginPath();
          ctx.moveTo(width / 2, horizon);
          ctx.lineTo(i, height);
          ctx.stroke();
        }
        for (let y = horizon; y <= height; y += (height - horizon) / 6) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
          ctx.stroke();
        }
      } else if (theme === 'chalkboard') {
        ctx.fillStyle = '#1c3829';
        ctx.fillRect(0, 0, width, height);
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.strokeRect(10, 10, width - 20, height - 20);
        ctx.fillStyle = 'rgba(255,255,255,0.15)';
        ctx.font = '24px Jua';
        ctx.fillText('쉬는시간 댄스 배틀 🎶', 24, 44);
      } else if (theme === 'outerspace') {
        ctx.fillStyle = '#030712';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = '#ffffff';
        for (let i = 0; i < 40; i++) {
          const sx = (Math.sin(i * 99 + beatTickRef.current * 0.05) * 0.5 + 0.5) * width;
          const sy = (Math.cos(i * 33) * 0.5 + 0.5) * height;
          ctx.fillRect(sx, sy, (i % 3) + 1, (i % 3) + 1);
        }
      }
    };

    let rafId = 0;
    const loop = () => {
      beatTickRef.current++;
      const dpr = window.devicePixelRatio || 1;
      const width = stageCanvas.width / dpr;
      const height = stageCanvas.height / dpr;

      stageCtx.clearRect(0, 0, width, height);
      renderStageTheme(stageCtx, width, height);

      dancersRef.current.forEach((dancer) => {
        dancer.update(width);
        dancer.draw(stageCtx);
      });

      for (let i = particlesRef.current.length - 1; i >= 0; i--) {
        const p = particlesRef.current[i];
        p.update();
        p.draw(stageCtx);
        if (p.alpha <= 0) {
          particlesRef.current.splice(i, 1);
        }
      }

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    const getStagePointerPos = (e: MouseEvent | TouchEvent) => {
      const rect = stageCanvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      return {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
    };

    const handleStageMouseDown = (e: MouseEvent) => {
      const pos = getStagePointerPos(e);
      for (let i = dancersRef.current.length - 1; i >= 0; i--) {
        const d = dancersRef.current[i];
        if (d.isDeleteBtnClicked(pos.x, pos.y)) {
          removeDancerAt(i);
          return;
        }
      }
      for (let i = dancersRef.current.length - 1; i >= 0; i--) {
        const d = dancersRef.current[i];
        if (d.containsPoint(pos.x, pos.y)) {
          activeDragDancerRef.current = d;
          d.isDragged = true;
          dragOffsetRef.current = { x: pos.x - d.x, y: pos.y - d.y };
          burstConfetti(pos.x, pos.y, 10);
          playBoingSound();
          break;
        }
      }
    };

    const handleStageMouseMove = (e: MouseEvent) => {
      if (!activeDragDancerRef.current) return;
      const pos = getStagePointerPos(e);
      activeDragDancerRef.current.x = pos.x - dragOffsetRef.current.x;
      activeDragDancerRef.current.y = pos.y - dragOffsetRef.current.y;
      activeDragDancerRef.current.groundY = Math.max(100, pos.y - dragOffsetRef.current.y);
    };

    const handleStageMouseUp = () => {
      if (activeDragDancerRef.current) {
        activeDragDancerRef.current.isDragged = false;
        burstConfetti(activeDragDancerRef.current.x, activeDragDancerRef.current.y, 15);
        activeDragDancerRef.current = null;
      }
    };

    const handleStageTouchStart = (e: TouchEvent) => {
      const pos = getStagePointerPos(e);
      for (let i = dancersRef.current.length - 1; i >= 0; i--) {
        const d = dancersRef.current[i];
        if (d.isDeleteBtnClicked(pos.x, pos.y)) {
          e.preventDefault();
          removeDancerAt(i);
          return;
        }
      }
      for (let i = dancersRef.current.length - 1; i >= 0; i--) {
        const d = dancersRef.current[i];
        if (d.containsPoint(pos.x, pos.y)) {
          activeDragDancerRef.current = d;
          d.isDragged = true;
          dragOffsetRef.current = { x: pos.x - d.x, y: pos.y - d.y };
          burstConfetti(pos.x, pos.y, 12);
          playBoingSound();
          break;
        }
      }
    };

    const handleStageTouchMove = (e: TouchEvent) => {
      if (!activeDragDancerRef.current) return;
      e.preventDefault();
      const pos = getStagePointerPos(e);
      activeDragDancerRef.current.x = pos.x - dragOffsetRef.current.x;
      activeDragDancerRef.current.y = pos.y - dragOffsetRef.current.y;
      activeDragDancerRef.current.groundY = Math.max(100, pos.y - dragOffsetRef.current.y);
    };

    const handleStageTouchEnd = () => {
      if (activeDragDancerRef.current) {
        activeDragDancerRef.current.isDragged = false;
        activeDragDancerRef.current = null;
      }
    };

    stageCanvas.addEventListener('mousedown', handleStageMouseDown);
    window.addEventListener('mousemove', handleStageMouseMove);
    window.addEventListener('mouseup', handleStageMouseUp);
    stageCanvas.addEventListener('touchstart', handleStageTouchStart, { passive: false });
    window.addEventListener('touchmove', handleStageTouchMove, { passive: false });
    window.addEventListener('touchend', handleStageTouchEnd);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resizeStage);
      stageCanvas.removeEventListener('mousedown', handleStageMouseDown);
      window.removeEventListener('mousemove', handleStageMouseMove);
      window.removeEventListener('mouseup', handleStageMouseUp);
      stageCanvas.removeEventListener('touchstart', handleStageTouchStart);
      window.removeEventListener('touchmove', handleStageTouchMove);
      window.removeEventListener('touchend', handleStageTouchEnd);
    };
  }, [burstConfetti, playBoingSound, removeDancerAt]);

  // Ctrl+Z undo shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undoDraw();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [undoDraw]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      try {
        drumLoopRef.current?.stop();
        Tone.getTransport().stop();
      } catch {
        // ignore
      }
    };
  }, []);

  return (
    <div className="bg-slate-950 text-white h-screen min-h-screen overflow-hidden flex flex-col justify-between">
      {/* Header */}
      <header className="w-full bg-slate-900/80 backdrop-blur-md border-b border-purple-500/30 px-4 py-2.5 flex items-center justify-between z-30 shadow-lg">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-pink-500 to-indigo-600 flex items-center justify-center text-xl shadow-lg shadow-pink-500/40 animate-bounce">
            🕺
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-wider bg-clip-text text-transparent bg-gradient-to-r from-pink-400 via-yellow-300 to-cyan-400">
              둠칫둠칫 낙서 댄스 파티!
            </h1>
            <p className="text-xs text-purple-300 hidden sm:block">
              쉬는 시간 10분 순삭! 그린 캐릭터가 신나게 춤춰요
            </p>
          </div>
        </div>

        {/* Global Stage Controls */}
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={toggleMusic}
            className="btn-pop px-3 py-1.5 sm:px-4 sm:py-2 rounded-xl bg-purple-900/60 hover:bg-purple-800 text-yellow-300 border border-purple-400/50 flex items-center gap-2 text-sm"
          >
            <i
              className={
                isMusicPlaying
                  ? 'fa-solid fa-volume-high text-pink-400'
                  : 'fa-solid fa-volume-xmark'
              }
            />
            <span className="hidden sm:inline">{isMusicPlaying ? 'BGM 끄기' : 'BGM 켜기'}</span>
          </button>

          <select
            value={stageTheme}
            onChange={(e) => setStageTheme(e.target.value as StageTheme)}
            className="bg-slate-800 border border-purple-500/40 text-purple-200 text-xs sm:text-sm rounded-xl px-2.5 py-1.5 sm:py-2 focus:outline-none focus:ring-2 focus:ring-pink-500"
          >
            <option value="disco">✨ 네온 클럽</option>
            <option value="chalkboard">🏫 방과후 칠판</option>
            <option value="outerspace">🚀 우주 스테이션</option>
          </select>

          <button
            type="button"
            onClick={removeLastDancer}
            title="마지막 댄서 1명 퇴장"
            className="btn-pop px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl bg-amber-900/60 hover:bg-amber-800 text-amber-300 border border-amber-500/40 text-xs sm:text-sm flex items-center gap-1.5"
          >
            <i className="fa-solid fa-user-minus" />
            <span className="hidden md:inline">1명 퇴장</span>
          </button>

          <button
            type="button"
            onClick={clearAllDancers}
            title="모든 댄서 퇴장"
            className="btn-pop px-3 py-1.5 sm:px-3 sm:py-2 rounded-xl bg-rose-900/60 hover:bg-rose-800 text-rose-300 border border-rose-500/40 text-sm flex items-center gap-1.5"
          >
            <i className="fa-solid fa-trash-can" />
            <span className="hidden md:inline">전체 퇴장</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 relative w-full flex flex-col md:flex-row overflow-hidden p-2 sm:p-4 gap-3 sm:gap-4">
        {/* LEFT: Dynamic Dance Stage */}
        <section
          ref={stageContainerRef}
          className="relative flex-1 bg-gradient-to-b from-indigo-950 via-slate-900 to-black rounded-3xl overflow-hidden border-2 border-purple-500/40 disco-glow flex flex-col"
        >
          {/* Ambient Spotlights */}
          {stageTheme !== 'chalkboard' && (
            <>
              <div className="spotlight-1 pointer-events-none absolute -top-16 left-8 w-72 h-[120%] bg-gradient-to-b from-cyan-400/25 via-pink-500/10 to-transparent blur-2xl" />
              <div className="spotlight-2 pointer-events-none absolute -top-16 right-8 w-72 h-[120%] bg-gradient-to-b from-yellow-300/25 via-purple-500/10 to-transparent blur-2xl" />
            </>
          )}

          {/* Stage Mirror Ball Graphic */}
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 text-center opacity-85">
            <div className="w-10 h-10 md:w-12 md:h-12 mx-auto rounded-full bg-gradient-to-br from-yellow-200 via-pink-400 to-purple-600 shadow-lg shadow-pink-500/50 flex items-center justify-center text-xl animate-[spin_8s_linear_infinite]">
              🪩
            </div>
            <div className="w-0.5 h-6 bg-slate-400/40 mx-auto -mt-16" />
          </div>

          {/* Stage Top Counter */}
          <div className="absolute top-3 left-4 z-10 bg-slate-900/70 backdrop-blur px-3 py-1 rounded-full border border-purple-500/30 text-xs text-purple-200 flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            현재 댄서: <b className="text-pink-400 text-sm">{dancerCount}</b> 명
          </div>

          <div className="absolute top-3 right-4 z-10 text-xs text-slate-300 bg-black/50 px-3 py-1 rounded-full border border-white/10 hidden sm:flex items-center gap-2">
            <span>
              💡 팁: 캐릭터 머리 위 ❌를 누르면 개별 퇴장 / 드래그해서 던질 수도 있어요!
            </span>
          </div>

          {/* Main Stage Canvas */}
          <canvas
            ref={stageCanvasRef}
            className="w-full h-full flex-1 block cursor-grab active:cursor-grabbing"
          />

          {/* Empty State Hint */}
          <div
            className={`absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-4 transition-opacity duration-300 ${
              dancerCount === 0 ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="text-5xl md:text-6xl mb-3 animate-bounce">🎨 ➡️ 🕺</div>
            <p className="text-lg md:text-xl font-bold text-pink-300 drop-shadow">
              오른쪽(또는 아래)에서 손그림을 그려보세요!
            </p>
            <p className="text-xs md:text-sm text-slate-400 mt-1 max-w-sm">
              눈, 코, 입, 팔다리를 그리고 [춤추게 하기!]를 누르면 무대에 바로 등장해 신나게 춤을
              춥니다.
            </p>
          </div>

          {/* Stage Floor overlay */}
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-28 bg-gradient-to-t from-purple-950/60 to-transparent border-t border-purple-500/20" />
        </section>

        {/* RIGHT/BOTTOM: Drawing Studio Panel */}
        <aside className="w-full md:w-[380px] lg:w-[420px] bg-slate-900/90 backdrop-blur-md rounded-3xl border-2 border-purple-500/40 p-3 sm:p-4 flex flex-col gap-3 shadow-2xl flex-shrink-0 overflow-y-auto">
          {/* Studio Header */}
          <div className="flex items-center justify-between pb-1 border-b border-slate-700/60">
            <div className="flex items-center gap-2">
              <span className="text-lg">✏️</span>
              <h2 className="text-base sm:text-lg font-bold text-yellow-300">
                캐릭터 그리기 스튜디오
              </h2>
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={undoDraw}
                title="되돌리기 (Ctrl+Z)"
                className="btn-pop px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-200 border border-slate-600"
              >
                <i className="fa-solid fa-rotate-left mr-1" /> 되돌리기
              </button>
              <button
                type="button"
                onClick={() => clearPaintCanvas(false)}
                title="전체 지우기"
                className="btn-pop px-2.5 py-1 text-xs bg-rose-950/50 hover:bg-rose-900 rounded-lg text-rose-300 border border-rose-800/60"
              >
                <i className="fa-solid fa-eraser mr-1" /> 새로 그리기
              </button>
            </div>
          </div>

          {/* Drawing Canvas Area */}
          <div className="relative w-full aspect-square bg-slate-950 rounded-2xl overflow-hidden border-2 border-dashed border-slate-700 shadow-inner group">
            <canvas
              ref={paintCanvasRef}
              className="w-full h-full block touch-none cursor-crosshair bg-white"
            />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-10">
              <span className="text-6xl text-slate-900 font-black">+</span>
            </div>
          </div>

          {/* Tools: Color Palette & Brush Size */}
          <div className="flex flex-col gap-2">
            {/* Palette Colors */}
            <div className="flex items-center justify-between gap-1 overflow-x-auto py-1">
              <span className="text-xs text-slate-400 font-sans mr-1">색상</span>
              <div className="flex items-center gap-2">
                {PALETTE.map((color) => {
                  const isActive = color === brushColor && !isEraser;
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => {
                        setBrushColor(color);
                        setIsEraser(false);
                      }}
                      className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full border-2 transition-transform btn-pop flex items-center justify-center ${
                        isActive
                          ? 'scale-110 border-white ring-2 ring-pink-500'
                          : 'border-slate-700'
                      }`}
                      style={{ backgroundColor: color }}
                      aria-label={`색상 ${color}`}
                    />
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsEraser((prev) => {
                    const next = !prev;
                    showToast(next ? '지우개 모드 선택됨' : '펜 그리기 모드');
                    return next;
                  });
                }}
                className={`btn-pop px-2.5 py-1.5 rounded-xl border text-xs flex items-center gap-1 whitespace-nowrap ${
                  isEraser
                    ? 'bg-pink-600 text-white border-pink-400'
                    : 'border-slate-600 bg-slate-800 text-slate-200'
                }`}
                title="지우개"
              >
                <i className="fa-solid fa-eraser" /> 지우개
              </button>
            </div>

            {/* Brush Thickness, Camera & Quick Template */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 flex-1">
                <span className="text-xs text-slate-400 font-sans">굵기</span>
                <input
                  type="range"
                  min={3}
                  max={30}
                  value={brushSize}
                  onChange={(e) => setBrushSize(parseInt(e.target.value, 10))}
                  className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-pink-500"
                />
                <span className="text-xs text-purple-300 w-5 text-right font-mono">
                  {brushSize}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsCameraModalOpen(true)}
                title="종이에 그린 그림을 카메라로 찍기"
                className="btn-pop text-xs bg-emerald-900/70 hover:bg-emerald-800 px-2.5 py-1.5 rounded-xl border border-emerald-500/40 text-emerald-300 flex items-center gap-1 whitespace-nowrap"
              >
                <i className="fa-solid fa-camera" /> 촬영
              </button>

              <button
                type="button"
                onClick={drawRandomPreset}
                className="btn-pop text-xs bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 rounded-xl border border-purple-500/30 text-cyan-300 flex items-center gap-1 whitespace-nowrap"
              >
                <i className="fa-solid fa-wand-magic-sparkles" /> 깜짝 예시
              </button>
            </div>
          </div>

          {/* Saved Transparent Cutouts Tray */}
          {savedCutouts.length > 0 && (
            <div className="bg-slate-950/60 p-2 rounded-2xl border border-emerald-500/30 flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
                  <i className="fa-solid fa-scissors" /> 저장된 누끼 ({savedCutouts.length})
                </span>
                <span className="text-[10px] text-slate-400">클릭: 불러오기 · ↓: PNG 저장</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {savedCutouts.map((item) => (
                  <div
                    key={item.id}
                    className="relative flex-shrink-0 w-14 h-14 rounded-xl checkerboard-bg border border-slate-700 hover:border-emerald-400 transition-colors overflow-hidden group"
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadSavedCutout(item)}
                      title="캔버스에 불러오기"
                      className="w-full h-full p-1 flex items-center justify-center"
                    >
                      <img
                        src={item.dataUrl}
                        alt="저장된 누끼"
                        className="max-w-full max-h-full object-contain"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        downloadCutoutPng(item.dataUrl, 'nukki-character');
                        showToast('💾 투명 누끼 PNG를 다운로드했어요!');
                      }}
                      title="투명 PNG 저장"
                      className="absolute bottom-0.5 right-0.5 w-5 h-5 rounded-md bg-emerald-600/90 hover:bg-emerald-500 text-white text-[10px] flex items-center justify-center shadow"
                    >
                      <i className="fa-solid fa-download" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSavedCutout(item.id);
                      }}
                      title="보관함에서 삭제"
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600/90 hover:bg-rose-500 text-white text-[9px] opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                    >
                      <i className="fa-solid fa-xmark" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Dance Style Selection */}
          <div className="bg-slate-950/60 p-2.5 rounded-2xl border border-slate-800 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-300 whitespace-nowrap">댄스 스타일:</span>
            <div className="grid grid-cols-4 gap-1 flex-1">
              {DANCE_STYLES.map((style) => {
                const isSelected = selectedDance === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => setSelectedDance(style.id)}
                    className={`text-xs py-1.5 rounded-lg font-bold transition-colors ${
                      isSelected
                        ? 'bg-pink-600 text-white shadow'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {style.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* SUBMIT BUTTON */}
          <button
            type="button"
            onClick={spawnCharacter}
            className="btn-pop w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-pink-500 via-purple-600 to-indigo-600 hover:from-pink-400 hover:to-indigo-500 text-white font-black text-lg md:text-xl shadow-xl shadow-pink-600/30 flex items-center justify-center gap-2 border border-pink-300/30 transition-all"
          >
            <i className="fa-solid fa-wand-magic-sparkles text-yellow-300 animate-[spin_4s_linear_infinite]" />
            <span>무대로 출격! 춤추게 하기 🕺</span>
          </button>
        </aside>
      </main>

      {/* Toast Notification */}
      <div
        className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 border-2 border-pink-500 text-white px-5 py-2.5 rounded-2xl shadow-2xl transition-all duration-300 text-sm font-bold flex items-center gap-2 ${
          toastVisible
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
      >
        <i className="fa-solid fa-circle-info text-pink-400" />
        <span>{toastMsg}</span>
      </div>

      {/* Fixed Live Camera Modal with Cutout & PNG Save */}
      <CameraModal
        isOpen={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
        onApplyCutout={handleApplyCutout}
        onSaveCutoutOnly={handleSaveCutoutOnly}
        onToast={showToast}
      />
    </div>
  );
}
