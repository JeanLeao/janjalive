import { StageCamera, StageCameraControls, type CameraView } from './StageCamera';
import type { CameraSnapshot } from '../media/camera-controller';
import { StageViewControls, CinemaControl, FullscreenControl } from './StageViewControls';
import { WatchPartyPanel, StageContentSelector } from './WatchParty';
import { createPortal } from 'react-dom';
import type { WatchParty } from '../hooks/useWatchParty';
import { COLLABORATION_LIMITS } from '@screen-room/protocol';
import { AnnotationOverlay, type AnnotationChannel, type AnnotationTool } from './AnnotationOverlay';
import React, { useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { useRoomShortcuts } from '../hooks/useRoomShortcuts';
import {
  Box,
  Text,
  Button,
  UnstyledButton,
  Tooltip,
  Menu,
  Popover,
} from '@mantine/core';
import type { RemoteStreamEntry, RoomParticipant } from '../types';
import { usePictureInPicture } from '../hooks/usePictureInPicture';
import { useVideoZoom } from '../hooks/useVideoZoom';
import { useMediaStreamVideo } from '../hooks/useMediaStreamVideo';
import { useVideoScreenshot } from '../hooks/useVideoScreenshot';
import { useIdleStageChrome } from '../hooks/useIdleStageChrome';
import {
  formatDisplayName,
  getAvatarColor,
  getInitials,
} from '../utils/avatar';
import {
  IconScreen,
  IconCinema,
  IconPictureInPicture,
  IconCompare,
  IconCamera,
  IconCheck,
  IconPlus,
  IconMinus,
  IconSignal,
  IconLink,
  IconQrCode,
} from './Icons';

export interface RoomStageProps {
  watchMode: boolean;
  onWatchModeChange: (value: boolean) => void;
  /** Contêiner do header para as abas do palco. */
  stageNavSlot?: HTMLElement | null;
  watch?: WatchParty;
  clipControls?: React.ReactNode;
  onVideoPresented?: (peerId: string, stream: MediaStream) => void;
  annotations?: AnnotationChannel;
  onTogglePointingPermission?: () => void;
  drawingEnabled?: boolean;
  onToggleDrawingPermission?: () => void;
  onClearCollaborativeDrawings?: () => void;
  spectatorCameras?: React.ReactNode;
  interactions?: React.ReactNode;
  /** Acesso contextual às interações quando o header está oculto (Cinema ou tela cheia). */
  interactionAccess?: React.ReactNode;
  onOpenOrFocusInteractions?: () => void;
  isCinema?: boolean;
  onToggleCinema?: () => void;
  remoteConnectionStates?: Record<string, RTCPeerConnectionState>;
  onRetryPeer?: (peerId: string) => void;
  camera?: CameraSnapshot;
  remoteCameraStreams?: Record<string, MediaStream>;
  localStream: MediaStream | null;
  isSharing: boolean;
  remoteStreams: RemoteStreamEntry[];
  featuredStreamId: string | null;
  onSelectFeaturedStream: (streamId: string) => void;
  participants: RoomParticipant[];
  onStartSharing: () => void;
  onCopyInvite: () => void;
  canShareScreen?: boolean | null;
  shortcutsEnabled?: boolean;
  onOpenQrCode?: (triggerEl?: HTMLElement | null) => void;
  onRequestCamera?: () => void;
  onStopCamera?: () => void;
  hasAudioTrack?: boolean;
  onToggleAudioMute?: () => void;
  onTogglePause?: () => void;
}

interface StreamItem {
  id: string; // 'local' or peerId
  stream: MediaStream | null;
  paused?: boolean;
  isLocal: boolean;
  displayName: string;
  hasAudio: boolean;
}

export function RoomStage({
  watchMode,
  onWatchModeChange: setWatchMode,
  stageNavSlot,
  watch,
  clipControls: originalClipControls,
  onVideoPresented,
  annotations,
  onTogglePointingPermission,
  drawingEnabled,
  onToggleDrawingPermission,
  onClearCollaborativeDrawings,
  spectatorCameras,
  interactions,
  interactionAccess,
  onOpenOrFocusInteractions,
  isCinema = false,
  onToggleCinema,
  remoteConnectionStates = {},
  onRetryPeer,
  camera,
  remoteCameraStreams = {},
  localStream,
  isSharing,
  remoteStreams,
  featuredStreamId,
  onSelectFeaturedStream,
  participants,
  onStartSharing,
  onCopyInvite,
  canShareScreen,
  shortcutsEnabled = false,
  onOpenQrCode,
  onRequestCamera,
  onStopCamera,
  hasAudioTrack,
  onToggleAudioMute,
  onTogglePause,
}: RoomStageProps) {
  const clipControls = originalClipControls;
  const [showStreams, setShowStreams] = useState(false);
  const [comparison, setComparison] = useState(false);
  const [primaryControlsExpanded, setPrimaryControlsExpanded] = useState(true);
  const [watchControlsExpanded, setWatchControlsExpanded] = useState(true);
  const [secondaryControlsExpanded, setSecondaryControlsExpanded] = useState(true);
  const [secondaryId, setSecondaryId] = useState<string | null>(null);
  const [audioPreferences, setAudioPreferences] = useState<Record<string, { volume: number; muted: boolean }>>(() => {
    const initial: Record<string, { volume: number; muted: boolean }> = {};
    if (typeof window === 'undefined') return initial;
    try {
      const stored = localStorage.getItem('screen_room_spectator_volume');
      if (stored !== null) {
        const val = Number(stored);
        if (!isNaN(val) && val >= 0 && val <= 1) {
          initial['default'] = { volume: val, muted: false };
        }
      }
    } catch {
      // ignore
    }
    return initial;
  });
  const [manualAudio, setManualAudio] = useState<string | null>(null);
  const previousPrimary = useRef<string | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const primaryPlayerContainerRef = useRef<HTMLDivElement | null>(null);
  const qrBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasInFullscreenRef = useRef(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const previousWatchMode = useRef(watchMode);
  useEffect(() => {
    if (previousWatchMode.current === watchMode) return;
    previousWatchMode.current = watchMode;
    const frame = requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(
        watchMode
          ? '[data-control-id="watch-back"]'
          : '[data-control-id="watch-party"], [data-control-id="empty-watch-entry"]'
      )?.focus()
    );
    return () => cancelAnimationFrame(frame);
  }, [watchMode]);

  // Fullscreen change listener
  useEffect(() => {
    const handleFsChange = () => {
      const isFs = !!stageContainerRef.current && document.fullscreenElement === stageContainerRef.current;
      setIsFullscreen(isFs);
      if (wasInFullscreenRef.current && !isFs) {
        requestAnimationFrame(() => {
          if (stageContainerRef.current && (!document.activeElement || document.activeElement === document.body)) {
            const fsBtn = stageContainerRef.current.querySelector<HTMLElement>('[data-control-id="fullscreen-toggle"]')
              ?? stageContainerRef.current.querySelector<HTMLElement>('[data-control-id="tools-toggle"]');
            if (fsBtn) {
              fsBtn.focus();
            } else {
              stageContainerRef.current.focus();
            }
          }
        });
      }
      wasInFullscreenRef.current = isFs;
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, []);

  useIdleStageChrome(stageContainerRef, isFullscreen);

  const toggleFullscreen = async () => {
    if (!stageContainerRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await stageContainerRef.current.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error('Fullscreen toggle failed:', err);
    }
  };

  const [cameraView, setCameraView] = useState<CameraView>({ mode: 'overlay', position: 'bottom-left' });
  const cameraFor = (item: StreamItem) => item.isLocal
    ? camera?.state === 'live' ? camera.stream : null
    : remoteConnectionStates[item.id] === 'failed' || remoteConnectionStates[item.id] === 'closed'
      ? null : remoteCameraStreams[item.id] ?? null;

  // Build stream items list
  const streamItems: StreamItem[] = [];

  if (isSharing && localStream) {
    const localPart = participants.find((p) => p.isLocal);
    streamItems.push({
      paused: participants.find(p => p.isLocal)?.isPaused,
      id: 'local',
      stream: localStream,
      isLocal: true,
      displayName: formatDisplayName(localPart?.nickname, true),
      hasAudio: localStream.getAudioTracks().length > 0,
    });
  }

  for (const remote of remoteStreams) {
    const remotePart = participants.find((p) => p.peerId === remote.peerId);
    streamItems.push({
      paused: remotePart?.isPaused,
      id: remote.peerId,
      stream: remote.stream,
      isLocal: false,
      displayName: formatDisplayName(remotePart?.nickname, false),
      hasAudio: remotePart?.hasAudio ?? remote.stream.getAudioTracks().some(track => track.readyState === 'live'),
    });
  }

  for (const participant of participants) {
    if (!participant.isLocal && participant.isSharing && participant.isPaused && !streamItems.some(item => item.id === participant.peerId)) {
      streamItems.push({ id: participant.peerId, stream: null, paused: true, isLocal: false,
        displayName: formatDisplayName(participant.nickname, false), hasAudio: false });
    }
  }

  // Active presentation spotlight
  const activeStream =
    streamItems.find((s) => s.id === featuredStreamId) ||
    streamItems[0] ||
    null;

  const secondaryStreams = activeStream
    ? streamItems.filter((s) => s.id !== activeStream.id)
    : [];

  // Comparison is local UI state: only the primary uses the session/F29 callback.
  const comparing = comparison && secondaryStreams.length > 0;
  const secondaryStream = (comparing ? secondaryStreams.find(item => item.id === manualAudio) : undefined)
    ?? secondaryStreams.find(item => item.id === secondaryId)
    ?? secondaryStreams.find(item => item.id === previousPrimary.current)
    ?? secondaryStreams[0];
  const primaryId = activeStream?.id;
  const resolvedSecondaryId = secondaryStream?.id ?? null;
  useEffect(() => {
    if (secondaryStreams.length === 0) setComparison(false);
    setSecondaryId(resolvedSecondaryId);
    previousPrimary.current = primaryId ?? null;
  }, [primaryId, resolvedSecondaryId, secondaryStreams.length]);

  // A vanished source leaves silence until the viewer explicitly selects audio again.
  const audioHistory = useRef<{ source?: string }>({});
  const [audioSuspended, setAudioSuspended] = useState(false);
  const manualValid = comparing && manualAudio !== null &&
    (manualAudio === primaryId || manualAudio === resolvedSecondaryId);
  const sourceId = manualValid ? manualAudio : primaryId;
  const vanished = audioHistory.current.source !== undefined &&
    !streamItems.some(item => item.id === audioHistory.current.source);
  const manualUnavailable = comparing && manualAudio !== null && !manualValid;
  const suspended = audioSuspended || vanished || manualUnavailable;
  useEffect(() => {
    if (vanished || manualUnavailable) setAudioSuspended(true);
    if (!comparing) setManualAudio(null);
    audioHistory.current = { source: sourceId };
  }, [primaryId, sourceId, comparing, vanished, manualUnavailable]);
  const audioFor = (item: StreamItem) => ({
    selected: sourceId === item.id && !suspended,
    preference: audioPreferences[item.id] ?? audioPreferences['default'] ?? { volume: 1, muted: false },
    comparing,
    paused: Boolean(item.paused),
    hasAudio: item.hasAudio,
    select: () => { setAudioSuspended(false); setManualAudio(comparing ? item.id : null); },
    change: (patch: Partial<{ volume: number; muted: boolean }>) => setAudioPreferences(previous => {
      const current = previous[item.id] ?? previous['default'] ?? { volume: 1, muted: false };
      const updated = { ...current, ...patch };
      if (typeof patch.volume === 'number') {
        try { localStorage.setItem('screen_room_spectator_volume', String(patch.volume)); } catch {}
      }
      return { ...previous, [item.id]: updated };
    }),
  });

  const [announceMessage, setAnnounceMessage] = useState<string>('');
  const lastFocusedStreamIdRef = useRef<string | null>(null);
  const wasFocusedOnPreviewRef = useRef(false);
  const lastFocusedControlRef = useRef<{ controlId?: string; ariaLabel?: string; wasInControls?: boolean } | null>(null);

  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      if (target.closest('.secondary-preview-btn')) {
        wasFocusedOnPreviewRef.current = true;
        lastFocusedControlRef.current = null;
      } else if (primaryPlayerContainerRef.current?.contains(target)) {
        wasFocusedOnPreviewRef.current = false;
        const controlId = target.closest('[data-control-id]')?.getAttribute('data-control-id') ?? undefined;
        const ariaLabel = target.getAttribute('aria-label') ?? undefined;
        const wasInControls = Boolean(target.closest('.stage-view-controls'));
        lastFocusedControlRef.current = { controlId, ariaLabel, wasInControls };
      } else {
        wasFocusedOnPreviewRef.current = false;
        lastFocusedControlRef.current = null;
      }
    };

    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, []);

  const captureFocusedElement = useCallback(() => {
    if (typeof document === 'undefined') return;
    const activeEl = document.activeElement as HTMLElement | null;
    if (!activeEl || activeEl === document.body) {
      wasFocusedOnPreviewRef.current = false;
      lastFocusedControlRef.current = null;
      return;
    }

    if (activeEl.closest('.secondary-preview-btn')) {
      wasFocusedOnPreviewRef.current = true;
      lastFocusedControlRef.current = null;
    } else if (primaryPlayerContainerRef.current?.contains(activeEl)) {
      wasFocusedOnPreviewRef.current = false;
      const controlId = activeEl.closest('[data-control-id]')?.getAttribute('data-control-id') ?? undefined;
      const ariaLabel = activeEl.getAttribute('aria-label') ?? undefined;
      const wasInControls = Boolean(activeEl.closest('.stage-view-controls'));
      lastFocusedControlRef.current = { controlId, ariaLabel, wasInControls };
    } else {
      wasFocusedOnPreviewRef.current = false;
      lastFocusedControlRef.current = null;
    }
  }, []);

  const selectPrimary = useCallback((id: string) => {
    captureFocusedElement();
    if (wasFocusedOnPreviewRef.current) {
      lastFocusedStreamIdRef.current = id;
    } else {
      lastFocusedStreamIdRef.current = null;
    }
    setAudioSuspended(false);
    if (!manualValid) setManualAudio(null);
    onSelectFeaturedStream(id);
    const target = streamItems.find(s => s.id === id);
    if (target) {
      setAnnounceMessage(`Transmissão principal: ${target.displayName}`);
    }
  }, [captureFocusedElement, manualValid, onSelectFeaturedStream, streamItems]);

  useEffect(() => {
    if (wasFocusedOnPreviewRef.current) {
      wasFocusedOnPreviewRef.current = false;
      requestAnimationFrame(() => {
        const nextPreview = stageContainerRef.current?.querySelector<HTMLElement>('.secondary-preview-btn');
        if (nextPreview) {
          nextPreview.focus();
        } else {
          stageContainerRef.current?.focus();
        }
      });
      return;
    }

    if (lastFocusedControlRef.current) {
      const saved = lastFocusedControlRef.current;
      lastFocusedControlRef.current = null;
      requestAnimationFrame(() => {
        const currentActive = document.activeElement as HTMLElement | null;
        if (
          currentActive &&
          currentActive !== document.body &&
          currentActive !== stageContainerRef.current &&
          currentActive.isConnected &&
          !primaryPlayerContainerRef.current?.contains(currentActive)
        ) {
          return;
        }

        const container = primaryPlayerContainerRef.current;
        if (!container) return;

        let target: HTMLElement | null = null;
        if (saved.controlId) {
          target = container.querySelector<HTMLElement>(`[data-control-id="${saved.controlId}"]:not([disabled])`);
        }
        if (!target && saved.ariaLabel) {
          target = container.querySelector<HTMLElement>(`[aria-label="${saved.ariaLabel}"]:not([disabled])`);
        }
        if (!target && saved.wasInControls) {
          target = container.querySelector<HTMLElement>('.stage-view-controls button:not([disabled])');
        }
        if (target) {
          target.focus();
        } else {
          stageContainerRef.current?.focus();
        }
      });
    }
  }, [activeStream?.id]);

  const currentIndex = activeStream ? streamItems.findIndex(s => s.id === activeStream.id) : -1;
  const canCycleStreams = streamItems.length > 1;

  const handleNextStream = useCallback(() => {
    if (streamItems.length <= 1 || currentIndex === -1) return;
    const nextIdx = (currentIndex + 1) % streamItems.length;
    const nextStream = streamItems[nextIdx];
    selectPrimary(nextStream.id);
  }, [currentIndex, streamItems, selectPrimary]);

  const handlePrevStream = useCallback(() => {
    if (streamItems.length <= 1 || currentIndex === -1) return;
    const prevIdx = (currentIndex - 1 + streamItems.length) % streamItems.length;
    const prevStream = streamItems[prevIdx];
    selectPrimary(prevStream.id);
  }, [currentIndex, streamItems, selectPrimary]);

  useRoomShortcuts({
    enabled: Boolean(shortcutsEnabled),
    onNextStream: handleNextStream,
    onPrevStream: handlePrevStream,
    canCycleStreams,
    onToggleFullscreen: toggleFullscreen,
    canFullscreen: true,
    onOpenOrFocusInteractions,
    canInteractions: Boolean(onOpenOrFocusInteractions),
    onToggleCamera: camera && (camera.state === 'live' || camera.state === 'requesting' || camera.state === 'publishing')
      ? onStopCamera
      : onRequestCamera,
    onToggleAudioMute: isSharing && hasAudioTrack ? onToggleAudioMute : undefined,
    onTogglePause: isSharing ? onTogglePause : undefined,
  });

  const watchingParticipants = participants.filter((p) => !p.isSharing);
  const stageNav = stageNavSlot && watch && (watchMode || streamItems.length > 0 || watch.state)
    ? createPortal(
        <StageContentSelector
          watchMode={watchMode}
          hasSession={!!watch.state}
          streamCount={streamItems.length}
          onSelectMode={(mode) => setWatchMode(mode === 'watch')}
        />,
        stageNavSlot
      )
    : null;
  const showAccess = isCinema || isFullscreen;

  if (watchMode && watch) {
    return (
      <>
        {stageNav}
        <WatchPartyPanel
          controlsExpanded={watchControlsExpanded}
          onControlsExpandedChange={setWatchControlsExpanded}
          watch={watch}
          participants={participants}
          isCinema={isCinema}
          onToggleCinema={onToggleCinema}
          isFullscreen={isFullscreen}
          onToggleFullscreen={toggleFullscreen}
          showAccess={showAccess}
          interactionAccess={interactionAccess}
          interactions={<>{spectatorCameras}{interactions}</>}
          stageContainerRef={stageContainerRef}
        />
      </>
    );
  }

  // Empty state if no stream is active
  if (!activeStream) {
    return (
      <Box
        ref={stageContainerRef}
        tabIndex={-1}
        className="stage-empty-container"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '2rem',
          backgroundColor: '#080a0f',
          position: 'relative',
        }}
      >
        <Box
          data-stage-live-region
          aria-live="polite"
          aria-atomic="true"
          style={{
            position: 'absolute',
            width: 1,
            height: 1,
            padding: 0,
            margin: -1,
            overflow: 'hidden',
            clip: 'rect(0, 0, 0, 0)',
            whiteSpace: 'nowrap',
            border: 0,
          }}
        >
          {announceMessage}
        </Box>
        <style>{`
          .stage-empty-container { --stage-control-size: 36px; }
          .stage-empty-container :focus-visible { outline: 2px solid #58a6ff; outline-offset: 3px; }
          @media (max-width: 768px), (pointer: coarse) {
            .stage-empty-container { --stage-control-size: 44px; }
          }
        `}</style>
        {spectatorCameras}
        {interactions}
        {stageNav}
        <Box style={{ position: 'absolute', top: 16, right: 16, zIndex: 25, display: 'flex', alignItems: 'flex-start', gap: 8 }}>{clipControls}{showAccess && interactionAccess}</Box>
        {isCinema && <Button onClick={onToggleCinema} mb="md">Sair do Modo Cinema</Button>}
        <Box
          style={{
            maxWidth: '440px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
          }}
        >
          <Box
            style={{
              width: 80,
              height: 80,
              borderRadius: 20,
              backgroundColor: '#161b22',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#8c959f',
              marginBottom: '1.5rem',
            }}
          >
            <IconScreen size={40} />
          </Box>

          <Text size="xl" fw={700} c="#ffffff" mb="xs">
            {participants.some((p) => !p.isLocal && p.isSharing) ? 'Conectando à transmissão' : 'Nenhuma transmissão ativa'}
          </Text>

          <Text size="sm" c="#8c959f" mb="xl" style={{ lineHeight: 1.5 }}>
            Quando alguém compartilhar a tela, ela aparecerá aqui automaticamente.
          </Text>

          {participants.filter((p) => !p.isLocal && p.isSharing && remoteConnectionStates[p.peerId] === 'failed').map((p) => (
            <Button key={p.peerId} onClick={() => onRetryPeer?.(p.peerId)}>Tentar novamente</Button>
          ))}
          <Box
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '10px',
              justifyContent: 'center',
              width: '100%',
              maxWidth: '440px',
            }}
          >
            {canShareScreen === true && (
              <Button
                key="empty-share"
                leftSection={<IconScreen size={16} />}
                onClick={onStartSharing}
                style={{
                  backgroundColor: '#2563eb',
                  fontWeight: 600,
                  height: '42px',
                  padding: '0 1.25rem',
                  flex: '1 1 160px',
                }}
              >
                Compartilhar tela
              </Button>
            )}

            {watch && !watch.state && (
              <Button
                key="empty-watch"
                variant="default"
                data-control-id="empty-watch-entry"
                data-testid="empty-watch-entry"
                aria-label={watch.state ? 'Vídeo compartilhado' : 'Assistir vídeo com a sala'}
                styles={{ label: { whiteSpace: 'normal', textAlign: 'center' } }}
                leftSection={<IconCinema size={16} />}
                onClick={() => setWatchMode(true)}
                disabled={!watch.snapshot}
                style={{
                  backgroundColor: '#161b22',
                  borderColor: 'rgba(255, 255, 255, 0.12)',
                  color: '#e6edf3',
                  height: '42px',
                  padding: '0 1.25rem',
                  flex: '1 1 160px',
                }}
              >
                Vídeo compartilhado
              </Button>
            )}

            <Button
              key="empty-invite"
              variant="default"
              leftSection={<IconLink size={16} />}
              onClick={onCopyInvite}
              style={{
                backgroundColor: '#161b22',
                borderColor: 'rgba(255, 255, 255, 0.12)',
                color: '#e6edf3',
                height: '42px',
                padding: '0 1.25rem',
                flex: '1 1 160px',
              }}
            >
              Copiar convite
            </Button>

            {onOpenQrCode && (
              <Button
                ref={qrBtnRef}
                variant="default"
                leftSection={<IconQrCode size={16} />}
                onClick={() => onOpenQrCode(qrBtnRef.current)}
                style={{
                  backgroundColor: '#161b22',
                  borderColor: 'rgba(255, 255, 255, 0.12)',
                  color: '#e6edf3',
                  height: '42px',
                  padding: '0 1.25rem',
                  flex: '1 1 160px',
                }}
              >
                Mostrar QR Code
              </Button>
            )}
          </Box>
        </Box>
      </Box>
    );
  }

  // Active streaming stage
  return (
    <Box
      ref={stageContainerRef}
      tabIndex={-1}
      className={`stage-main-container${comparing ? ' stage-comparing' : ''}`}
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'row',
        position: 'relative',
        backgroundColor: '#05070a',
        overflow: 'hidden',
        minHeight: 0,
      }}
    >
      <Box
        data-stage-live-region
        aria-live="polite"
        aria-atomic="true"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
          border: 0,
        }}
      >
        {announceMessage}
      </Box>
      {spectatorCameras}
      {interactions}
      <style>{`
        .stage-main-container { --stage-control-size: 36px; }
        .comparison-panel { flex: 1 1 0; min-width: 0; min-height: 0; position: relative; background: #000; display: flex; flex-direction: column; }
        .stage-comparing .comparison-panel + .comparison-panel { border-left: 1px solid rgba(255, 255, 255, 0.08); }
        .comparison-header {
          position: absolute;
          top: 12px;
          left: 12px;
          right: 12px;
          z-index: 26;
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 8px;
          pointer-events: none;
        }
        .comparison-panel:has([data-clip-controls] [aria-expanded="true"]) {
          z-index: 30;
        }
        .comparison-selector-pill {
          pointer-events: auto;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          max-width: min(100%, 340px);
          min-height: var(--stage-control-size);
          padding: 3px 8px 3px 10px;
          border-radius: 999px;
          background: rgba(13, 17, 23, 0.86);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(255, 255, 255, 0.12);
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
        }
        .comparison-role-tag {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.02em;
          color: #94a3b8;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .comparison-role-tag[data-role="primary"] { color: #93c5fd; }
        .comparison-selector-pill select {
          appearance: none;
          -webkit-appearance: none;
          min-width: 0;
          max-width: 170px;
          min-height: calc(var(--stage-control-size) - 6px);
          background-color: rgba(255, 255, 255, 0.06);
          background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
          background-repeat: no-repeat;
          background-position: right 7px center;
          color: #f0f6fc;
          font-size: 12px;
          font-weight: 600;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 999px;
          padding: 2px 24px 2px 10px;
          cursor: pointer;
          text-overflow: ellipsis;
        }
        .comparison-selector-pill select:hover {
          background-color: rgba(255, 255, 255, 0.1);
          border-color: rgba(255, 255, 255, 0.2);
        }
        .comparison-selector-pill select option {
          background: #161b22;
          color: #e6edf3;
        }
        .comparison-meta-badge {
          pointer-events: auto;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 4px 9px;
          border-radius: 999px;
          background: rgba(13, 17, 23, 0.82);
          backdrop-filter: blur(8px);
          border: 1px solid rgba(255, 255, 255, 0.09);
          font-size: 11px;
          font-weight: 500;
          color: #8c959f;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .stage-top-right {
          position: absolute;
          top: 14px;
          right: 14px;
          display: flex;
          align-items: flex-start;
          gap: 8px;
          z-index: 28;
          pointer-events: none;
        }
        .stage-main-container :focus-visible { outline: 2px solid #58a6ff; outline-offset: 2px; }
        .stage-annotations-menu { max-width: calc(100vw - 24px); }
        .stage-annotations-menu [role="menuitem"], .stage-annotations-menu [role="menuitemcheckbox"] { min-height: 44px; }
        .zoom-reset-btn {
          min-width: 44px !important;
          padding: 0 4px !important;
          font-size: 11px !important;
          font-weight: 600 !important;
          font-variant-numeric: tabular-nums;
          color: #e6edf3 !important;
          background: transparent !important;
        }
        .zoom-reset-btn:disabled {
          opacity: 0.85 !important;
          color: #94a3b8 !important;
          cursor: default;
        }
        .zoom-reset-btn:not(:disabled):hover {
          background: rgba(255, 255, 255, 0.08) !important;
          color: #93c5fd !important;
        }
        @media (max-width: 768px), (pointer: coarse) {
          .stage-main-container { --stage-control-size: 44px; }
          .comparison-selector-pill {
            padding: 2px 6px 2px 8px;
          }
          .comparison-selector-pill select {
            min-height: 36px;
            max-width: 136px;
          }
        }
        @media (max-width: 768px) {
          .stage-main-container {
            flex-direction: column !important;
          }
          .stage-comparing {
            overflow-y: auto !important;
            margin-bottom: var(--room-dock-reserve, 100px);
          }
          .stage-comparing .comparison-panel {
            flex: 1 0 420px;
            min-height: 420px;
          }
          .stage-comparing .comparison-panel + .comparison-panel {
            border-left: none;
            border-top: 1px solid rgba(255, 255, 255, 0.1);
          }
          .secondary-streams-panel {
            order: -1 !important;
            width: 100% !important;
            max-height: 105px !important;
            flex-direction: row !important;
            overflow-x: auto !important;
            overflow-y: hidden !important;
            border-left: none !important;
            border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
            border-top: none !important;
            padding: 0.5rem 0.75rem !important;
            gap: 0.6rem !important;
            flex-shrink: 0 !important;
            background-color: #0d1117 !important;
            z-index: 15 !important;
          }
          .secondary-streams-header {
            display: none !important;
          }
          .secondary-preview-btn {
            width: 120px !important;
            min-width: 120px !important;
            flex-shrink: 0 !important;
          }
          .secondary-preview-video-box {
            height: 60px !important;
          }
          .watching-participants-box {
            display: none !important;
          }
        }
        @media (max-width: 640px) {
          .stage-quality-pill { display: none !important; }
          .comparison-meta-badge { display: none !important; }
          .stage-top-right { top: 52px !important; }
          .stage-top-right-access { top: 52px !important; }
          .stage-streamer-badge { top: 52px !important; max-width: calc(100% - 148px); }
        }
        @media (max-width: 440px) {
          .comparison-header {
            top: 8px;
            left: 8px;
            right: 8px;
          }
          .stage-top-right {
            right: 8px;
            gap: 6px;
          }
          .comparison-selector-pill select {
            max-width: 96px;
          }
          .comparison-role-tag {
            font-size: 0;
            gap: 0;
          }
          .stage-streamer-badge {
            left: 8px;
            max-width: calc(100% - 128px);
          }
        }
      `}</style>
      {stageNav}
      <Box className="comparison-panel" role={comparing ? 'region' : undefined} aria-label={comparing ? 'Transmissão principal' : undefined}>
      <Box className={comparing ? 'comparison-header stage-chrome' : (showAccess ? 'stage-top-right stage-top-right-access stage-chrome' : 'stage-top-right stage-chrome')}>
        {comparing && (
          <Box className="comparison-selector-pill">
            <span className="comparison-role-tag" data-role="primary">
              <span style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                backgroundColor: activeStream.paused ? '#eab308' : '#22c55e',
              }} />
              Principal
            </span>
            <select aria-label="Transmissão principal" value={activeStream.id} onChange={event => selectPrimary(event.target.value)}>
              {streamItems.map(item => <option key={item.id} value={item.id}>{item.displayName}</option>)}
            </select>
          </Box>
        )}
        <Box style={{ display: 'flex', alignItems: 'flex-start', gap: comparing ? 6 : 8, pointerEvents: 'auto' }}>
          {comparing ? (
            <span className="comparison-meta-badge">
              <IconSignal size={12} style={{ color: '#22c55e' }} />
              {activeStream.hasAudio ? 'Com áudio' : 'Tela'}
            </span>
          ) : (
            <Box
              className={showAccess ? 'stage-quality-pill stage-quality-pill-compact' : 'stage-quality-pill'}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                minHeight: 'var(--stage-control-size, 36px)',
                backgroundColor: 'rgba(13, 17, 23, 0.85)',
                backdropFilter: 'blur(8px)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                padding: '4px 10px',
                borderRadius: '999px',
              }}
            >
              <IconSignal size={13} style={{ color: '#22c55e' }} />
              <Text size="xs" fw={500} c="#8c959f">
                {activeStream.hasAudio ? 'Tela com áudio' : 'Tela'}
              </Text>
            </Box>
          )}
          {clipControls}
          {showAccess && interactionAccess}
        </Box>
      </Box>
      {/* Main Spotlight Canvas */}
      <Box
        ref={primaryPlayerContainerRef}
        className="comparison-canvas"
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          backgroundColor: '#000000',
          overflow: 'hidden',
          minWidth: 0,
        }}
      >
        {/* Spotlight Video Element */}
        <SpotlightVideoPlayer
          key={activeStream.id}
          cameraStream={cameraFor(activeStream)} cameraView={cameraView} onCameraViewChange={setCameraView}
          cameraName={activeStream.displayName}
          audio={audioFor(activeStream)}
          controlsExpanded={primaryControlsExpanded} onControlsExpandedChange={setPrimaryControlsExpanded}
          onVideoPresented={onVideoPresented}
          remotePeerId={activeStream.isLocal ? undefined : activeStream.id}
          annotations={annotations}
          localPeerId={participants.find((p) => p.isLocal)?.peerId}
          annotationPeerId={participants.find(p => activeStream.isLocal ? p.isLocal : p.peerId === activeStream.id)?.peerId}
          annotationStreamId={participants.find(p => activeStream.isLocal ? p.isLocal : p.peerId === activeStream.id)?.streamId}
          pointingEnabled={participants.find(p => activeStream.isLocal ? p.isLocal : p.peerId === activeStream.id)?.pointingEnabled !== false}
          onTogglePointingPermission={activeStream.isLocal ? onTogglePointingPermission : undefined}
          drawingEnabled={participants.find(p => activeStream.isLocal ? p.isLocal : p.peerId === activeStream.id)?.drawingEnabled === true}
          onToggleDrawingPermission={activeStream.isLocal ? onToggleDrawingPermission : undefined}
          onClearCollaborativeDrawings={activeStream.isLocal ? onClearCollaborativeDrawings : undefined}
          stream={activeStream.paused ? null : activeStream.stream}
          isLocal={activeStream.isLocal}
          connectionState={remoteConnectionStates[activeStream.id]}
          onRetry={() => onRetryPeer?.(activeStream.id)}
          isFullscreen={isFullscreen}
          onToggleFullscreen={toggleFullscreen}
          isCinema={isCinema}
          onToggleCinema={onToggleCinema}
          streamCount={comparing ? 0 : secondaryStreams.length}
          overlayTop={56}
          showStreams={showStreams}
          onToggleStreams={() => setShowStreams(value => !value)}
          comparisonControl={secondaryStreams.length > 0 ? (
            <Tooltip label={comparing ? 'Sair da comparação' : 'Comparar transmissões'} events={{ hover: true, focus: true, touch: false }} withArrow>
              <Button
                variant={comparing ? 'filled' : 'subtle'}
                color={comparing ? 'blue' : 'gray'}
                aria-pressed={comparing}
                aria-label={comparing ? 'Sair da comparação' : 'Comparar'}
                onClick={() => {
                  setManualAudio(null);
                  setAudioSuspended(false);
                  setComparison(value => !value);
                }}
              >
                <IconCompare size={15} aria-hidden />
              </Button>
            </Tooltip>
          ) : undefined}
        />

        {/* Top-Left Streamer Badge (Traditional stage only; in comparison mode the compact selector pill identifies the presenter) */}
        {!comparing && (
          <Box
            className="stage-streamer-badge stage-chrome"
            style={{
              position: 'absolute',
              top: 14,
              left: 14,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              backgroundColor: 'rgba(13, 17, 23, 0.85)',
              backdropFilter: 'blur(8px)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              padding: '4px 11px 4px 5px',
              borderRadius: '20px',
              zIndex: 10,
              pointerEvents: 'auto',
              minWidth: 0,
            }}
          >
            <Box
              style={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                backgroundColor: getAvatarColor(activeStream.displayName).bg,
                color: getAvatarColor(activeStream.displayName).text,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '10px',
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {getInitials(activeStream.displayName)}
            </Box>
            <Text size="xs" fw={600} c="#fff" truncate>
              {activeStream.displayName} · {activeStream.paused ? 'Pausado' : 'Transmitindo'}
            </Text>
            <Box
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                backgroundColor: activeStream.paused ? '#eab308' : '#22c55e',
                flexShrink: 0,
              }}
            />
          </Box>
        )}
      </Box>

      </Box>
      {comparing && secondaryStream && <Box className="comparison-panel" role="region" aria-label="Transmissão secundária">
        <Box className="comparison-header stage-chrome">
          <Box className="comparison-selector-pill">
            <span className="comparison-role-tag" data-role="secondary">
              <span style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                backgroundColor: secondaryStream.paused ? '#eab308' : '#38bdf8',
              }} />
              Secundária
            </span>
            <select aria-label="Transmissão secundária" value={secondaryStream.id} onChange={event => {
              if (manualAudio && manualAudio !== primaryId && manualAudio !== event.target.value) {
                setManualAudio(null);
                setAudioSuspended(true);
              }
              setSecondaryId(event.target.value);
            }}>
              {secondaryStreams.map(item => <option key={item.id} value={item.id}>{item.displayName}</option>)}
            </select>
          </Box>
          <span className="comparison-meta-badge">{sourceId === secondaryStream.id && !suspended ? 'Fonte de áudio' : 'Áudio secundário'}</span>
        </Box>
        <Box className="comparison-canvas" style={{ flex: 1, position: 'relative', minHeight: 0 }}>
          <SpotlightVideoPlayer cameraStream={cameraFor(secondaryStream)} cameraView={cameraView} onCameraViewChange={setCameraView} cameraName={secondaryStream.displayName} key={secondaryStream.id} secondary audio={audioFor(secondaryStream)}
            controlsExpanded={secondaryControlsExpanded} onControlsExpandedChange={setSecondaryControlsExpanded}
            stream={secondaryStream.paused ? null : secondaryStream.stream} isLocal={secondaryStream.isLocal}
            remotePeerId={secondaryStream.isLocal ? undefined : secondaryStream.id} onVideoPresented={onVideoPresented}
            annotations={annotations} localPeerId={participants.find(p => p.isLocal)?.peerId}
            annotationPeerId={participants.find(p => secondaryStream.isLocal ? p.isLocal : p.peerId === secondaryStream.id)?.peerId}
            annotationStreamId={participants.find(p => secondaryStream.isLocal ? p.isLocal : p.peerId === secondaryStream.id)?.streamId}
            connectionState={remoteConnectionStates[secondaryStream.id]} onRetry={() => onRetryPeer?.(secondaryStream.id)}
            isCinema={isCinema} isFullscreen={isFullscreen} onToggleFullscreen={toggleFullscreen}
            overlayTop={56}
            streamCount={0} showStreams={false} onToggleStreams={() => {}} />
        </Box>
      </Box>}

      {/* Multi-Stream Previews (Sidebar on desktop / horizontal carousel on mobile) */}
      {!comparing && secondaryStreams.length > 0 && (!isCinema || showStreams) && (
        <Box
          className="secondary-streams-panel"
          style={{
            width: '240px',
            backgroundColor: '#0d1117',
            borderLeft: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            flexDirection: 'column',
            padding: '1rem',
            gap: '0.85rem',
            overflowY: 'auto',
            zIndex: 5,
          }}
        >
          <Text size="xs" fw={700} c="#8c959f" className="secondary-streams-header" style={{ letterSpacing: '0.05em' }}>
            OUTRAS TRANSMISSÕES ({secondaryStreams.length})
          </Text>

          {secondaryStreams.map((sec) => (
            <PreviewCard
              key={sec.id}
              streamItem={sec}
              onClick={() => selectPrimary(sec.id)}
            />
          ))}

          {/* Watching Participants Chip */}
          {watchingParticipants.length > 0 && (
            <Box
              className="watching-participants-box"
              style={{
                marginTop: 'auto',
                padding: '8px 12px',
                borderRadius: '8px',
                backgroundColor: '#161b22',
                border: '1px solid rgba(255, 255, 255, 0.06)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text size="xs" c="#8c959f">
                Assistindo
              </Text>
              <Text size="xs" fw={700} c="#e6edf3">
                +{watchingParticipants.length}
              </Text>
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}

// Spotlight Video Player Component
type AudioControl = {
  selected: boolean; preference: { volume: number; muted: boolean };
  comparing: boolean; paused: boolean; hasAudio: boolean;
  select: () => void; change: (patch: Partial<{ volume: number; muted: boolean }>) => void;
};

function SpotlightVideoPlayer({
  cameraStream, cameraView, onCameraViewChange, cameraName,
  audio,
  controlsExpanded, onControlsExpandedChange,
  secondary = false, comparisonControl,
  onVideoPresented, remotePeerId,
  annotations, localPeerId, annotationPeerId, annotationStreamId,
  pointingEnabled = true,
  onTogglePointingPermission,
  drawingEnabled = false,
  onToggleDrawingPermission,
  onClearCollaborativeDrawings,
  stream,
  isLocal,
  connectionState,
  onRetry,
  isCinema,
  onToggleCinema,
  streamCount,
  overlayTop = 56,
  showStreams,
  onToggleStreams,
  isFullscreen,
  onToggleFullscreen,
}: {
  cameraStream: MediaStream | null;
  cameraView: CameraView;
  onCameraViewChange: (view: CameraView) => void;
  cameraName: string;
  audio: AudioControl;
  controlsExpanded: boolean;
  onControlsExpandedChange: (expanded: boolean) => void;
  secondary?: boolean;
  comparisonControl?: React.ReactNode;
  overlayTop?: number;
  remotePeerId?: string;
  onVideoPresented?: (peerId: string, stream: MediaStream) => void;
  annotations?: AnnotationChannel;
  localPeerId?: string;
  annotationPeerId?: string;
  annotationStreamId?: string;
  pointingEnabled?: boolean;
  onTogglePointingPermission?: () => void;
  drawingEnabled?: boolean;
  onToggleDrawingPermission?: () => void;
  onClearCollaborativeDrawings?: () => void;
  stream: MediaStream | null;
  isLocal: boolean;
  isCinema: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onToggleCinema?: () => void;
  streamCount: number;
  showStreams: boolean;
  onToggleStreams: () => void;
  connectionState?: RTCPeerConnectionState;
  onRetry?: () => void;
}) {
  // RoomStage selects the sole audible player; local previews never produce sound.
  // Read on every render: tracks that PeerManager adds to a remote stream by
  // script (audio enabled mid-share) never fire `addtrack`.
  const liveAudioTracks = stream?.getAudioTracks().filter(track => track.readyState === 'live') ?? [];
  const hasAudioTrack = liveAudioTracks.length > 0;
  const liveAudioKey = liveAudioTracks.map(track => track.id).join(' ');
  const [, setTrackRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setTrackRevision(revision => revision + 1);
    const tracks = stream?.getAudioTracks() ?? [];
    tracks.forEach(track => track.addEventListener('ended', refresh));
    stream?.addEventListener('addtrack', refresh);
    stream?.addEventListener('removetrack', refresh);
    return () => {
      tracks.forEach(track => track.removeEventListener('ended', refresh));
      stream?.removeEventListener('addtrack', refresh);
      stream?.removeEventListener('removetrack', refresh);
    };
  }, [stream, liveAudioKey]);
  const audioAvailable = Boolean(stream && !audio.paused && audio.hasAudio && hasAudioTrack);
  const [playback, setPlayback] = useState('Conectando');
  const videoRef = useMediaStreamVideo(stream, isLocal || !audio.selected || audio.preference.muted || !audioAvailable, setPlayback, !isLocal && remotePeerId && stream ? () => onVideoPresented?.(remotePeerId, stream) : undefined, audio.preference.volume);
  const [tool, setTool] = useState<AnnotationTool>('navigate');
  const canAnnotate = Boolean(!secondary && isLocal && stream && annotationStreamId && annotations?.available);
  const canPoint = Boolean(!secondary && !isLocal && stream && annotationPeerId && annotationStreamId && annotations?.available && pointingEnabled);
  const canDraw = Boolean(!secondary && !isLocal && stream && annotationPeerId && annotationStreamId && annotations?.available && drawingEnabled);
  const effectiveTool: AnnotationTool =
    !controlsExpanded ? 'navigate' : isLocal
      ? canAnnotate && (tool === 'laser' || tool === 'draw')
        ? tool
        : 'navigate'
      : canDraw && tool === 'draw'
      ? 'draw'
      : canPoint && tool === 'point'
      ? 'point'
      : 'navigate';
  useEffect(() => { setTool('navigate'); }, [stream, annotationStreamId, annotations?.available, pointingEnabled, drawingEnabled, isLocal]);
  const zoom = useVideoZoom(videoRef, stream, effectiveTool !== 'navigate');
  const pip = usePictureInPicture(videoRef, secondary ? null : stream);
  const screenshot = useVideoScreenshot({
    videoRef,
    stream: secondary ? null : stream,
    streamId: isLocal ? 'local' : remotePeerId,
    isPaused: !stream,
    connectionState,
    isLocal,
  });
  const controlsRef = useRef<HTMLDivElement>(null);
  const audioMuteRef = useRef<HTMLButtonElement>(null);


  const statusText = connectionState === 'failed'
    ? 'Falha na conexão'
    : connectionState === 'disconnected'
    ? 'Reconectando'
    : playback !== 'Ao vivo'
    ? playback
    : null;

  return (
    <>
    <StageViewControls containerRef={controlsRef} expanded={controlsExpanded}
      onExpandedChange={value => { setTool('navigate'); onControlsExpandedChange(value); }}
      label="Visualização da transmissão">
      {!secondary && isLocal && annotations && annotationStreamId && <Box className="stage-tools-group" role="group" aria-label="Anotações temporárias" style={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
        {(['navigate', 'laser', 'draw'] as const).map((mode) => <Tooltip position="left" key={mode} label={mode === 'navigate' ? 'Navegar: zoom e arraste' : mode === 'laser' ? 'Ponteiro laser · desaparece ao parar' : `Desenhar · traços duram ${COLLABORATION_LIMITS.annotationTtlMs / 1000} segundos`} events={{ hover: true, focus: true, touch: false }} withArrow>
          <Button variant={effectiveTool === mode ? 'filled' : 'subtle'} color={effectiveTool === mode ? 'blue' : 'gray'}
            data-control-id={`tool-${mode}`}
            disabled={!canAnnotate} aria-pressed={effectiveTool === mode} onClick={() => setTool(effectiveTool === mode ? 'navigate' : mode)}
            aria-label={mode === 'navigate' ? 'Navegar' : mode === 'laser' ? 'Ponteiro laser' : 'Desenhar'}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {mode === 'navigate' ? <path d="m5 3 14 10-7 1-3 7z" /> : mode === 'laser' ? <><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3" /></> : <><path d="m4 16-1 5 5-1L20 8l-4-4zM14 6l4 4" /></>}
            </svg>
          </Button>
        </Tooltip>)}
        <Menu key={`${annotationPeerId}:${annotationStreamId}:${isFullscreen}`} position="left-start" offset={8}
          middlewares={{ flip: true, shift: { padding: 12, crossAxis: true } }}
          width={280} closeOnItemClick={false} returnFocus
          portalProps={{ target: isFullscreen ? controlsRef.current?.closest<HTMLElement>('.stage-main-container') ?? undefined : undefined }}>
          <Menu.Target>
            <Button variant="subtle" color="gray" aria-label="Anotações" title="Anotações" data-control-id="annotations-menu">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
              </svg>
            </Button>
          </Menu.Target>
          <Menu.Dropdown className="stage-annotations-menu">
            <Menu.Label>Permissões dos espectadores</Menu.Label>
            {onTogglePointingPermission && <Menu.CheckboxItem checked={pointingEnabled}
              disabled={!annotations.available} onChange={onTogglePointingPermission}
              rightSection={<span aria-hidden>{pointingEnabled ? 'Ativo' : 'Inativo'}</span>}>
              Permitir apontamentos
            </Menu.CheckboxItem>}
            {onToggleDrawingPermission && <Menu.CheckboxItem checked={Boolean(drawingEnabled)}
              disabled={!annotations.available} onChange={onToggleDrawingPermission}
              rightSection={<span aria-hidden>{drawingEnabled ? 'Ativo' : 'Inativo'}</span>}>
              Permitir desenhos
            </Menu.CheckboxItem>}
            <Menu.Divider />
            <Menu.Label>Limpeza</Menu.Label>
            <Menu.Item disabled={!annotations.available}
              onClick={() => annotations.send({ type: 'clear-annotations', streamId: annotationStreamId, eventId: crypto.randomUUID(), seq: 1 })}>
              Limpar minhas anotações
            </Menu.Item>
            {onClearCollaborativeDrawings && <Menu.Item disabled={!annotations.available} onClick={onClearCollaborativeDrawings}>
              Limpar desenhos dos espectadores
            </Menu.Item>}
          </Menu.Dropdown>
        </Menu>
      </Box>}
      {!secondary && !isLocal && annotations && annotationPeerId && annotationStreamId && (
        <Box className="stage-tools-group" role="group" aria-label="Ferramentas de colaboração" style={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
          <Tooltip position="left"
            label={
              !pointingEnabled
                ? 'Apontamentos desativados pelo apresentador'
                : effectiveTool === 'point'
                ? 'Cancelar apontamento (Esc)'
                : 'Apontar um ponto na transmissão'
            }
            events={{ hover: true, focus: true, touch: false }}
            withArrow
          >
            <span
              tabIndex={!canPoint ? 0 : undefined}
              aria-label={!pointingEnabled ? 'Apontamentos desativados pelo apresentador' : undefined}
              style={{ display: 'inline-flex' }}
            >
              <Button
                variant={effectiveTool === 'point' ? 'filled' : 'subtle'}
                color={effectiveTool === 'point' ? 'cyan' : 'gray'}
                data-control-id="tool-point"
                disabled={!canPoint}
                aria-pressed={effectiveTool === 'point'}
                aria-label="Apontar"
                onClick={() => {
                  const next = effectiveTool === 'point' ? 'navigate' : 'point';
                  setTool(next);
                  if (next === 'point') {
                    requestAnimationFrame(() => zoom.viewportRef.current?.focus({ preventScroll: true }));
                  }
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <circle cx="12" cy="12" r="7" />
                  <circle cx="12" cy="12" r="2.2" />
                </svg>
              </Button>
            </span>
          </Tooltip>
          <Tooltip position="left"
            label={
              !drawingEnabled
                ? 'Desenho colaborativo desativado pelo apresentador'
                : effectiveTool === 'draw'
                ? 'Cancelar desenho (Esc)'
                : `Desenhar · traços duram ${COLLABORATION_LIMITS.annotationTtlMs / 1000} segundos`
            }
            events={{ hover: true, focus: true, touch: false }}
            withArrow
          >
            <span
              tabIndex={!canDraw ? 0 : undefined}
              aria-label={!drawingEnabled ? 'Desenho colaborativo desativado pelo apresentador' : undefined}
              style={{ display: 'inline-flex' }}
            >
              <Button
                variant={effectiveTool === 'draw' ? 'filled' : 'subtle'}
                color={effectiveTool === 'draw' ? 'blue' : 'gray'}
                data-control-id="tool-draw"
                disabled={!canDraw}
                aria-pressed={effectiveTool === 'draw'}
                aria-label="Desenhar"
                onClick={() => {
                  const next = effectiveTool === 'draw' ? 'navigate' : 'draw';
                  setTool(next);
                  if (next === 'draw') {
                    requestAnimationFrame(() => zoom.viewportRef.current?.focus({ preventScroll: true }));
                  }
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="m4 16-1 5 5-1L20 8l-4-4zM14 6l4 4" />
                </svg>
              </Button>
            </span>
          </Tooltip>
        </Box>
      )}
      <Box className="stage-display-controls" role="group" aria-label="Controles de visualização">
      {!isLocal && <Popover position="left-start" width={240} trapFocus returnFocus portalProps={{ target: controlsRef.current?.closest<HTMLElement>('.stage-main-container') ?? undefined }}>
        <Popover.Target><Button variant={audio.selected ? 'filled' : 'subtle'} color={audio.selected ? 'blue' : 'gray'} data-control-id="audio-menu" aria-label="Áudio da transmissão" title="Áudio da transmissão">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" />{audio.preference.muted ? <path d="m16 9 6 6m0-6-6 6" /> : <path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />}</svg>
        </Button></Popover.Target>
        <Popover.Dropdown style={{ background: '#161b22', color: '#e6edf3', borderColor: '#484f58', maxWidth: 'calc(100vw - 24px)' }}>
          <Text size="sm" fw={600}>Áudio da transmissão</Text>
          <Text size="xs" role="status" my="xs">{audio.paused ? 'Transmissão pausada' : !(audio.hasAudio && hasAudioTrack) ? 'Sem faixa de áudio' : audio.preference.muted ? 'Mudo local' : videoRef.audioBlocked ? 'Reprodução bloqueada pelo navegador' : audio.selected ? 'Fonte de áudio selecionada' : 'Áudio disponível · fora da seleção'}</Text>
          {!/iPad|iPhone|iPod/.test(navigator.userAgent) && !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? <label style={{ display: 'block', fontSize: 12 }}>Volume · {Math.round(audio.preference.volume * 100)}%<input aria-label="Volume da transmissão" type="range" min="0" max="1" step="0.05" value={audio.preference.volume} onChange={event => audio.change({ volume: Number(event.target.value) })} style={{ width: '100%', minHeight: 44, accentColor: '#58a6ff' }} /></label> : <Text size="xs">Ajuste o volume pelos controles do dispositivo.</Text>}
          <Button ref={audioMuteRef} style={{ minHeight: 44 }} fullWidth variant="default" mt="xs" aria-pressed={audio.preference.muted} onClick={() => audio.change({ muted: !audio.preference.muted })}>{audio.preference.muted ? 'Desmutar transmissão' : 'Silenciar transmissão'}</Button>
          {!audio.selected && <Button style={{ minHeight: 44 }} fullWidth mt="xs" disabled={!audioAvailable} onClick={() => { audio.select(); audioMuteRef.current?.focus(); }}>{audio.comparing ? 'Ouvir esta transmissão' : 'Retomar áudio desta transmissão'}</Button>}
          {audioAvailable && audio.selected && !audio.preference.muted && videoRef.audioBlocked && <Button style={{ minHeight: 44 }} fullWidth mt="xs" onClick={() => { void videoRef.enableAudio(); audioMuteRef.current?.focus(); }}>Ativar áudio</Button>}
        </Popover.Dropdown>
      </Popover>}
      {cameraStream && <StageCameraControls view={cameraView} onChange={onCameraViewChange} target={controlsRef.current?.closest<HTMLElement>('.stage-main-container') ?? undefined} />}
      {comparisonControl}
      {!secondary && onToggleCinema && <CinemaControl active={isCinema} onClick={onToggleCinema} />}
      {isCinema && streamCount > 0 && (
        <Button aria-label="Alternar outras transmissões" title="Outras transmissões" data-control-id="cinema-streams" className="stage-streams-btn" variant="subtle" color="gray" aria-expanded={showStreams} onClick={onToggleStreams} style={{ fontSize: 12, padding: '0 8px' }}>
          <IconScreen size={15} aria-hidden />
        </Button>
      )}
      {!secondary && <>
      <Tooltip position="left" label={pip.available || pip.active ? 'Janela flutuante (PiP) · sem anotações' : 'Janela flutuante indisponível neste navegador ou vídeo'} events={{ hover: true, focus: true, touch: false }} withArrow>
        <span
          tabIndex={!pip.available && !pip.active ? 0 : undefined}
          aria-label={!pip.available && !pip.active ? 'Janela flutuante indisponível neste navegador ou vídeo' : undefined}
          style={{ display: 'inline-flex' }}
        >
          <Button
            variant={pip.active ? 'filled' : 'subtle'} color={pip.active ? 'blue' : 'gray'}
            data-control-id="pip-toggle"
            aria-pressed={pip.active} aria-label={pip.active ? 'Fechar janela flutuante' : 'Janela flutuante (PiP)'}
            disabled={pip.pending || (!pip.available && !pip.active)} aria-busy={pip.pending} loading={pip.pending}
            onClick={pip.toggle}
          ><IconPictureInPicture size={15} aria-hidden /></Button>
        </span>
      </Tooltip>
      <Tooltip position="left"
        label={
          screenshot.feedback === 'success'
            ? 'Download da imagem iniciado'
            : screenshot.feedback === 'error'
            ? 'Falha ao salvar imagem'
            : !screenshot.canCapture
            ? 'Captura indisponível no momento'
            : 'Salvar imagem'
        }
        events={{ hover: true, focus: true, touch: false }}
        withArrow
      >
        <span
          tabIndex={!screenshot.canCapture && screenshot.feedback !== 'success' ? 0 : undefined}
          aria-label={!screenshot.canCapture && screenshot.feedback !== 'success' ? 'Captura indisponível no momento' : undefined}
          style={{ display: 'inline-flex' }}
        >
          <Button
            variant={screenshot.feedback === 'success' ? 'filled' : 'subtle'}
            color={screenshot.feedback === 'success' ? 'teal' : 'gray'}
            data-control-id="screenshot-btn"
            aria-label="Salvar imagem"
            disabled={!screenshot.canCapture || screenshot.isCapturing}
            aria-busy={screenshot.isCapturing}
            loading={screenshot.isCapturing}
            onClick={screenshot.captureScreenshot}
          >
            {screenshot.feedback === 'success' ? (
              <IconCheck size={15} aria-hidden />
            ) : (
              <IconCamera size={15} aria-hidden />
            )}
          </Button>
        </span>
      </Tooltip>
      <Box
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
          border: 0,
        }}
      >
        {screenshot.feedbackMessage}
      </Box>
      </>}
      <Box
        className="zoom-controls"
        role="group"
        aria-label="Zoom da transmissão"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0,
          background: 'rgba(255, 255, 255, 0.04)',
          borderRadius: 999,
          border: '1px solid rgba(255, 255, 255, 0.07)',
        }}
      >
        <Button
          variant="subtle" color="gray" aria-label="Reduzir zoom"
          data-control-id="zoom-out"
          disabled={!stream || zoom.scale === 1} onClick={() => zoom.changeZoom(-0.25)}
          style={{ minWidth: 'var(--stage-control-size)', height: 'var(--stage-control-size)', padding: 0 }}
        ><IconMinus size={14} aria-hidden /></Button>
        <Tooltip position="left" label={zoom.scale !== 1 ? 'Restaurar enquadramento (100%)' : 'Enquadramento original'} events={{ hover: true, focus: true, touch: false }} withArrow>
          <Button
            className="zoom-reset-btn"
            data-control-id="zoom-reset"
            variant="subtle" color="gray"
            aria-label="Restaurar enquadramento"
            aria-live="polite"
            disabled={!stream || zoom.scale === 1}
            onClick={() => zoom.changeZoom()}
            style={{ height: 'var(--stage-control-size)' }}
          >
            {Math.round(zoom.scale * 100)}%
          </Button>
        </Tooltip>
        <Button
          variant="subtle" color="gray" aria-label="Ampliar zoom"
          data-control-id="zoom-in"
          disabled={!stream || zoom.scale === 3} onClick={() => zoom.changeZoom(0.25)}
          style={{ minWidth: 'var(--stage-control-size)', height: 'var(--stage-control-size)', padding: 0 }}
        ><IconPlus size={14} aria-hidden /></Button>
      </Box>
      {!secondary && <FullscreenControl active={isFullscreen} onClick={onToggleFullscreen} />}
      </Box>
    </StageViewControls>
    {pip.error && <Text role="alert" size="sm" style={{ position: 'absolute', top: overlayTop + 44, right: 12, left: 12, zIndex: 20, background: '#161b22', padding: 8, borderRadius: 8 }}>{pip.error}</Text>}
    {(statusText || connectionState === 'failed' || (audioAvailable && audio.selected && !audio.preference.muted && videoRef.audioBlocked) || playback === 'Falha na reprodução') && (
      <Box style={{ position: 'absolute', top: overlayTop, left: 14, zIndex: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
        {stream && statusText && (
          <Text size="xs" fw={500} style={{ background: 'rgba(13, 17, 23, 0.82)', padding: '3px 9px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.08)' }}>
            {statusText}
          </Text>
        )}
        {connectionState === 'failed' && <Button size="xs" data-control-id="retry-btn" onClick={onRetry}>Tentar novamente</Button>}
        {audioAvailable && audio.selected && !audio.preference.muted && videoRef.audioBlocked && <Button size="xs" data-control-id="enable-audio-btn" onClick={videoRef.enableAudio}>Ativar áudio</Button>}
        {playback === 'Falha na reprodução' && <Button size="xs" data-control-id="playback-retry-btn" onClick={() => videoRef.current?.play().catch(() => {})}>Tentar novamente</Button>}
      </Box>
    )}
    <div className="stage-camera-composition" data-camera-mode={cameraStream ? cameraView.mode : 'hidden'}>
    <Box
      className="stage-camera-screen"
      ref={zoom.viewportRef}
      tabIndex={effectiveTool !== 'navigate' ? 0 : undefined}
      aria-label={
        effectiveTool === 'draw'
          ? 'Área de desenho; Escape cancela o gesto'
          : effectiveTool === 'point'
          ? 'Área de apontamento; clique no vídeo, use as setas e Enter para enviar, ou Escape para cancelar'
          : undefined
      }
      onKeyDown={event => { if (event.key === 'Escape') setTool('navigate'); }}
      data-testid="zoom-viewport"
      data-control-id="zoom-viewport"
      style={{ position: 'absolute', overflow: 'hidden' }}
    >
    {!stream && <Box role="status" style={{ textAlign: 'center', padding: 24, position: 'absolute', inset: 0, display: 'grid', placeContent: 'center' }}>
      <Text c="white">Transmissão pausada</Text>
      {isLocal && <Text c="dimmed" size="sm">O navegador continua capturando. Retome ou pare pelo controle de compartilhamento.</Text>}
    </Box>}
    <div ref={zoom.contentRef} style={{ position: 'absolute', inset: 0 }}>
    {stream && <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      disablePictureInPicture={secondary}
      style={{
        width: '100%',
        height: '100%',
        maxHeight: '100%',
        maxWidth: '100%',
        objectFit: 'contain',
        display: 'block',
      }}
    />}
    {annotations && annotationPeerId && annotationStreamId && (
      <AnnotationOverlay
        channel={annotations}
        peerId={annotationPeerId}
        streamId={annotationStreamId}
        tool={effectiveTool}
        zoom={zoom}
        localPeerId={localPeerId}
        onToolComplete={() => setTool('navigate')}
      />
    )}
    </div>
    </Box>
    {cameraStream && cameraView.mode !== 'hidden' && <StageCamera stream={cameraStream} name={cameraName} position={cameraView.position} />}
    </div>
    </>
  );
}

// Secondary Stream Preview Card Component
function PreviewCard({
  streamItem,
  onClick,
}: {
  streamItem: StreamItem;
  onClick: () => void;
}) {
  // CRITICAL: Secondary preview thumbnails MUST ALWAYS BE MUTED to prevent duplicate/cacophony audio!
  const videoRef = useMediaStreamVideo(streamItem.paused ? null : streamItem.stream, true);

  return (
    <UnstyledButton
      onClick={onClick}
      data-preview-id={streamItem.id}
      className="secondary-preview-btn"
      aria-label={`Destacar transmissão de ${streamItem.displayName}`}
      style={{
        width: '100%',
        borderRadius: '8px',
        overflow: 'hidden',
        border: '1px solid rgba(255, 255, 255, 0.12)',
        backgroundColor: '#161b22',
        cursor: 'pointer',
        transition: 'transform 0.15s ease, border-color 0.15s ease',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Box
        className="secondary-preview-video-box"
        style={{
          width: '100%',
          height: '120px',
          backgroundColor: '#000',
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />

        {streamItem.paused && <Text pos="absolute" c="white" size="xs">Pausado</Text>}
        {/* Hover overlay hint */}
        <Box
          style={{
            position: 'absolute',
            bottom: 6,
            right: 6,
            padding: '2px 6px',
            borderRadius: 4,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            fontSize: '10px',
            color: '#fff',
            fontWeight: 600,
          }}
        >
          Destacar
        </Box>
      </Box>

      <Box
        style={{
          padding: '6px 10px',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          backgroundColor: '#161b22',
        }}
      >
        <Box
          style={{
            width: 18,
            height: 18,
            borderRadius: '50%',
            backgroundColor: getAvatarColor(streamItem.displayName).bg,
            color: getAvatarColor(streamItem.displayName).text,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '9px',
            fontWeight: 700,
          }}
        >
          {getInitials(streamItem.displayName)}
        </Box>
        <Text
          size="xs"
          fw={600}
          c="#fff"
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {streamItem.displayName}
        </Text>
      </Box>
    </UnstyledButton>
  );
}
