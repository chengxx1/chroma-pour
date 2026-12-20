import './style.css';

import { AlchemyAudioEngine } from './audio/synth';
import { ChromaPourEngine, type GameDebugState, type GameHudSnapshot } from './game/engine';
import { parseSavePayload, ytSdk, type SavePayload } from './sdk/ytgame';

declare global {
  interface Window {
    __gameDebug?: () => GameDebugState;
  }
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

async function bootstrap(): Promise<void> {
  const appEl = getEl<HTMLDivElement>('app');
  const canvasEl = getEl<HTMLCanvasElement>('game-canvas');
  const hudTopEl = getEl<HTMLElement>('hud-top');
  const hudBottomEl = getEl<HTMLElement>('hud-bottom');
  const hudBannerEl = getEl<HTMLDivElement>('hud-banner');

  const hudLevelEl = getEl<HTMLElement>('hud-level');
  const hudScoreEl = getEl<HTMLElement>('hud-score');
  const hudBestEl = getEl<HTMLElement>('hud-best');
  const hudMovesEl = getEl<HTMLElement>('hud-moves');
  const audioStatusEl = getEl<HTMLElement>('hud-audio-status');
  const bgmBtnEl = getEl<HTMLButtonElement>('btn-bgm');
  const pauseBtnEl = getEl<HTMLButtonElement>('btn-pause');

  const undoBtnEl = getEl<HTMLButtonElement>('btn-undo');
  const addTubeBtnEl = getEl<HTMLButtonElement>('btn-add-tube');
  const restartBtnEl = getEl<HTMLButtonElement>('btn-restart');
  const chargeUndoEl = getEl<HTMLElement>('charge-undo');
  const chargeAddTubeEl = getEl<HTMLElement>('charge-add-tube');
  const chargeRestartEl = getEl<HTMLElement>('charge-restart');

  const titleOverlayEl = getEl<HTMLElement>('overlay-title');
  const titleBestValueEl = getEl<HTMLElement>('title-best-value');
  const playBtnEl = getEl<HTMLButtonElement>('btn-play');

  const pauseOverlayEl = getEl<HTMLElement>('overlay-pause');
  const pauseKickerEl = getEl<HTMLElement>('pause-kicker');
  const pauseTitleEl = getEl<HTMLElement>('pause-title');
  const pauseSubtextEl = getEl<HTMLElement>('pause-subtext');
  const resumeBtnEl = getEl<HTMLButtonElement>('btn-resume');
  const replayBtnEl = getEl<HTMLButtonElement>('btn-replay');

  // 1. Strict YT Playables startup step 1: read initial audio state BEFORE creating audio
  const initialAudioEnabled = ytSdk.isAudioEnabled();
  const audio = new AlchemyAudioEngine(initialAudioEnabled);

  let dataLoaded = false;
  let gamesPlayed = 0;
  let lastSavedPayload = '';
  let lastSentScore = 0;
  let bannerTimer: number | null = null;

  const syncAudioUi = (): void => {
    const hostOn = audio.isHostAudioEnabled;
    audioStatusEl.textContent = hostOn ? 'SFX ON' : 'MUTED';
    audioStatusEl.classList.toggle('is-muted', !hostOn);

    const bgmActive = audio.isBgmActive;
    bgmBtnEl.textContent = bgmActive ? 'BGM ON' : 'BGM OFF';
    bgmBtnEl.classList.toggle('is-active', bgmActive);
    bgmBtnEl.disabled = !hostOn;
    bgmBtnEl.setAttribute('aria-pressed', String(bgmActive));
  };

  const showBanner = (text: string, variant: 'combo' | 'clear' | 'info'): void => {
    hudBannerEl.textContent = text;
    hudBannerEl.className = `hud-banner is-visible hud-banner--${variant}`;
    if (bannerTimer !== null) {
      window.clearTimeout(bannerTimer);
    }
    bannerTimer = window.setTimeout(() => {
      hudBannerEl.classList.remove('is-visible');
      bannerTimer = null;
    }, variant === 'clear' ? 1200 : 1050);
  };

  const persistProgress = (bestScore: number, highestLevel: number, sendLeaderboard: boolean): void => {
    if (!dataLoaded) return;
    const payload: SavePayload = {
      bestScore: Math.max(0, Math.floor(bestScore)),
      highestLevel: Math.max(1, Math.floor(highestLevel)),
      gamesPlayed: Math.max(0, Math.floor(gamesPlayed)),
    };
    const serialized = JSON.stringify(payload);
    if (serialized !== lastSavedPayload) {
      lastSavedPayload = serialized;
      void ytSdk.saveData(serialized);
    }
    if (sendLeaderboard && payload.bestScore > 0 && payload.bestScore > lastSentScore) {
      lastSentScore = payload.bestScore;
      void ytSdk.sendScore(payload.bestScore);
    }
  };

  const syncHud = (snap: GameHudSnapshot): void => {
    appEl.dataset.layout = snap.layoutMode;
    hudLevelEl.textContent = String(snap.level);
    hudScoreEl.textContent = String(snap.score);
    hudBestEl.textContent = String(snap.bestScore);
    hudMovesEl.textContent = String(snap.moves);
    titleBestValueEl.textContent = String(snap.bestScore);

    chargeUndoEl.textContent = String(snap.boosters.undo);
    chargeAddTubeEl.textContent = String(snap.boosters.addTube);
    chargeRestartEl.textContent = snap.isDeadlocked && snap.boosters.restart === 0 ? '∞' : String(snap.boosters.restart);

    undoBtnEl.disabled = !snap.canUndo;
    addTubeBtnEl.disabled = !snap.canAddTube;
    restartBtnEl.disabled = !snap.canRestart;

    restartBtnEl.classList.toggle('is-pulse', snap.isDeadlocked);
    addTubeBtnEl.classList.toggle('is-pulse', snap.isDeadlocked && snap.canAddTube);
    undoBtnEl.classList.toggle('is-pulse', snap.isDeadlocked && snap.canUndo);

    const showBottomDock = snap.phase === 'playing' || snap.phase === 'level_clear';
    hudBottomEl.classList.toggle('is-hidden', !showBottomDock);

    pauseBtnEl.disabled = snap.phase === 'title' || snap.pausedByHost;

    // Title overlay visibility
    const showTitle = snap.phase === 'title' && !snap.pausedByHost;
    titleOverlayEl.classList.toggle('is-open', showTitle);

    // Pause overlay & strict YouTube Playables host-pause button hiding/disabling
    const showPause = snap.phase === 'paused' || snap.pausedByHost;
    pauseOverlayEl.classList.toggle('is-open', showPause);
    pauseOverlayEl.classList.toggle('is-host-paused', snap.pausedByHost);

    if (snap.pausedByHost) {
      pauseKickerEl.textContent = 'YOUTUBE PLAYABLES';
      pauseTitleEl.innerHTML = 'PAUSED';
      pauseSubtextEl.textContent = 'Paused by YouTube Playables';
      resumeBtnEl.disabled = true;
      replayBtnEl.disabled = true;
      resumeBtnEl.hidden = true;
      replayBtnEl.hidden = true;
    } else {
      pauseKickerEl.textContent = 'PAUSED';
      pauseTitleEl.innerHTML = 'ALCHEMY <span>PAUSED</span>';
      pauseSubtextEl.textContent = 'Elixirs suspended in stillness.';
      resumeBtnEl.disabled = false;
      replayBtnEl.disabled = false;
      resumeBtnEl.hidden = false;
      replayBtnEl.hidden = false;
    }
  };

  const engine = new ChromaPourEngine(canvasEl, audio, {
    onHudUpdate: syncHud,
    onScoreMilestone: (bestScore, highestLevel, sendToLeaderboard) => {
      persistProgress(bestScore, highestLevel, sendToLeaderboard);
    },
    onBanner: showBanner,
  });

  const measureAndResize = (): void => {
    const topRect = hudTopEl.getBoundingClientRect();
    const botRect = hudBottomEl.getBoundingClientRect();
    engine.resize(topRect.height || 76, botRect.height || 86);
  };

  syncAudioUi();
  measureAndResize();

  // 2. Render first visual frame BEFORE calling firstFrameReady()
  engine.renderImmediateFrame();
  ytSdk.firstFrameReady();
  engine.startLoop();

  // 3. Register official YouTube Playables system listeners ONLY (NO visibilitychange pause/resume!)
  ytSdk.onPause(() => {
    engine.handleHostPause();
    persistProgress(engine.getBestScore(), engine.getHighestLevel(), false);
  });

  ytSdk.onResume(() => {
    engine.handleHostResume();
  });

  ytSdk.onAudioEnabledChange((enabled) => {
    audio.setHostAudioEnabled(enabled);
    syncAudioUi();
  });

  // 4. Load cloud save data BEFORE calling saveData() or gameReady()
  const rawSave = await ytSdk.loadData();
  const parsed = parseSavePayload(rawSave);
  gamesPlayed = parsed.gamesPlayed;
  lastSentScore = parsed.bestScore;
  lastSavedPayload = rawSave;
  dataLoaded = true;
  engine.hydrateSave(parsed.bestScore, parsed.highestLevel);

  // 5. Wire interactive controls
  const startNewSession = (): void => {
    if (engine.isPausedByHost()) return;
    gamesPlayed += 1;
    engine.startGame();
    persistProgress(engine.getBestScore(), engine.getHighestLevel(), false);
  };

  playBtnEl.addEventListener('click', () => {
    startNewSession();
  });

  pauseBtnEl.addEventListener('click', () => {
    if (engine.isPausedByHost()) return;
    audio.unlock();
    engine.pauseByUser();
  });

  resumeBtnEl.addEventListener('click', () => {
    if (engine.isPausedByHost()) return;
    engine.resumeFromUserPause();
  });

  replayBtnEl.addEventListener('click', () => {
    // Guard against restarting while paused by YouTube Playables host
    if (engine.isPausedByHost()) return;
    gamesPlayed += 1;
    engine.restartGame();
    persistProgress(engine.getBestScore(), engine.getHighestLevel(), false);
  });

  bgmBtnEl.addEventListener('click', () => {
    // Subordinated to host audio: if muted by YouTube, does NOT enable audio
    if (!audio.isHostAudioEnabled) {
      syncAudioUi();
      return;
    }
    audio.toggleBgm();
    syncAudioUi();
  });

  undoBtnEl.addEventListener('click', () => {
    if (engine.isPausedByHost()) return;
    audio.unlock();
    engine.useUndo();
  });

  addTubeBtnEl.addEventListener('click', () => {
    if (engine.isPausedByHost()) return;
    audio.unlock();
    engine.useAddTube();
  });

  restartBtnEl.addEventListener('click', () => {
    if (engine.isPausedByHost()) return;
    audio.unlock();
    engine.useRestartLevel();
  });

  window.addEventListener('keydown', (e) => {
    if (engine.isPausedByHost()) return;
    const phase = engine.getPhase();

    if (phase === 'title' && (e.code === 'Space' || e.code === 'Enter')) {
      e.preventDefault();
      startNewSession();
      return;
    }

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (phase === 'playing' || phase === 'level_clear') {
        e.preventDefault();
        engine.pauseByUser();
      } else if (phase === 'paused') {
        e.preventDefault();
        engine.resumeFromUserPause();
      }
      return;
    }

    if (phase === 'playing') {
      if (e.code === 'KeyZ') {
        e.preventDefault();
        engine.useUndo();
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        engine.useRestartLevel();
      }
    }
  });

  window.addEventListener('resize', () => {
    measureAndResize();
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => measureAndResize());
    ro.observe(appEl);
    ro.observe(hudTopEl);
  }

  // Expose debug contract for automated Playwright verification
  window.__gameDebug = () => engine.getDebugState();

  // Final resize after fonts/layout settle, then announce gameReady()!
  measureAndResize();
  syncHud(engine.getHudSnapshot());

  // 6. Strict YT Playables startup final step: gameReady() ONLY after fully ready & interactive
  ytSdk.gameReady();
}

void bootstrap();
