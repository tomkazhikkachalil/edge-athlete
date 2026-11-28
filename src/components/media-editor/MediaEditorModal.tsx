'use client';

/**
 * The shared pre-upload media editor. Full-screen dark shell, tool tabs,
 * filmstrip for multi-asset sessions, sequential export on Done.
 *
 * Contract: NEVER uploads. onDone hands back rendered blobs + recipes; the
 * surface keeps its own upload timing. See src/lib/media/types.ts.
 *
 * z-[65]: above CreatePostModal (z-50) and its z-[60] sub-modals
 * (TagPeopleModal etc.), below Toast (z-[70]).
 */

import { useEffect, useRef, useState, useMemo } from 'react';
import {
  X,
  Undo2,
  Redo2,
  Eye,
  History,
  Settings2,
  Crop,
  SlidersHorizontal,
  Sparkles,
  Type,
  Bandage,
  CircleDashed,
  Scissors,
  Image as ImageIcon,
  type LucideIcon,
} from 'lucide-react';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { useDirtyClose } from '@/hooks/useDirtyClose';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { isTypingTarget, matchesRedoShortcut, matchesUndoShortcut } from '@/lib/keyboard';
import ConfirmModal from '@/components/ConfirmModal';
import { COPY } from '@/lib/copy';
import { useToast } from '@/components/Toast';
import { cssFilterString, composeAdjustments } from '@/lib/media/filters';
import { exportAsset, passThrough } from '@/lib/media/export';
import { isNoopRecipe } from '@/lib/media/recipes';
import { isServerAllowedType } from '@/lib/media/validation';
import { isVideoEditingSupported } from '@/lib/media/video';
import { isEngineSupported } from '@/lib/media/engine/engine';
import { autoEnhance } from '@/lib/media/engine/auto-enhance';
import {
  captureFramedImage,
  sampleFileHistogram,
  sampleFrameRegion,
} from '@/lib/media/engine/sample';
import { neutralizeWhiteBalance } from '@/lib/media/engine/white-balance';
import { MAX_MASKS, NEUTRAL_MASK_ADJUST } from '@/lib/media/engine/mask-math';
import { isNeutralPerspective, NEUTRAL_PERSPECTIVE } from '@/lib/media/engine/perspective-math';
import { getAiRunner, isAiAvailable } from '@/lib/media/ai';
import { extractLook, isNeutralLook, lookToPatch, type Look } from '@/lib/media/look';
import type { UserPreset } from './FilterStrip';
import {
  deriveOutput,
  EXPORT_PREFS_KEY,
  parseExportPrefs,
  type ExportPrefs,
} from '@/lib/media/export-prefs';
import ExportSettingsSheet from './ExportSettingsSheet';
import type { ImageToolId, EditedMedia, EditorConfig, ImageRecipe, MediaAsset } from '@/lib/media/types';
import CropStage from './CropStage';
import FreeCropStage from './FreeCropStage';
import AdjustPanel from './AdjustPanel';
import EnginePreview from './EnginePreview';
import HistoryRail from './HistoryRail';
import GeometryRow, { type GeometryAxis } from './GeometryRow';
import MaskPanel, { DEFAULT_BRUSH_SETTINGS, type BrushSettings } from './MaskPanel';
import MaskOverlay from './MaskOverlay';
import RetouchPanel from './RetouchPanel';
import RetouchOverlay from './RetouchOverlay';
import TextPanel from './TextPanel';
import OverlayLayer from './OverlayLayer';
import FilterStrip from './FilterStrip';
import Filmstrip from './Filmstrip';
import VideoStage from './VideoStage';
import VideoCropStage from './VideoCropStage';
import { useEditorSession } from './useEditorSession';

type Tool = 'crop' | 'adjust' | 'filter' | 'masks' | 'retouch' | 'text' | 'clips' | 'poster';

// Six image tools, simple → advanced, every one on screen at 375 px (icon
// over a label, equal widths — the seven text pills used to scroll and hid
// the last tools). Perspective (Vertical / Horizontal) lives in Crop's
// geometry row since Nov 6 2026, the way iOS Photos keeps it.
const IMAGE_TOOLS: Array<{ id: Tool; label: string; icon: LucideIcon }> = [
  { id: 'crop', label: 'Crop', icon: Crop },
  { id: 'adjust', label: 'Adjust', icon: SlidersHorizontal },
  { id: 'filter', label: 'Filters', icon: Sparkles },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'retouch', label: 'Retouch', icon: Bandage },
  { id: 'masks', label: 'Masks', icon: CircleDashed },
];
const VIDEO_TOOLS: Array<{ id: Tool; label: string; icon: LucideIcon }> = [
  { id: 'clips', label: 'Clips', icon: Scissors },
  { id: 'crop', label: 'Crop', icon: Crop },
  { id: 'poster', label: 'Cover', icon: ImageIcon },
];

export interface MediaEditorModalProps {
  assets: MediaAsset[];
  config: EditorConfig;
  onDone: (results: EditedMedia[]) => void;
  onCancel: () => void;
  /** The tool the editor opens on (the composer's Crop / Adjust / Filter keys, Nov 26 2026). One the asset does not have falls back to its first. */
  initialTool?: 'crop' | 'adjust' | 'filter';
}

/** The house spinner on the black stage with one line under it (the
 *  dynamic-import shell in index.tsx draws the same for "Opening editor…"). */
function StageOpening({ label }: { label: string }) {
  return (
    <div aria-live="polite" className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 rounded-full border-2 border-white/30 border-t-white animate-spin" />
      <p className="text-label text-white/80">{label}</p>
    </div>
  );
}

export default function MediaEditorModal({ assets: initialAssets, config, onDone, onCancel, initialTool }: MediaEditorModalProps) {
  useBodyScrollLock(true);
  const { showError } = useToast();
  const defaultAspect = config.enforcedRatio ?? config.aspectRatios[0] ?? 'free';
  const {
    assets,
    preparing,
    recipes,
    patchRecipe,
    previewUrls,
    undoRecipe,
    redoRecipe,
    canUndo,
    canRedo,
    jumpToRecipe,
    historyFor,
    covers,
    setCover,
  } = useEditorSession(initialAssets, defaultAspect);
  const isDesktop = useIsDesktop();
  const [historySheetOpen, setHistorySheetOpen] = useState(false);
  const [activeId, setActiveId] = useState(initialAssets[0]?.id ?? '');
  // The asset whose stage has painted its first visible frame. Until the
  // active one has (a 12 MP photo decodes for ~0.6 s on a mid-range phone; a
  // HEIC converts first), the stage shows the spinner and "Opening photo…"
  // instead of black (Oct 22 2026, Tom: keep the full-resolution decode, show
  // that it is happening). Each stage reports through onReady.
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>(initialAssets[0]?.kind === 'video' ? (initialTool === 'crop' ? 'crop' : 'clips') : initialTool ?? 'crop');
  // Crop's geometry row: Straighten shows the crop stage; Vertical /
  // Horizontal (the keystone warp, applied to the FRAMED picture) show the
  // engine preview. Back to Straighten whenever the tool or the photo changes.
  const [geometryAxis, setGeometryAxis] = useState<GeometryAxis>('straighten');
  const selectTool = (next: Tool) => {
    setTool(next);
    setGeometryAxis('straighten');
  };
  const [exporting, setExporting] = useState<{ done: number; total: number } | null>(null);
  // Hold-to-compare: while pressed, the stage renders the untouched source.
  const [comparing, setComparing] = useState(false);
  // Masks tool: which mask the overlay/panel are editing, plus the brush
  // settings the NEXT painted stroke will carry.
  const [selectedMaskIndex, setSelectedMaskIndex] = useState(0);
  const [brushSettings, setBrushSettings] = useState<BrushSettings>(DEFAULT_BRUSH_SETTINGS);
  // Retouch tool: which clone stamp is selected.
  const [selectedCloneIndex, setSelectedCloneIndex] = useState(0);
  // Text tool: which overlay is selected.
  const [selectedOverlayIndex, setSelectedOverlayIndex] = useState(0);
  // White-balance eyedropper: stage waits for one neutral-gray tap.
  const [wbPicking, setWbPicking] = useState(false);
  // Phase 3: AI subject selection in flight (runner is cost-gated).
  const [aiBusy, setAiBusy] = useState(false);
  // Phase 4 (E-W1): the session's copied look (color/texture only — never
  // geometry, masks, retouch, or text).
  const [copiedLook, setCopiedLook] = useState<Look | null>(null);
  // `config.tools` limits the image tools (none do today — profile photos
  // were crop-only until Oct 15 2026): the tab row, the keyboard cycle and
  // the active tool all read this list.
  const imageTools = useMemo(() => (config.tools ? IMAGE_TOOLS.filter(t => config.tools!.includes(t.id as ImageToolId)) : IMAGE_TOOLS), [config.tools]);
  // 'perspective' in `tools` means Crop's row offers Vertical / Horizontal.
  const offersPerspective = !config.tools || config.tools.includes('perspective');
  // Phase 4 (E-W2): export preferences. Lazy-init from localStorage is
  // safe HERE (unlike the RegistrationSteps hydration trap): the editor
  // mounts only after user interaction, never in server-rendered HTML.
  const [exportPrefs, setExportPrefs] = useState<ExportPrefs>(() => {
    try {
      return parseExportPrefs(localStorage.getItem(EXPORT_PREFS_KEY));
    } catch {
      return parseExportPrefs(null);
    }
  });
  const [exportSheetOpen, setExportSheetOpen] = useState(false);

  // Phase 4 (E-W3): the user's saved looks. Loaded once per editor mount;
  // an unavailable backend (pre-migration, offline) is just an empty shelf.
  const [userPresets, setUserPresets] = useState<UserPreset[]>([]);
  const [savingPreset, setSavingPreset] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/media/presets')
      .then(response => (response.ok ? response.json() : { presets: [] }))
      .then(data => {
        if (!cancelled) setUserPresets(data.presets ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSavePreset = async (name: string, recipe: ImageRecipe) => {
    const look = extractLook(recipe);
    if (isNeutralLook(look)) {
      showError('Nothing to save', 'Make some adjustments first');
      return;
    }
    setSavingPreset(true);
    try {
      const response = await fetch('/api/media/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, look }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.preset) {
        setUserPresets(prev => [data.preset, ...prev]);
      } else {
        showError('Couldn’t save preset', data.error ?? 'Try again later');
      }
    } catch {
      showError('Couldn’t save preset', 'Check your connection');
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeletePreset = async (preset: UserPreset) => {
    // Optimistic — a failed delete just reappears on next editor open.
    setUserPresets(prev => prev.filter(p => p.id !== preset.id));
    try {
      await fetch(`/api/media/presets?id=${encodeURIComponent(preset.id)}`, { method: 'DELETE' });
    } catch {
      // Silent: the shelf refetches next session.
    }
  };

  const updateExportPrefs = (prefs: ExportPrefs) => {
    setExportPrefs(prefs);
    try {
      localStorage.setItem(EXPORT_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Storage unavailable — session-only preference is fine.
    }
  };

  // Crop/filter/trim recipes are deliberately non-persistable, so a confirm
  // on cancel is the only protection against losing the edits.
  const initialRecipesRef = useRef(JSON.stringify(recipes));
  const isDirty = () =>
    assets.length !== initialAssets.length || JSON.stringify(recipes) !== initialRecipesRef.current;

  const { requestClose, confirmOpen, confirmDiscard, cancelDiscard } = useDirtyClose(isDirty, onCancel);

  // Editor keyboard map (desktop round): ⌘Z/⌘⇧Z undo/redo, Escape backs out
  // one layer (confirm → sheet → editor), \ held = before/after, [ ] cycle
  // tools. Registered on window for the modal's lifetime only; re-bound per
  // render so closures are always current. Declared BEFORE the early return
  // (rules of hooks), so everything derived is recomputed inside handlers.
  useEffect(() => {
    const activeAsset = assets.find(a => a.id === activeId) ?? assets[0];
    const onKeyDown = (e: KeyboardEvent) => {
      if (exporting) return;
      if (e.key === 'Escape') {
        if (confirmOpen) cancelDiscard();
        else if (wbPicking) setWbPicking(false);
        else if (exportSheetOpen) setExportSheetOpen(false);
        else if (historySheetOpen) setHistorySheetOpen(false);
        else requestClose();
        return;
      }
      // Range sliders are inputs but not text entry — undo/redo must keep
      // working with a slider focused (the most common post-drag state).
      const targetEl = e.target as HTMLInputElement | null;
      const isRange = targetEl?.tagName === 'INPUT' && targetEl.type === 'range';
      if (isTypingTarget(e.target) && !isRange) return;
      if (!activeAsset) return;
      if (matchesUndoShortcut(e)) {
        e.preventDefault();
        undoRecipe(activeAsset.id);
        return;
      }
      if (matchesRedoShortcut(e)) {
        e.preventDefault();
        redoRecipe(activeAsset.id);
        return;
      }
      const editable = activeAsset.file.type !== 'image/gif';
      if (e.key === '\\' && editable) {
        setComparing(true);
        return;
      }
      if ((e.key === '[' || e.key === ']') && editable && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const toolList = activeAsset.kind === 'video' ? VIDEO_TOOLS : imageTools;
        const currentTool = toolList.some(t => t.id === tool) ? tool : toolList[0].id;
        const index = toolList.findIndex(t => t.id === currentTool);
        const step = e.key === ']' ? 1 : -1;
        selectTool(toolList[(index + step + toolList.length) % toolList.length].id);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '\\') setComparing(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  });

  const active = assets.find(a => a.id === activeId) ?? assets[0];
  if (!active) return null;
  const activeRecipe = recipes[active.id];
  const activeUrl = previewUrls.get(active.id) ?? '';
  const isGif = active.file.type === 'image/gif';
  const isVideo = active.kind === 'video';
  const imageRecipe = activeRecipe?.kind === 'image' ? activeRecipe : null;
  const videoRecipe = activeRecipe?.kind === 'video' ? activeRecipe : null;
  const canTrim = isVideoEditingSupported();
  const liveFilter = imageRecipe
    ? cssFilterString(composeAdjustments(imageRecipe.adjustments, imageRecipe.filterId))
    : '';
  const tools = isVideo ? VIDEO_TOOLS : imageTools;
  const activeTool: Tool = tools.some(t => t.id === tool) ? tool : tools[0].id;

  // Histogram-targeted auto: exposure/whites/blacks + mild contrast, applied
  // as ONE undo step ('auto' coalescing key). Sampled from the SOURCE file —
  // the same pixels the engine transforms.
  const handleAutoEnhance = async (id: string, file: File, recipe: ImageRecipe) => {
    const histogram = await sampleFileHistogram(file);
    if (!histogram) return;
    const auto = autoEnhance(histogram);
    patchRecipe(
      id,
      {
        light: { ...recipe.light, ...auto.light },
        adjustments: { ...recipe.adjustments, contrast: auto.contrast },
      },
      'auto'
    );
  };

  // Eyedropper resolution: sample the framed image (pre-color) where the
  // user tapped, invert the WB stage, land as ONE undo step.
  const handleWbPick = async (id: string, file: File, recipe: ImageRecipe, u: number, v: number) => {
    setWbPicking(false);
    const sample = await sampleFrameRegion(file, recipe, u, v);
    if (!sample) return;
    const wb = neutralizeWhiteBalance(sample[0], sample[1], sample[2]);
    patchRecipe(id, { color: { ...recipe.color, ...wb } }, 'wb.eyedropper');
  };

  // Phase 3: AI subject → a 'data' mask (RLE raster) with a soft edge.
  // Only reachable when a runner is configured; every failure degrades to
  // a toast, never an error state.
  const handleSelectSubject = async (id: string, file: File, recipe: ImageRecipe) => {
    const runner = getAiRunner();
    if (!runner || aiBusy) return;
    const masks = recipe.masks ?? [];
    if (masks.length >= MAX_MASKS) return;
    setAiBusy(true);
    try {
      const framed = await captureFramedImage(file, recipe, 512);
      const result = framed ? await runner.segmentSubject(framed) : null;
      if (!result) {
        showError('Couldn’t find a subject', 'Try a brush mask instead');
        return;
      }
      const next = [
        ...masks,
        {
          kind: 'data' as const,
          ...result,
          feather: 0.3,
          invert: false,
          adjust: { ...NEUTRAL_MASK_ADJUST },
        },
      ];
      patchRecipe(id, { masks: next }, 'mask.add');
      setSelectedMaskIndex(next.length - 1);
    } finally {
      setAiBusy(false);
    }
  };

  const handleDone = async () => {
    if (exporting) return;
    setExporting({ done: 0, total: assets.length });
    const results: EditedMedia[] = [];
    // E-W2: the user's export preferences over the surface's config —
    // size only clamps below the surface cap; photos only.
    const photoOutput = deriveOutput(config.output, exportPrefs);
    // Sequential on purpose — parallel decodes/encodes kill mobile tabs
    for (let i = 0; i < assets.length; i++) {
      const asset = assets[i];
      setExporting({ done: i, total: assets.length });
      try {
        results.push(
          await exportAsset(
            asset,
            recipes[asset.id],
            asset.kind === 'image' ? photoOutput : config.output,
            { cover: covers[asset.id] ?? null }
          )
        );
      } catch (err) {
        console.error('Media export failed:', asset.file.name, err);
        if (isServerAllowedType(asset.file.type)) {
          results.push(passThrough(asset, recipes[asset.id]));
        } else {
          showError('Could not process file', `${asset.file.name} was skipped`);
        }
      }
    }
    // A video whose edit could not be rendered goes on as the original. Say
    // so (Nov 28 2026): until now the trim was dropped without a word.
    if (results.some(r => r.kind === 'video' && !r.edited && !isNoopRecipe(r.recipe))) {
      showError('Edit not applied', 'This device could not render the video edit, so the original video was added.');
    }
    onDone(results);
  };

  // Panels + tool tabs render ONCE and move between layouts via the JS
  // gate (chat-dock precedent) — CSS-gated duplicates would double slider
  // DOM and double-fire focus.
  const panels =
    activeUrl && !isGif && imageRecipe ? (
      <>
        {activeTool === 'adjust' && (
          <AdjustPanel
            recipe={imageRecipe}
            onPatch={(patch, keys) => patchRecipe(active.id, patch, keys)}
            onAutoEnhance={() => handleAutoEnhance(active.id, active.file, imageRecipe)}
            onWhiteBalancePick={() => setWbPicking(current => !current)}
            whiteBalancePicking={wbPicking}
            engineAvailable={isEngineSupported()}
          />
        )}
        {activeTool === 'text' && (
          <TextPanel
            recipe={imageRecipe}
            selectedIndex={selectedOverlayIndex}
            onSelectIndex={setSelectedOverlayIndex}
            onPatch={(patch, keys) => patchRecipe(active.id, patch, keys)}
          />
        )}
        {activeTool === 'retouch' && (
          <RetouchPanel
            recipe={imageRecipe}
            selectedIndex={selectedCloneIndex}
            onSelectIndex={setSelectedCloneIndex}
            onPatch={(patch, keys) => patchRecipe(active.id, patch, keys)}
            engineAvailable={isEngineSupported()}
          />
        )}
        {activeTool === 'masks' && (
          <MaskPanel
            recipe={imageRecipe}
            selectedIndex={selectedMaskIndex}
            onSelectIndex={setSelectedMaskIndex}
            onPatch={(patch, keys) => patchRecipe(active.id, patch, keys)}
            brushSettings={brushSettings}
            onBrushSettingsChange={setBrushSettings}
            engineAvailable={isEngineSupported()}
            aiAvailable={isAiAvailable()}
            aiBusy={aiBusy}
            onSelectSubject={() => handleSelectSubject(active.id, active.file, imageRecipe)}
          />
        )}
        {activeTool === 'filter' && (
          <FilterStrip
            imageUrl={activeUrl}
            activeFilterId={imageRecipe.filterId}
            filterStrength={imageRecipe.filterStrength}
            onSelect={filterId =>
              // Selecting a preset always starts at full intensity —
              // predictable, and the slider appears right below to tune.
              patchRecipe(active.id, { filterId, filterStrength: 1 } as Partial<ImageRecipe>, 'filterId')
            }
            onStrengthChange={strength =>
              patchRecipe(active.id, { filterStrength: strength } as Partial<ImageRecipe>, 'filterStrength')
            }
            userPresets={userPresets}
            onApplyPreset={preset =>
              patchRecipe(active.id, lookToPatch(preset.look), 'preset.apply')
            }
            onSavePreset={name => handleSavePreset(name, imageRecipe)}
            onDeletePreset={handleDeletePreset}
            savingPreset={savingPreset}
          />
        )}
      </>
    ) : null;

  // Tool tabs (GIFs have no tools): equal-width icon-over-label buttons,
  // nothing scrolls. One tool (a crop-only surface): no tab row — the stage
  // IS the editor.
  const toolTabs =
    activeUrl && !isGif && tools.length > 1 ? (
      <div className="flex gap-1 px-3 py-1.5 flex-shrink-0">
        {tools.map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTool(t.id)}
              aria-pressed={activeTool === t.id}
              className={`flex-1 min-w-0 min-h-[56px] flex flex-col items-center justify-center gap-1 rounded-lg transition-colors ${
                activeTool === t.id ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span className={`text-chip whitespace-nowrap ${activeTool === t.id ? 'font-semibold' : ''}`}>
                {t.label}
              </span>
            </button>
          );
        })}
      </div>
    ) : null;

  const historyRail = (
    <HistoryRail history={historyFor(active.id)} onJump={index => jumpToRecipe(active.id, index)} />
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit media"
      className="fixed inset-0 z-[65] bg-black flex flex-col safe-top safe-bottom"
    >
      <ConfirmModal
        isOpen={confirmOpen}
        title={COPY.FORMS.DISCARD_TITLE}
        message={COPY.FORMS.DISCARD_CONFIRM}
        confirmText={COPY.FORMS.DISCARD_ACTION}
        cancelText={COPY.FORMS.KEEP_EDITING}
        overlayZClass="z-[75]"
        onConfirm={confirmDiscard}
        onCancel={cancelDiscard}
      />
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 flex-shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={requestClose}
            aria-label="Cancel editing"
            className="w-11 h-11 flex items-center justify-center rounded-full text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
          {/* Undo/redo appear once the active asset has history — recipe
              snapshots only, one step per control drag (see lib/media/history). */}
          {(canUndo(active.id) || canRedo(active.id)) && (
            <>
              <button
                type="button"
                onClick={() => undoRecipe(active.id)}
                disabled={!canUndo(active.id)}
                aria-label="Undo"
                className="w-11 h-11 flex items-center justify-center rounded-full text-white hover:bg-white/10 disabled:opacity-40"
              >
                <Undo2 className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => redoRecipe(active.id)}
                disabled={!canRedo(active.id)}
                aria-label="Redo"
                className="w-11 h-11 flex items-center justify-center rounded-full text-white hover:bg-white/10 disabled:opacity-40"
              >
                <Redo2 className="w-5 h-5" />
              </button>
              {/* Mobile: history lives in a bottom sheet; desktop shows the
                  rail in the right column instead. */}
              {!isDesktop && (
                <button
                  type="button"
                  onClick={() => setHistorySheetOpen(true)}
                  aria-label="Edit history"
                  className="w-11 h-11 flex items-center justify-center rounded-full text-white hover:bg-white/10"
                >
                  <History className="w-5 h-5" />
                </button>
              )}
            </>
          )}
        </div>
        {/* Phone: once Undo / Redo / History appear the row is full, and the
            title used to wrap onto two lines — there it stays for screen
            readers only. */}
        <h2
          className={`text-label font-semibold text-white whitespace-nowrap ${
            canUndo(active.id) || canRedo(active.id) ? 'sr-only sm:not-sr-only' : ''
          }`}
        >
          Edit media
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setExportSheetOpen(true)}
            aria-label="Export settings"
            className="w-11 h-11 flex items-center justify-center rounded-full text-white hover:bg-white/10"
          >
            <Settings2 className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={handleDone}
            disabled={!!exporting}
            className="px-4 min-h-[44px] rounded-full bg-brand text-white text-label font-semibold hover:bg-brand-hover disabled:opacity-50"
          >
            Done
          </button>
        </div>
      </div>

      {exportSheetOpen && (
        <ExportSettingsSheet
          prefs={exportPrefs}
          surfaceMax={config.output.maxDimension}
          onChange={updateExportPrefs}
          onClose={() => setExportSheetOpen(false)}
        />
      )}

      {/* Stage + tools, split at lg: stage column left, panel/history column
          right (one engine, two layouts). activeUrl is '' for one render
          while the effect mints object URLs (StrictMode-safe lifecycle) —
          mounting react-easy-crop with an empty image makes its position
          math NaN and loops componentDidUpdate into "Maximum update depth
          exceeded". Never render media elements until the URL exists. */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div className="relative flex-1 min-h-0 flex flex-col">
      {/* Over the stage (never the header or the tools) until the active
          picture's first visible frame: the image is mounted at opacity 0
          until its load, the canvas invisible until its first draw. */}
      {activeUrl && !isVideo && !isGif && !preparing.has(active.id) && readyFor !== active.id && (
        <div className="absolute inset-0 z-10 bg-black flex items-center justify-center" data-editor-opening="">
          <StageOpening label="Opening photo…" />
        </div>
      )}
      {!activeUrl || preparing.has(active.id) ? (
        // Also while a HEIC the browser cannot paint is converted for the
        // stage (useEditorSession) — said, so the stage is not just black.
        <div className="flex-1 min-h-0 flex items-center justify-center" data-editor-preparing={preparing.has(active.id) || undefined} data-editor-opening="">
          <StageOpening label={preparing.has(active.id) ? 'Preparing photo…' : 'Opening photo…'} />
        </div>
      ) : isVideo && videoRecipe ? (
        activeTool === 'crop' ? (
          <VideoCropStage
            key={`${active.id}-crop`}
            videoUrl={activeUrl}
            recipe={videoRecipe}
            config={config}
            onPatch={(patch, keys) => patchRecipe(active.id, patch, keys)}
          />
        ) : (
          <VideoStage
            key={active.id}
            videoUrl={activeUrl}
            file={active.file}
            recipe={videoRecipe}
            tool={activeTool === 'poster' ? 'poster' : 'clips'}
            canEdit={canTrim}
            onPatch={patch => patchRecipe(active.id, patch)}
            cover={covers[active.id] ?? null}
            onCover={file => setCover(active.id, file)}
          />
        )
      ) : !isGif && imageRecipe ? (
        <>
          {activeTool === 'crop' && geometryAxis === 'straighten' ? (
            // A surface that ENFORCES a ratio (avatar, cover, logo) keeps the
            // fixed frame the picture moves under; everywhere else the person
            // shapes the crop box by hand.
            config.enforcedRatio ? (
              <CropStage
                key={active.id}
                imageUrl={activeUrl}
                recipe={imageRecipe}
                config={config}
                cssFilter={liveFilter}
                onPatch={patch => patchRecipe(active.id, patch)}
                onReady={() => setReadyFor(active.id)}
                onAxisChange={setGeometryAxis}
                offersPerspective={offersPerspective}
              />
            ) : (
              <FreeCropStage
                key={active.id}
                imageUrl={activeUrl}
                recipe={imageRecipe}
                config={config}
                cssFilter={liveFilter}
                onPatch={(patch, keys) => patchRecipe(active.id, patch, keys)}
                onReady={() => setReadyFor(active.id)}
                onAxisChange={setGeometryAxis}
                offersPerspective={offersPerspective}
              />
            )
          ) : (
            <>
            <div className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden">
              {/* WebGL preview of the FULL recipe (geometry + engine color);
                  falls back internally to <img> + CSS trio on no-WebGL.
                  The wrapper shrink-wraps the preview so the mask overlay's
                  normalized coordinates map onto the image box exactly. */}
              <div className="relative flex max-w-full max-h-full">
                <EnginePreview
                  file={active.file}
                  recipe={imageRecipe}
                  fallbackUrl={activeUrl}
                  showOriginal={comparing}
                  onReady={() => setReadyFor(active.id)}
                />
                {/* The round frame on every tab, not only Crop: a profile
                    picture is shown as a circle, so text or a mask near a
                    corner must look clipped while it is being placed. Above
                    the preview, below every interactive layer (pointer-events
                    none), dimming what the circle will cut. */}
                {config.circularPreview && (
                  <div
                    aria-hidden="true"
                    data-circular-preview
                    className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]"
                  />
                )}
                {activeTool === 'masks' && (
                  <MaskOverlay
                    masks={imageRecipe.masks ?? []}
                    selectedIndex={selectedMaskIndex}
                    onSelect={setSelectedMaskIndex}
                    onChange={(masks, keys) => patchRecipe(active.id, { masks }, keys)}
                    brushSettings={brushSettings}
                  />
                )}
                {(imageRecipe.overlays?.length ?? 0) > 0 || activeTool === 'text' ? (
                  <OverlayLayer
                    overlays={imageRecipe.overlays ?? []}
                    selectedIndex={selectedOverlayIndex}
                    interactive={activeTool === 'text'}
                    hidden={comparing}
                    onSelect={setSelectedOverlayIndex}
                    onChange={(overlays, keys) =>
                      patchRecipe(
                        active.id,
                        { overlays: overlays.length > 0 ? overlays : undefined },
                        keys
                      )
                    }
                  />
                ) : null}
                {activeTool === 'retouch' && (
                  <RetouchOverlay
                    clones={imageRecipe.clones ?? []}
                    selectedIndex={selectedCloneIndex}
                    onSelect={setSelectedCloneIndex}
                    onChange={(clones, keys) =>
                      patchRecipe(active.id, { clones: clones.length > 0 ? clones : undefined }, keys)
                    }
                  />
                )}
                {wbPicking && (
                  <button
                    type="button"
                    aria-label="Sample white balance from the photo"
                    className="absolute inset-0 w-full h-full cursor-crosshair"
                    onPointerDown={e => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      handleWbPick(
                        active.id,
                        active.file,
                        imageRecipe,
                        (e.clientX - rect.left) / rect.width,
                        (e.clientY - rect.top) / rect.height
                      );
                    }}
                  />
                )}
              </div>
              {/* Press-and-hold before/after — released anywhere restores
                  the edit (pointer capture keeps Up firing off-button). */}
              <button
                type="button"
                aria-label="Hold to compare with original"
                title="Hold to compare with original"
                onPointerDown={e => {
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Synthetic/untrusted events have no capturable pointer.
                  }
                  setComparing(true);
                }}
                onPointerUp={() => setComparing(false)}
                onPointerCancel={() => setComparing(false)}
                onContextMenu={e => e.preventDefault()}
                className={`absolute bottom-3 right-3 w-11 h-11 flex items-center justify-center rounded-full ${
                  comparing ? 'bg-white/30 text-white' : 'bg-black/40 text-white/80 hover:text-white'
                }`}
              >
                <Eye className="w-5 h-5" />
              </button>
            </div>
            {/* Crop's Vertical / Horizontal: the keystone warp over the
                engine preview (it applies to the FRAMED picture — exposed
                edges render black, honestly; crop afterwards). */}
            {activeTool === 'crop' && (
              <div className="flex-shrink-0">
                <GeometryRow
                  axis={geometryAxis}
                  onAxisChange={setGeometryAxis}
                  offersPerspective={offersPerspective}
                  value={(imageRecipe.perspective ?? NEUTRAL_PERSPECTIVE)[geometryAxis === 'vertical' ? 'vertical' : 'horizontal']}
                  onValueChange={value => {
                    const current = imageRecipe.perspective ?? NEUTRAL_PERSPECTIVE;
                    const axis = geometryAxis === 'vertical' ? 'vertical' : 'horizontal';
                    patchRecipe(active.id, { perspective: { ...current, [axis]: value } }, `perspective.${axis}`);
                  }}
                />
                <div className="flex items-center gap-3 px-4 pb-3 w-full max-w-xl mx-auto">
                  <p className="text-chip text-white/40 flex-1">
                    Straightens leaning lines. Exposed edges turn black — crop afterwards to taste.
                  </p>
                  {!isNeutralPerspective(imageRecipe.perspective) && (
                    <button
                      type="button"
                      onClick={() => patchRecipe(active.id, { perspective: undefined }, 'reset.perspective')}
                      className="px-3 min-h-[36px] rounded-full text-chip text-white/70 bg-white/10 hover:bg-white/20 hover:text-white shrink-0"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}
            </>
          )}
        </>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 px-6">
          {/* Raw <img>: both reasons apply — a blob: object URL the optimizer
              cannot fetch, holding an animated GIF it would not shrink. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={activeUrl} alt="Preview" className="max-w-full max-h-[60vh] object-contain rounded-lg" />
          <p className="text-label text-white/70 text-center">
            GIFs upload as-is so the animation is preserved.
          </p>
        </div>
      )}

          {/* Mobile flow: panel + tabs stack under the stage. */}
          {!isDesktop && panels}
          {!isDesktop && toolTabs}
        </div>

        {/* Desktop right column: tools, active panel, always-visible
            history rail. Precise sliders, large stage, no thumb-reach
            constraints — the second of the mandate's two layouts. */}
        {isDesktop && activeUrl && !isGif && (
          <div className="w-80 flex-shrink-0 border-l border-white/10 flex flex-col min-h-0">
            {toolTabs}
            <div className="flex-shrink-0 overflow-y-auto max-h-[55%]">{panels}</div>
            <div className="flex-1 min-h-0 border-t border-white/10 flex flex-col">
              <p className="px-4 pt-3 pb-1 text-chip font-semibold uppercase tracking-wide text-white/50">
                History
              </p>
              <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">{historyRail}</div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile history bottom sheet. */}
      {!isDesktop && historySheetOpen && (
        <div className="fixed inset-0 z-[68]" onClick={() => setHistorySheetOpen(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <div
            role="dialog"
            aria-label="Edit history"
            className="absolute bottom-0 inset-x-0 max-h-[60vh] overflow-y-auto rounded-t-2xl bg-neutral-900 p-3 safe-bottom"
            onClick={e => e.stopPropagation()}
          >
            <p className="px-3 pb-2 text-label font-semibold text-white">History</p>
            {historyRail}
          </div>
        </div>
      )}

      {/* Look tools (E-W1): move the color/texture look between photos in
          a multi-asset session. Geometry/masks/retouch/text stay per-photo
          by design. */}
      {imageRecipe && assets.filter(a => a.kind === 'image').length > 1 && (
        <div className="flex items-center gap-2 px-4 py-1.5 flex-shrink-0 overflow-x-auto scrollbar-hide">
          <button
            type="button"
            onClick={() => setCopiedLook(extractLook(imageRecipe))}
            className="px-3 min-h-[36px] rounded-full text-chip whitespace-nowrap shrink-0 bg-white/10 text-white/70 hover:bg-white/20 hover:text-white"
          >
            Copy look
          </button>
          <button
            type="button"
            disabled={!copiedLook}
            onClick={() => {
              if (copiedLook) patchRecipe(active.id, lookToPatch(copiedLook), 'look.paste');
            }}
            className="px-3 min-h-[36px] rounded-full text-chip whitespace-nowrap shrink-0 bg-white/10 text-white/70 hover:bg-white/20 hover:text-white disabled:opacity-40"
          >
            Paste look
          </button>
          <button
            type="button"
            disabled={!copiedLook}
            onClick={() => {
              if (!copiedLook) return;
              // One history step per photo — each stays individually undoable.
              for (const asset of assets) {
                if (asset.kind !== 'image' || asset.file.type === 'image/gif') continue;
                patchRecipe(asset.id, lookToPatch(copiedLook), 'look.paste');
              }
            }}
            className="px-3 min-h-[36px] rounded-full text-chip whitespace-nowrap shrink-0 bg-white/10 text-white/70 hover:bg-white/20 hover:text-white disabled:opacity-40"
          >
            Apply to all
          </button>
        </div>
      )}

      {/* Filmstrip */}
      {config.maxAssets > 1 && assets.length > 1 && (
        <Filmstrip
          assets={assets}
          previewUrls={previewUrls}
          recipes={recipes}
          activeId={active.id}
          onSelect={id => {
            setActiveId(id);
            const next = assets.find(a => a.id === id);
            selectTool(next?.kind === 'video' ? 'clips' : 'crop');
          }}
        />
      )}

      {/* Export overlay */}
      {exporting && (
        <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-3">
          <div className="w-48 h-1.5 bg-white/20 rounded-full overflow-hidden">
            <div
              className="h-full bg-brand rounded-full transition-all"
              style={{ width: `${(exporting.done / Math.max(1, exporting.total)) * 100}%` }}
            />
          </div>
          <p className="text-label text-white/80">
            Saving {Math.min(exporting.done + 1, exporting.total)} of {exporting.total}…
          </p>
        </div>
      )}
    </div>
  );
}
