import "cesium/Build/Cesium/Widgets/widgets.css";

import {
  ArcGisMapServerImageryProvider,
  BoundingSphere,
  buildModuleUrl,
  CallbackProperty,
  CameraEventType,
  Cartesian2,
  Cartesian3,
  ClockStep,
  Color,
  ConstantProperty,
  createWorldImageryAsync,
  DistanceDisplayCondition,
  Entity,
  HeadingPitchRange,
  HorizontalOrigin,
  ImageryLayer,
  Ion,
  IonWorldImageryStyle,
  JulianDate,
  LabelStyle,
  Matrix3,
  Matrix4,
  Math as CesiumMath,
  NearFarScalar,
  PolylineDashMaterialProperty,
  PolylineGlowMaterialProperty,
  SampledPositionProperty,
  ScreenSpaceEventType,
  Simon1994PlanetaryPositions,
  SingleTileImageryProvider,
  SunLight,
  TileMapServiceImageryProvider,
  Transforms,
  VelocityOrientationProperty,
  VerticalOrigin,
  Viewer
} from "cesium";
import {
  AVERAGE_EARTH_MOON_DISTANCE_METERS,
  EARTH_RADIUS_METERS,
  MOON_RADIUS_METERS
} from "@/lib/orbital/constants";
import { SPACEPORTS, getSpaceportById } from "@/lib/orbital/spaceports";
import { DEFAULT_FALCON_9_PARAMETERS } from "@/lib/orbital/launchVehicles";
import { DEFAULT_TRANSFER_VEHICLE_PARAMETERS } from "@/lib/orbital/transferVehicles";
import { getIssOmmEpoch, loadIssOmm, sampleIssOrbit } from "@/lib/orbital/issEphemeris";
import {
  clampZoomCenterDistance,
  getLogarithmicZoomCenterDistance,
  type LogarithmicZoomProfile
} from "@/lib/logarithmicZoom";
import {
  formatDataAge,
  formatDateTimeUtc,
  parseUtcDateTimeInput
} from "@/lib/dateTime";
import { isRendezvousProfileMode } from "@/lib/orbital/routePlanner";
import { getRouteInWorker } from "@/lib/orbital/routePlannerClient";
import { getDestination, getDestinationSolver, isVehicleCompatible, ROCKET_MODELS, SPACECRAFT_MODELS } from "@/lib/navigationCatalog";
import { transitionNavigator, type NavigatorState, type NavigatorEvent } from "@/lib/navigatorState";
import type {
  LaunchProfileRankings,
  LaunchSite,
  LaunchSimulationParameters,
  LaunchWindowSuggestion,
  RendezvousProfileMode,
  RouteResult,
  RouteType,
  StateVector,
  TargetId,
  TrajectoryPoint,
  TransferVehicleParameters,
  Vector3Meters
} from "@/lib/orbital/types";

const ROUTE_ENTITY_PREFIX = "active-route-leg-";
const TARGET_ORBIT_ENTITY_PREFIX = "active-target-orbit-";
const TARGET_ENTITY_ID = "active-target";
const ISS_LIVE_ENTITY_ID = "iss-live";
const ISS_PAST_TRAIL_ENTITY_PREFIX = "iss-live-past-";
const ISS_FUTURE_TRAIL_ENTITY_PREFIX = "iss-live-future-";
const ISS_TRAVELED_TRAIL_ENTITY_ID = "iss-traveled-since-refresh";
const ISS_TRACKING_WINDOW_SECONDS = 30 * 60;
const ISS_TRACKING_SAMPLE_COUNT = 121;
const ISS_TRAIL_SEGMENT_COUNT = 60;
const ISS_TRAIL_WIDTH = 3.5;
const ISS_TRACKING_REFRESH_INTERVAL_MS = 60_000;
const ISS_STATUS_REFRESH_INTERVAL_MS = 1_000;
const ISS_PULSE_RENDER_INTERVAL_MS = 125;
const ISS_PULSE_PERIOD_MS = 4_000;
const ISS_MIN_VIEW_DISTANCE_METERS = 8;
const ISS_MAX_VIEW_DISTANCE_METERS = 900;
const ISS_TRACKED_CENTER_TOLERANCE_METERS = 250;
const EARTH_FOCUS_LONGITUDE_DEG = -60;
const EARTH_FOCUS_LATITUDE_DEG = 18;
const EARTH_FOCUS_ALTITUDE_METERS = 24_000_000;
const REDUCED_LOAD_ACCELERATION_CAP_G = 3.5;

// Manual Earth zoom tuning: adjust these altitude limits to change Earth-focused zoom range.
// const EARTH_FOCUS_MIN_ALTITUDE_METERS = 1_250_000;
const EARTH_FOCUS_MIN_ALTITUDE_METERS = 50_000;
const EARTH_FOCUS_MAX_ALTITUDE_METERS = 500_000_000;
const MOON_FOCUS_MIN_ALTITUDE_METERS = 10_000;
const MOON_FOCUS_MAX_ALTITUDE_METERS = AVERAGE_EARTH_MOON_DISTANCE_METERS;

const CISLUNAR_MAX_ZOOM_DISTANCE_METERS = AVERAGE_EARTH_MOON_DISTANCE_METERS * 2.4;
const HIGH_RES_IMAGERY_TIMEOUT_MS = 5_000;
const assetBaseUrl = import.meta.env.BASE_URL.replace(/\/$/, "");
const EARTH_OVERVIEW_TEXTURE_URL = `${assetBaseUrl}/textures/earth-overview.jpg`;
const EARTH_OVERVIEW_HIGH_RES_TEXTURE_URL = `${assetBaseUrl}/textures/earth-overview-5400.jpg`;
const ISS_MODEL_URL = `${assetBaseUrl}/models/iss/ISS_stationary.glb`;
const EARTH_OVERVIEW_HIGH_RES_TEXTURE_MINIMUM_SIZE = 8_192;
const EARTH_DETAIL_IMAGERY_FULL_ALTITUDE_METERS = 1_000_000;
const EARTH_OVERVIEW_IMAGERY_FULL_ALTITUDE_METERS = 6_000_000;
const EARTH_DETAIL_SCREEN_SPACE_ERROR = 2;
const EARTH_OVERVIEW_SCREEN_SPACE_ERROR = 2.0;
const IMAGERY_ALPHA_EPSILON = 0.01;
const MOON_ROUTE_CONTROL_DISTANCE_RATIO = 0.42;
const MOON_ROUTE_SIDE_OFFSET_RATIO = 0.18;
const MOON_ROUTE_UP_OFFSET_RATIO = 0.12;
const PERFORMANCE_UPDATE_INTERVAL_MS = 500;
const PERFORMANCE_SAMPLE_COUNT = 240;
const GPU_TIMER_SAMPLE_STRIDE = 4;
const MAX_PENDING_GPU_QUERIES = 8;
const MAX_FRAME_INTERVAL_SAMPLE_MS = 60_000;
const MS_PER_SECOND = 1_000;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const PUBLIC_ARCGIS_WORLD_IMAGERY_URL =
  "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";
const POWERED_ASCENT_COLOR = Color.fromCssColorString("#35D3FF");
const PARKING_ORBIT_COAST_COLOR = Color.fromCssColorString("#9B8CFF");
const TRANSFER_COAST_COLOR = Color.fromCssColorString("#FFB64D");
const ISS_TRANSFER_PATH_COLOR = Color.fromCssColorString("#AEBFD1");
const ISS_TRANSFER_PATH_BASE_ALPHA = 0.36;
const ISS_TRANSFER_PATH_RENDEZVOUS_ALPHA = 0.66;
const ISS_TRANSFER_PATH_RENDEZVOUS_FADE_FRACTION = 0.05;
const ISS_TRANSFER_PATH_EDGE_FADE_FRACTION = 0.03;
const ISS_TRANSFER_PATH_WIDTH = 2.2;
const ISS_TRANSFER_TICK_SPACING_RADIANS = CesiumMath.toRadians(5);
const ISS_TRANSFER_TICK_HALF_LENGTH_METERS = 18_000;
const ISS_TRANSFER_TICK_LIFT_METERS = 2_500;
const ISS_TRANSFER_TICK_WIDTH = 1.25;
const ISS_TRANSFER_TICK_ALPHA_FACTOR = 0.72;
const ISS_RENDEZVOUS_MARKER_COLOR = Color.fromCssColorString("#FFE36E");
const MISSION_PATH_WIDTH = 11;
const MISSION_PATH_ALPHA = 0.94;
const MISSION_PATH_GLOW_POWER = 0.1;
const ROUTE_CHEVRON_SPACING_RADIANS = CesiumMath.toRadians(20);
const ROUTE_CHEVRON_HALF_LENGTH_METERS = 50_000;
const ROUTE_CHEVRON_HALF_WIDTH_METERS = 100_000;
const ROUTE_CHEVRON_LIFT_METERS = 8_000;
const ROUTE_CHEVRON_WIDTH = 8;

let activeRoute: RouteResult | null = null;
let candidateRoute: RouteResult | null = null;
let navigatorState: NavigatorState = { detailsOpen: false, selected: false };
let launchProfileRankings: LaunchProfileRankings | null = null;
let liveIssEntity: Entity | null = null;
let selectedLaunchWindowIso: string | null = null;
let routeRefreshSequence = 0;
let focusRequestSequence = 0;
let activeFocusMode: FocusMode | null = null;
let lastFocusTarget: Cartesian3 | null = null;
let lastManualIssFocusCenter: Cartesian3 | null = null;
let issModelVisible = false;
let issFutureTrailSamples: IssTrailSample[] = [];

type FocusMode = "earth" | "moon" | "iss";

interface IssTrailSample {
  timestampMilliseconds: number;
  position: Cartesian3;
}

const EARTH_ZOOM_PROFILE: LogarithmicZoomProfile = {
  targetRadiusMeters: EARTH_RADIUS_METERS,
  minimumClearanceMeters: EARTH_FOCUS_MIN_ALTITUDE_METERS,
  maximumClearanceMeters: EARTH_FOCUS_MAX_ALTITUDE_METERS
};
const MOON_ZOOM_PROFILE: LogarithmicZoomProfile = {
  targetRadiusMeters: MOON_RADIUS_METERS,
  minimumClearanceMeters: MOON_FOCUS_MIN_ALTITUDE_METERS,
  maximumClearanceMeters: MOON_FOCUS_MAX_ALTITUDE_METERS
};
const ISS_ZOOM_PROFILE: LogarithmicZoomProfile = {
  targetRadiusMeters: 0,
  minimumClearanceMeters: ISS_MIN_VIEW_DISTANCE_METERS,
  maximumClearanceMeters: ISS_MAX_VIEW_DISTANCE_METERS
};

interface FrustumCommandStats {
  indices?: number[];
}

interface SceneCommandInternals {
  frameState?: {
    commandList?: unknown[];
  };
  frustumCommandsList?: FrustumCommandStats[];
}

interface SceneContextInternals {
  context?: {
    _gl?: WebGLRenderingContext | WebGL2RenderingContext;
  };
}

interface DisjointTimerQueryWebGl2 {
  GPU_DISJOINT_EXT: number;
  TIME_ELAPSED_EXT: number;
}

interface GpuFrameTimer {
  beginFrame: () => void;
  collectSamples: () => number[];
  endFrame: () => void;
}

interface PerformanceSamples {
  cpuTimesMs: RollingSampleBuffer;
  frameIntervalsMs: RollingSampleBuffer;
  gpuTimesMs: RollingSampleBuffer;
  gpuTimingSupported: boolean;
}

class RollingSampleBuffer {
  private readonly samples: number[];
  private count = 0;
  private nextIndex = 0;

  constructor(private readonly capacity: number) {
    this.samples = new Array<number>(capacity);
  }

  push(value: number): void {
    this.samples[this.nextIndex] = value;
    this.nextIndex = (this.nextIndex + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
  }

  clear(): void {
    this.count = 0;
    this.nextIndex = 0;
  }

  values(): number[] {
    return this.samples.slice(0, this.count);
  }
}

type RegisterDetailImageryLayer = (layer: ImageryLayer) => void;

const container = document.getElementById("cesium-container");

if (container) {
  void initializeCesium(container);
}

async function initializeCesium(target: HTMLElement): Promise<void> {
  // Cesium rasterizes labels into an atlas, so load the font before creating them.
  await document.fonts.load('500 14px "Inter Variable"').catch(() => undefined);
  if (target.dataset.cesiumInitialized === "true") {
    return;
  }

  target.dataset.cesiumInitialized = "true";

  const ionToken = import.meta.env.PUBLIC_CESIUM_ION_TOKEN;
  if (ionToken) {
    Ion.defaultAccessToken = ionToken;
  }

  const viewer = new Viewer(target, {
    animation: false,
    baseLayer: false,
    baseLayerPicker: false,
    fullscreenButton: false,
    geocoder: false,
    homeButton: false,
    infoBox: true,
    maximumRenderTimeChange: 1,
    navigationHelpButton: false,
    requestRenderMode: true,
    sceneModePicker: false,
    selectionIndicator: true,
    shouldAnimate: true,
    timeline: false,
    msaaSamples: 1
  });
  if (viewer.scene.skyBox) viewer.scene.skyBox.show = false;
  const overviewLayer = createEarthOverviewLayer(viewer);
  viewer.imageryLayers.add(overviewLayer);
  const naturalEarthDetailLayer = createNaturalEarthLayer();
  viewer.imageryLayers.add(naturalEarthDetailLayer);
  const registerDetailImageryLayer = configureEarthImageryTransition(viewer, overviewLayer, [
    naturalEarthDetailLayer
  ]);

  configureRenderQuality(viewer);
  configureGlobeDetail(viewer);
  applyEarthZoomLimits(viewer);
  configureLogarithmicWheelZoom(target, viewer);
  configureRealtimeLighting(viewer);
  configurePerformanceMonitor(viewer);
  configurePersistentFocus(viewer);
  void upgradeImageryWhenAvailable(viewer, registerDetailImageryLayer);

  viewer.scene.globe.baseColor = Color.fromCssColorString("#163b63");
  viewer.scene.globe.showGroundAtmosphere = true;
  if (viewer.scene.skyAtmosphere) {
    viewer.scene.skyAtmosphere.show = true;
  }
  viewer.scene.fog.enabled = true;

  const launchMarkers = createLaunchSiteMarkers(viewer);

  wireInterfaceControls(viewer, launchMarkers);

  void initializeIssTracker(viewer);
  focusEarth(viewer);
}

function createEarthOverviewLayer(viewer: Viewer): ImageryLayer {
  const overviewTextureUrl =
    getMaximumTextureSize(viewer) >= EARTH_OVERVIEW_HIGH_RES_TEXTURE_MINIMUM_SIZE
      ? EARTH_OVERVIEW_HIGH_RES_TEXTURE_URL
      : EARTH_OVERVIEW_TEXTURE_URL;

  return ImageryLayer.fromProviderAsync(
    SingleTileImageryProvider.fromUrl(overviewTextureUrl),
    getOverviewImageryLayerOptions()
  );
}

function getMaximumTextureSize(viewer: Viewer): number {
  const sceneInternals = viewer.scene as unknown as SceneContextInternals;
  const gl = sceneInternals.context?._gl;

  return gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0;
}

function createNaturalEarthLayer(): ImageryLayer {
  return ImageryLayer.fromProviderAsync(
    TileMapServiceImageryProvider.fromUrl(buildModuleUrl("Assets/Textures/NaturalEarthII")),
    getDetailImageryLayerOptions()
  );
}

async function upgradeImageryWhenAvailable(
  viewer: Viewer,
  registerDetailImageryLayer: RegisterDetailImageryLayer
): Promise<void> {
  const upgradeLayer = await createHighResolutionImageryLayer();

  if (!upgradeLayer) {
    return;
  }

  viewer.imageryLayers.add(upgradeLayer);
  viewer.imageryLayers.raiseToTop(upgradeLayer);
  registerDetailImageryLayer(upgradeLayer);
  viewer.scene.requestRender();
}

async function createHighResolutionImageryLayer(): Promise<ImageryLayer | null> {
  const ionLayer = await createCesiumIonWorldImageryLayer();

  if (ionLayer) {
    return ionLayer;
  }

  return createPublicArcGisWorldImageryLayer();
}

async function createCesiumIonWorldImageryLayer(): Promise<ImageryLayer | null> {
  if (!import.meta.env.PUBLIC_CESIUM_ION_TOKEN) {
    return null;
  }

  try {
    const provider = await withTimeout(
      createWorldImageryAsync({ style: IonWorldImageryStyle.AERIAL }),
      HIGH_RES_IMAGERY_TIMEOUT_MS,
      "Cesium ion world imagery"
    );

    return new ImageryLayer(provider, getDetailImageryLayerOptions());
  } catch (error) {
    console.warn("Cesium ion world imagery unavailable; trying public fallback imagery.", error);
    return null;
  }
}

async function createPublicArcGisWorldImageryLayer(): Promise<ImageryLayer | null> {
  try {
    const provider = await withTimeout(
      ArcGisMapServerImageryProvider.fromUrl(PUBLIC_ARCGIS_WORLD_IMAGERY_URL, {
        enablePickFeatures: false
      }),
      HIGH_RES_IMAGERY_TIMEOUT_MS,
      "public ArcGIS world imagery"
    );

    return new ImageryLayer(provider, getDetailImageryLayerOptions());
  } catch (error) {
    console.warn("Public high-resolution world imagery unavailable; using local fallback imagery.", error);
    return null;
  }
}

function getOverviewImageryLayerOptions(): ImageryLayer.ConstructorOptions {
  return {
    alpha: 1,
    contrast: 1.08,
    maximumAnisotropy: 16,
    nightAlpha: 0.62,
    saturation: 1.04
  };
}

function getDetailImageryLayerOptions(): ImageryLayer.ConstructorOptions {
  return {
    contrast: 1.08,
    maximumAnisotropy: 16,
    nightAlpha: 0.58,
    saturation: 1.04
  };
}

function configureEarthImageryTransition(
  viewer: Viewer,
  overviewLayer: ImageryLayer,
  initialDetailLayers: ImageryLayer[]
): RegisterDetailImageryLayer {
  const detailLayers = [...initialDetailLayers];

  const update = () => {
    const overviewAlpha = getOverviewImageryAlpha(getCameraAltitudeMeters(viewer));
    const isOverviewOnly = overviewAlpha >= 1 - IMAGERY_ALPHA_EPSILON;
    const detailAlpha = isOverviewOnly ? 0 : 1 - overviewAlpha;

    setImageryLayerAlpha(overviewLayer, overviewAlpha);
    for (const detailLayer of detailLayers) {
      setImageryLayerAlpha(detailLayer, detailAlpha);
    }

    const screenSpaceError = lerp(
      EARTH_DETAIL_SCREEN_SPACE_ERROR,
      EARTH_OVERVIEW_SCREEN_SPACE_ERROR,
      overviewAlpha
    );
    if (Math.abs(viewer.scene.globe.maximumScreenSpaceError - screenSpaceError) > 0.05) {
      viewer.scene.globe.maximumScreenSpaceError = screenSpaceError;
    }
  };

  viewer.scene.preRender.addEventListener(update);
  update();

  return (layer: ImageryLayer) => {
    detailLayers.push(layer);
    update();
  };
}

function getOverviewImageryAlpha(cameraAltitudeMeters: number): number {
  const fadeProgress = clamp(
    (cameraAltitudeMeters - EARTH_DETAIL_IMAGERY_FULL_ALTITUDE_METERS) /
      (EARTH_OVERVIEW_IMAGERY_FULL_ALTITUDE_METERS - EARTH_DETAIL_IMAGERY_FULL_ALTITUDE_METERS),
    0,
    1
  );

  return smoothStep(fadeProgress);
}

function setImageryLayerAlpha(layer: ImageryLayer, alpha: number): void {
  const clampedAlpha = clamp(alpha, 0, 1);
  const shouldShow = clampedAlpha > IMAGERY_ALPHA_EPSILON;

  if (Math.abs(layer.alpha - clampedAlpha) > 0.005) {
    layer.alpha = clampedAlpha;
  }

  if (layer.show !== shouldShow) {
    layer.show = shouldShow;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeoutId: number | undefined;

  const timeout = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  }
}

function configureRenderQuality(viewer: Viewer): void {
  viewer.useBrowserRecommendedResolution = false;
  viewer.resolutionScale = getResolutionScale();
  // FXAA softens Cesium's signed-distance-field text. Native-resolution labels stay
  // crisper and avoid an extra full-screen post-processing pass.
  viewer.scene.postProcessStages.fxaa.enabled = false;

  window.addEventListener("resize", () => {
    viewer.resolutionScale = getResolutionScale();
  });
}

function getResolutionScale(): number {
  const devicePixelRatio = window.devicePixelRatio || 1;

  return Math.min(Math.max(devicePixelRatio, 1.0), 1.25);
}

function configureGlobeDetail(viewer: Viewer): void {
  viewer.scene.globe.maximumScreenSpaceError = EARTH_DETAIL_SCREEN_SPACE_ERROR;
  viewer.scene.globe.tileCacheSize = 512;
  viewer.scene.globe.preloadAncestors = true;
  viewer.scene.globe.preloadSiblings = true;
}

function applyEarthZoomLimits(viewer: Viewer): void {
  const controller = viewer.scene.screenSpaceCameraController;

  controller.minimumZoomDistance = EARTH_FOCUS_MIN_ALTITUDE_METERS;
  controller.maximumZoomDistance = EARTH_FOCUS_MAX_ALTITUDE_METERS;
  controller.enableCollisionDetection = true;
}

function applyCislunarZoomLimits(viewer: Viewer): void {
  const controller = viewer.scene.screenSpaceCameraController;

  controller.minimumZoomDistance = EARTH_FOCUS_MIN_ALTITUDE_METERS;
  controller.maximumZoomDistance = CISLUNAR_MAX_ZOOM_DISTANCE_METERS;
  controller.enableCollisionDetection = true;
}

function applyMoonZoomLimits(viewer: Viewer): void {
  const controller = viewer.scene.screenSpaceCameraController;

  controller.minimumZoomDistance = MOON_FOCUS_MIN_ALTITUDE_METERS;
  controller.maximumZoomDistance = MOON_FOCUS_MAX_ALTITUDE_METERS;
  controller.enableCollisionDetection = false;
}

function applyIssZoomLimits(viewer: Viewer): void {
  const controller = viewer.scene.screenSpaceCameraController;

  // These are distances from the station's center, independent of its model scale.
  controller.minimumZoomDistance = ISS_MIN_VIEW_DISTANCE_METERS;
  controller.maximumZoomDistance = ISS_MAX_VIEW_DISTANCE_METERS;
  controller.enableCollisionDetection = false;
}

function configureRealtimeLighting(viewer: Viewer): void {
  // Visual solar lighting only: mission timing and ephemerides still belong in orbital modules.
  viewer.clock.currentTime = JulianDate.fromDate(new Date());
  viewer.clock.clockStep = ClockStep.SYSTEM_CLOCK;
  viewer.clock.shouldAnimate = true;

  viewer.scene.light = new SunLight({ intensity: 2.05 });
  viewer.scene.sunBloom = true;
  if (viewer.scene.sun) {
    viewer.scene.sun.show = true;
    viewer.scene.sun.glowFactor = 1.8;
  }
  if (viewer.scene.moon) {
    viewer.scene.moon.show = true;
  }

  viewer.scene.globe.enableLighting = true;
  viewer.scene.globe.dynamicAtmosphereLighting = true;
  viewer.scene.globe.dynamicAtmosphereLightingFromSun = true;
  viewer.scene.globe.lambertDiffuseMultiplier = 0.92;
}

function configurePerformanceMonitor(viewer: Viewer): void {
  const frameIntervalsMs = new RollingSampleBuffer(PERFORMANCE_SAMPLE_COUNT);
  const cpuTimesMs = new RollingSampleBuffer(PERFORMANCE_SAMPLE_COUNT);
  const gpuTimesMs = new RollingSampleBuffer(PERFORMANCE_SAMPLE_COUNT);
  const gpuTimer = createGpuFrameTimer(viewer);
  const performancePopover = document.querySelector<HTMLDetailsElement>(".performance-popover");
  let monitoringEnabled = performancePopover?.open ?? true;
  let cpuFrameStartTimeMs: number | null = null;
  let lastFrameCompletionTimeMs: number | null = null;
  let lastUpdateTimeMs = 0;

  performancePopover?.addEventListener("toggle", () => {
    monitoringEnabled = performancePopover.open;
    if (!monitoringEnabled) {
      return;
    }

    frameIntervalsMs.clear();
    cpuTimesMs.clear();
    gpuTimesMs.clear();
    cpuFrameStartTimeMs = null;
    lastFrameCompletionTimeMs = null;
    lastUpdateTimeMs = 0;
    viewer.scene.requestRender();
  });

  viewer.scene.preUpdate.addEventListener(() => {
    if (monitoringEnabled) {
      cpuFrameStartTimeMs = performance.now();
    }
  });

  viewer.scene.preRender.addEventListener(() => {
    if (monitoringEnabled) {
      gpuTimer?.beginFrame();
    }
  });

  viewer.scene.postRender.addEventListener(() => {
    if (!monitoringEnabled) {
      return;
    }

    const nowMs = performance.now();
    gpuTimer?.endFrame();

    if (cpuFrameStartTimeMs !== null) {
      const cpuTimeMs = nowMs - cpuFrameStartTimeMs;
      if (isValidPerformanceSample(cpuTimeMs)) {
        cpuTimesMs.push(cpuTimeMs);
      }
    }
    cpuFrameStartTimeMs = null;

    if (lastFrameCompletionTimeMs !== null) {
      const frameIntervalMs = nowMs - lastFrameCompletionTimeMs;
      if (isValidPerformanceSample(frameIntervalMs, MAX_FRAME_INTERVAL_SAMPLE_MS)) {
        frameIntervalsMs.push(frameIntervalMs);
      }
    }
    lastFrameCompletionTimeMs = nowMs;

    for (const gpuTimeMs of gpuTimer?.collectSamples() ?? []) {
      if (isValidPerformanceSample(gpuTimeMs)) {
        gpuTimesMs.push(gpuTimeMs);
      }
    }

    if (nowMs - lastUpdateTimeMs < PERFORMANCE_UPDATE_INTERVAL_MS) {
      return;
    }

    lastUpdateTimeMs = nowMs;
    updatePerformancePanel(viewer, {
      cpuTimesMs,
      frameIntervalsMs,
      gpuTimesMs,
      gpuTimingSupported: gpuTimer !== null
    });
  });
}

function createGpuFrameTimer(viewer: Viewer): GpuFrameTimer | null {
  const sceneInternals = viewer.scene as unknown as SceneContextInternals;
  const gl = sceneInternals.context?._gl;

  if (
    !gl ||
    typeof WebGL2RenderingContext === "undefined" ||
    !(gl instanceof WebGL2RenderingContext)
  ) {
    return null;
  }

  const extension = gl.getExtension(
    "EXT_disjoint_timer_query_webgl2"
  ) as DisjointTimerQueryWebGl2 | null;
  if (!extension) {
    return null;
  }

  const pendingQueries: WebGLQuery[] = [];
  let activeQuery: WebGLQuery | null = null;
  let frameIndex = 0;

  return {
    beginFrame: () => {
      const shouldSample = frameIndex % GPU_TIMER_SAMPLE_STRIDE === 0;
      frameIndex += 1;

      if (
        !shouldSample ||
        activeQuery ||
        pendingQueries.length >= MAX_PENDING_GPU_QUERIES ||
        gl.isContextLost() ||
        gl.getQuery(extension.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)
      ) {
        return;
      }

      const query = gl.createQuery();
      if (!query) {
        return;
      }

      try {
        gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
        activeQuery = query;
      } catch {
        gl.deleteQuery(query);
      }
    },
    endFrame: () => {
      if (!activeQuery) {
        return;
      }

      try {
        gl.endQuery(extension.TIME_ELAPSED_EXT);
        pendingQueries.push(activeQuery);
      } catch {
        gl.deleteQuery(activeQuery);
      } finally {
        activeQuery = null;
      }
    },
    collectSamples: () => {
      const samples: number[] = [];
      if (gl.isContextLost()) {
        return samples;
      }

      const resultsAreDisjoint = Boolean(gl.getParameter(extension.GPU_DISJOINT_EXT));
      while (pendingQueries.length > 0) {
        const query = pendingQueries[0];
        const resultIsAvailable = Boolean(
          gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)
        );

        if (!resultsAreDisjoint && !resultIsAvailable) {
          break;
        }

        pendingQueries.shift();
        if (!resultsAreDisjoint) {
          const elapsedNanoseconds = Number(gl.getQueryParameter(query, gl.QUERY_RESULT));
          samples.push(elapsedNanoseconds / NANOSECONDS_PER_MILLISECOND);
        }
        gl.deleteQuery(query);
      }

      return samples;
    }
  };
}

function isValidPerformanceSample(value: number, maximumValue = MS_PER_SECOND): boolean {
  return Number.isFinite(value) && value > 0 && value < maximumValue;
}

function updatePerformancePanel(viewer: Viewer, samples: PerformanceSamples): void {
  const frameIntervalsMs = samples.frameIntervalsMs.values();
  const cpuTimesMs = samples.cpuTimesMs.values();
  const gpuTimesMs = samples.gpuTimesMs.values();
  const averageFrameIntervalMs = getAverage(frameIntervalsMs);
  const fps = averageFrameIntervalMs > 0 ? MS_PER_SECOND / averageFrameIntervalMs : 0;
  const drawCommands = getDrawCommandCount(viewer);
  const cameraAltitudeMeters = getCameraAltitudeMeters(viewer);

  setText("perf-fps", fps > 0 ? fps.toFixed(0) : "--");
  setText("perf-frame-interval", formatMilliseconds(averageFrameIntervalMs));
  setText("perf-frame-interval-p95", formatMilliseconds(getPercentile(frameIntervalsMs, 0.95)));
  setText("perf-frame-interval-p99", formatMilliseconds(getPercentile(frameIntervalsMs, 0.99)));
  setText("perf-cpu-time", formatMilliseconds(getAverage(cpuTimesMs)));
  setText(
    "perf-gpu-time",
    samples.gpuTimingSupported ? formatMilliseconds(getAverage(gpuTimesMs)) : "Unavailable"
  );
  setText("perf-draw-commands", drawCommands === null ? "--" : drawCommands.toString());
  setText(
    "perf-canvas-resolution",
    `${viewer.scene.drawingBufferWidth} x ${viewer.scene.drawingBufferHeight}`
  );
  setText("perf-resolution-scale", viewer.resolutionScale.toFixed(2));
  setText("perf-imagery-layers", viewer.imageryLayers.length.toString());
  setText("perf-camera-altitude", formatDistance(cameraAltitudeMeters));
}

function getAverage(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function getPercentile(values: number[], percentile: number): number {
  if (values.length === 0) {
    return 0;
  }

  const sortedValues = [...values].sort((a, b) => a - b);
  const index = Math.min(Math.ceil(percentile * sortedValues.length) - 1, sortedValues.length - 1);

  return sortedValues[Math.max(index, 0)];
}

function formatMilliseconds(value: number): string {
  return value > 0 ? `${value.toFixed(1)} ms` : "--";
}

function getDrawCommandCount(viewer: Viewer): number | null {
  const sceneInternals = viewer.scene as unknown as SceneCommandInternals;
  const commandListLength = sceneInternals.frameState?.commandList?.length;

  if (typeof commandListLength === "number" && commandListLength > 0) {
    return commandListLength;
  }

  const frustumCommands = sceneInternals.frustumCommandsList;
  if (!frustumCommands) {
    return null;
  }

  const frustumCommandCount = frustumCommands.reduce((total, frustum) => {
    const indices = frustum.indices ?? [];

    return total + indices.reduce((sum, index) => sum + index, 0);
  }, 0);

  return frustumCommandCount > 0 ? frustumCommandCount : null;
}

function configureLogarithmicWheelZoom(target: HTMLElement, viewer: Viewer): void {
  viewer.scene.screenSpaceCameraController.zoomEventTypes = [
    CameraEventType.RIGHT_DRAG,
    CameraEventType.PINCH
  ];

  target.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();

      if (event.deltaY === 0) {
        return;
      }

      const focusTarget = activeFocusMode
        ? getFocusTarget(viewer, activeFocusMode)
        : Cartesian3.ZERO;
      if (!focusTarget) {
        return;
      }

      const cameraDistanceFromTarget = Cartesian3.distance(
        viewer.camera.positionWC,
        focusTarget
      );
      const requestedDistance = getLogarithmicZoomCenterDistance(
        cameraDistanceFromTarget,
        getWheelDeltaPixels(event, target),
        getActiveZoomProfile(viewer)
      );
      const zoomAmount = Math.abs(cameraDistanceFromTarget - requestedDistance);

      if (zoomAmount < 0.001) {
        return;
      }

      if (requestedDistance < cameraDistanceFromTarget) {
        viewer.camera.zoomIn(zoomAmount);
      } else {
        viewer.camera.zoomOut(zoomAmount);
      }
      viewer.scene.requestRender();
    },
    { passive: false }
  );
}

function getWheelDeltaPixels(event: WheelEvent, target: HTMLElement): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * 16;
  }

  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * Math.max(target.clientHeight, 1);
  }

  return event.deltaY;
}

function getActiveZoomProfile(viewer: Viewer): LogarithmicZoomProfile {
  if (activeFocusMode === "moon") {
    return MOON_ZOOM_PROFILE;
  }

  if (activeFocusMode === "iss") {
    return ISS_ZOOM_PROFILE;
  }

  if (activeFocusMode === "earth") {
    return EARTH_ZOOM_PROFILE;
  }

  const controller = viewer.scene.screenSpaceCameraController;

  return {
    targetRadiusMeters: EARTH_RADIUS_METERS,
    minimumClearanceMeters: controller.minimumZoomDistance,
    maximumClearanceMeters: controller.maximumZoomDistance
  };
}

function createLaunchSiteMarkers(viewer: Viewer): Map<string, Entity> {
  const markers = new Map<string, Entity>();

  for (const site of SPACEPORTS) {
    const entity = viewer.entities.add({
      id: `launch-site-${site.id}`,
      name: site.name,
      description: `${site.name}, ${site.country}. ${site.notes}`,
      position: Cartesian3.fromDegrees(site.longitudeDeg, site.latitudeDeg, 16_000),
      point: {
        color: Color.fromCssColorString("#58d7ff").withAlpha(0.82),
        outlineColor: Color.fromCssColorString("#041018"),
        outlineWidth: 2,
        pixelSize: 8
      },
      label: {
        text: site.name,
        fillColor: Color.WHITE,
        font: "500 14px Inter Variable, sans-serif",
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, -18),
        scaleByDistance: new NearFarScalar(100_000, 1.05, 24_000_000, 0.78),
        distanceDisplayCondition: new DistanceDisplayCondition(0, 28_000_000),
        show: false,
        style: LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: VerticalOrigin.BOTTOM
      }
    });

    markers.set(site.id, entity);
  }

  setSelectedMarker(markers, getSelectedLaunchSite().id);

  return markers;
}

function updateNavigator(event: NavigatorEvent): void {
  navigatorState = transitionNavigator(navigatorState, event);
  const panel = document.getElementById("details-view");
  if (!panel) return;
  const hadFocus = panel.contains(document.activeElement);
  const plan = document.getElementById("plan-view");
  if (!plan) return;
  const open = navigatorState.detailsOpen;
  document.getElementById("navigator-body")?.classList.toggle("is-showing-details", open);
  panel.inert = !open;
  plan.inert = open;
  (open ? panel : plan).removeAttribute("aria-hidden");
  if (event.type === "select") {
    panel.scrollTo({ top: 0 });
    panel.focus({ preventScroll: true });
  } else if (hadFocus) {
    const trigger = document.querySelector<HTMLButtonElement>(".launch-window-button.is-selected")
      ?? document.querySelector<HTMLButtonElement>(".calculate-button");
    trigger?.focus({ preventScroll: true });
  }
  panel.setAttribute("aria-hidden", String(!open));
  plan.setAttribute("aria-hidden", String(open));
}

function setPlannerNotice(message: string, error = false): void {
  const notice = document.getElementById("planner-notice");
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = !message;
  notice.dataset.error = String(error);
  notice.setAttribute("role", error ? "alert" : "status");
}

function updateDestinationUI(): void {
  const destination = getDestination(getSelect("target")?.value ?? "iss");
  const numerical = destination?.status === "calculated";
  for (const id of ["departure-options", "vehicle-setup", "trip-options"]) {
    const panel = document.getElementById(id);
    if (!panel) continue;
    panel.hidden = !numerical;
    panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach(input => { input.disabled = !numerical; });
  }
  const time = document.getElementById("launch-time") as HTMLInputElement | null;
  if (time) {
    if (!time.value) time.value = new Date().toISOString().slice(0, 19);
    time.disabled = !numerical || readAutoLaunchWindow();
  }
  const focus = document.querySelector<HTMLButtonElement>('[data-cesium-action="focus-destination"]');
  if (focus) {
    focus.disabled = !(destination?.group === "Moon" || (destination?.id === "iss" && liveIssEntity));
    focus.textContent = destination?.group === "Moon" ? "Moon" : destination?.id === "iss" ? "ISS" : "Destination unavailable";
  }
  setCalculateButtonLoading(false);
}

function formatTripDate(value: string): string {
  return formatDateTimeUtc(value).slice(0, 16);
}

function updateJourney(route: RouteResult): void {
  const conceptual = route.routeType === "earth-to-moon";
  document.querySelectorAll<HTMLElement>("[data-calculated-details]").forEach(element => { element.hidden = conceptual; });
  document.querySelectorAll<HTMLElement>("[data-trip-summary]").forEach(element => { element.textContent = `${getSpaceportById(route.launchSiteId).name} → ${route.targetName}`; });
  const rocketName = ROCKET_MODELS.find(model => model.id === getSelect("launch-vehicle")?.value)?.name ?? "Launch rocket";
  const spacecraftName = SPACECRAFT_MODELS.find(model => model.id === getSelect("transfer-vehicle")?.value)?.name ?? "Orbital spacecraft";
  document.querySelectorAll<HTMLElement>("[data-vehicle-summary]").forEach(element => { element.textContent = conceptual ? "Conceptual visualization" : `${rocketName} + ${spacecraftName}`; });
  setText("journey-duration", conceptual ? "Moon concept preview" : `${formatDuration(route.metrics.durationSeconds)} in flight`);
  setText("journey-arrival", conceptual ? "Illustrative arc · No arrival estimate" : `Modeled intercept · ${formatTripDate(new Date(Date.parse(route.departureTimeIso) + route.metrics.durationSeconds * 1000).toISOString())}`);
  setText("journey-boundary", conceptual ? "Lunar orbit insertion, surface routing, and landing are not modeled." : "Calculated educational model · Proximity operations and docking excluded");
  const launch = route.launchSummary;
  const advisory = document.getElementById("journey-advisory") as HTMLDetailsElement | null;
  if (advisory) {
    advisory.hidden = !launch?.warning;
    advisory.open = false;
  }
  const advisoryTitle = launch?.dynamicPressureTargetExceeded
    ? `Ascent advisory · Max-Q ${(launch.peakDynamicPressurePascals / 1000).toFixed(1)} / ${(launch.dynamicPressureTargetPascals / 1000).toFixed(1)} kPa target${launch.accelerationLimitExceeded ? " · Acceleration cap exceeded" : ""}`
    : "Ascent advisory · Acceleration cap exceeded";
  setText("journey-advisory-title", advisoryTitle);
  setText("journey-advisory-detail", launch?.warning ?? "");
  const stages = document.getElementById("journey-stages");
  const labels: Record<string, string> = {
    "launch-ascent": "Launch",
    "parking-orbit-coast": "Phasing",
    "parking-orbit": "Parking orbit",
    "transfer": "Transfer",
    "orbit-insertion": "Match velocity",
    "lunar-transfer": "Conceptual Moon arc"
  };
  stages?.replaceChildren(...route.legs.map(leg => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.legId = leg.id;
    button.setAttribute("aria-pressed", "false");
    const label = labels[leg.type] ?? leg.name;
    button.append(createTextElement("strong", conceptual ? label : `${label} · ${formatDuration(leg.metrics.durationSeconds)}`));
    item.append(button);
    return item;
  }));
}

function focusDeparture(viewer: Viewer): void {
  const site = getSelectedLaunchSite();
  releaseFocus(viewer);
  applyEarthZoomLimits(viewer);
  viewer.camera.flyTo({ destination: Cartesian3.fromDegrees(site.longitudeDeg, site.latitudeDeg, 650_000), duration: 1.1 });
}

function wireInterfaceControls(viewer: Viewer, launchMarkers: Map<string, Entity>): void {
  const launchSiteSelect = getSelect("launch-site");
  const targetSelect = getSelect("target");
  const routeForm = document.querySelector<HTMLFormElement>(".route-form");
  const autoLaunchWindow = document.getElementById(
    "auto-launch-window"
  ) as HTMLInputElement | null;
  const launchTime = document.getElementById("launch-time") as HTMLInputElement | null;
  const profileModeSelector = document.getElementById("rendezvous-profile-mode");
  const ascentLoadProfile = getSelect("ascent-load-profile");
  const maximumAccelerationInput = document.getElementById(
    "max-acceleration"
  ) as HTMLInputElement | null;

  if (launchTime) {
    launchTime.disabled = autoLaunchWindow?.checked ?? false;
  }

  updateDestinationUI();
  updateNavigator({ type: "invalidate" });
  document.querySelector("[data-close-details]")?.addEventListener("click", () => updateNavigator({ type: "close" }));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && navigatorState.detailsOpen) updateNavigator({ type: "close" });
  });
  const parameters = document.querySelector<HTMLDetailsElement>("#trip-options");
  const desktop = window.matchMedia("(min-width: 901px)");
  if (parameters) {
    parameters.open = desktop.matches;
    desktop.addEventListener("change", () => {
      parameters.open = desktop.matches && !!document.getElementById("route-choices")?.hidden;
    });
  }
  const planner = document.querySelector<HTMLElement>(".route-panel");
  if (planner) {
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--sheet-height", `${planner.offsetHeight}px`);
    }).observe(planner);
  }
  document.querySelector(".sheet-toggle")?.addEventListener("click", event => {
    const button = event.currentTarget as HTMLButtonElement;
    const collapsed = document.querySelector(".route-panel")?.classList.toggle("is-collapsed");
    button.setAttribute("aria-expanded", String(!collapsed));
    button.textContent = collapsed ? "Open planner" : "Minimize planner";
  });
  routeForm?.addEventListener("invalid", event => {
    const field = event.target as HTMLElement;
    let parent = field.parentElement;
    while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
  }, true);

  const applyPreset = (values: Record<string, number>) => {
    for (const [id, value] of Object.entries(values)) {
      const input = document.getElementById(id) as HTMLInputElement | null;
      if (input) input.value = String(value);
    }
  };
  getSelect("launch-vehicle")?.addEventListener("change", () => {
    const model = ROCKET_MODELS.find(model => model.id === getSelect("launch-vehicle")?.value);
    if (!model) return;
    const parameters = model.parameters;
    setText("vehicle-summary", model.name);
    applyPreset({
      "stage1-propellant": parameters.stage1.propellantMassKilograms,
      "stage1-dry-mass": parameters.stage1.dryMassKilograms,
      "stage2-propellant": parameters.stage2.propellantMassKilograms,
      "stage2-dry-mass": parameters.stage2.dryMassKilograms,
      "fairing-mass": parameters.fairingMassKilograms,
      "reference-area": parameters.referenceAreaSquareMeters,
      "drag-coefficient": parameters.dragCoefficient,
      "max-acceleration": parameters.maximumProperAccelerationG,
      "max-dynamic-pressure": parameters.maximumDynamicPressurePascals / 1000,
      "integration-step": parameters.integrationTimeStepSeconds,
      "stage1-thrust": parameters.stage1.thrustSeaLevelNewtons / 1000,
      "stage1-isp": parameters.stage1.specificImpulseSeaLevelSeconds,
      "stage2-thrust": parameters.stage2.thrustVacuumNewtons / 1000,
      "stage2-isp": parameters.stage2.specificImpulseVacuumSeconds
    });
    if (ascentLoadProfile) ascentLoadProfile.value = "custom";
  });
  getSelect("transfer-vehicle")?.addEventListener("change", () => {
    const parameters = SPACECRAFT_MODELS.find(model => model.id === getSelect("transfer-vehicle")?.value)?.parameters;
    if (!parameters) return;
    applyPreset({ "transfer-propellant": parameters.propellantMassKilograms, "transfer-thrust": parameters.thrustNewtons / 1000, "transfer-isp": parameters.specificImpulseSeconds, "transfer-max-acceleration": parameters.maximumProperAccelerationG, "transfer-integration-step": parameters.integrationTimeStepSeconds });
  });

  ascentLoadProfile?.addEventListener("change", () => {
    if (!maximumAccelerationInput) return;
    if (ascentLoadProfile.value === "standard") {
      maximumAccelerationInput.value =
        DEFAULT_FALCON_9_PARAMETERS.maximumProperAccelerationG.toString();
    } else if (ascentLoadProfile.value === "reduced-load") {
      maximumAccelerationInput.value =
        REDUCED_LOAD_ACCELERATION_CAP_G.toString();
    }
  });

  maximumAccelerationInput?.addEventListener("input", () => {
    if (ascentLoadProfile) ascentLoadProfile.value = "custom";
  });

  routeForm?.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.name === "rendezvousProfileMode") return;
    invalidateLaunchPlan(viewer);
  });

  targetSelect?.addEventListener("change", () => {
    updateDestinationUI();
  });

  launchSiteSelect?.addEventListener("change", () => {
    setSelectedMarker(launchMarkers, getSelectedLaunchSite().id);
    focusDeparture(viewer);
  });

  routeForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    launchProfileRankings = null;
    clearSelectedLaunch(viewer);
    hideLaunchPlanningPanels();
    setPlannerNotice("");
    void refreshLaunchSuggestions(viewer);
  });

  autoLaunchWindow?.addEventListener("change", (event) => {
    const input = event.currentTarget as HTMLInputElement;
    if (launchTime) launchTime.disabled = input.checked;
    const field = document.querySelector<HTMLElement>(".manual-departure");
    if (field) field.hidden = input.checked;
  });

  profileModeSelector?.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.name !== "rendezvousProfileMode") return;

    const mode = isRendezvousProfileMode(input.value) ? input.value : "balanced";
    const cachedRankings = launchProfileRankings?.[mode];
    clearSelectedLaunch(viewer);
    if (
      readRouteType() === "earth-to-orbit" &&
      readAutoLaunchWindow() &&
      cachedRankings &&
      cachedRankings.length > 0
    ) {
      showCachedLaunchProfileRankings(viewer, cachedRankings);
      return;
    }

    if (readRouteType() === "earth-to-orbit") {
      hideLaunchPlanningPanels();
      void refreshLaunchSuggestions(viewer);
    }
  });

  document.getElementById("launch-window-list")?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-launch-time]");
    if (!button) return;

    selectLaunchWindow(viewer, button);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-cesium-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.cesiumAction;

      if (action === "focus-departure") focusDeparture(viewer);
      if (action === "focus-destination") {
        if (getSelect("target")?.value === "iss") focusIss(viewer);
        else focusMoon(viewer);
      }
      button.closest("details")?.removeAttribute("open");
      if (action === "focus-earth") {
        focusEarth(viewer);
      }

      if (action === "focus-moon") {
        focusMoon(viewer);
      }

      if (action === "focus-iss") {
        focusIss(viewer);
      }

    });
  });
  document.getElementById("journey-stages")?.addEventListener("click", event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-leg-id]");
    const leg = activeRoute?.legs.find(leg => leg.id === button?.dataset.legId);
    if (!leg || !activeRoute) return;
    releaseFocus(viewer);
    applyCislunarZoomLimits(viewer);
    const points = getLegPositions(viewer, activeRoute, leg.trajectory);
    if (points.length) viewer.camera.flyToBoundingSphere(BoundingSphere.fromPoints(points), { duration: 1.1, offset: new HeadingPitchRange(0, -Math.PI / 3, 0) });
    document.querySelectorAll<HTMLButtonElement>("[data-leg-id]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
  });
  const updateLayers = () => {
    const sites = (document.getElementById("layer-sites") as HTMLInputElement).checked;
    const tracks = (document.getElementById("layer-tracks") as HTMLInputElement).checked;
    for (const entity of viewer.entities.values) {
      if (entity.id.startsWith("launch-site-")) entity.show = sites;
      if (entity.id.startsWith(ISS_PAST_TRAIL_ENTITY_PREFIX) || entity.id.startsWith(ISS_FUTURE_TRAIL_ENTITY_PREFIX) || entity.id === ISS_TRAVELED_TRAIL_ENTITY_ID || entity.id.startsWith(TARGET_ORBIT_ENTITY_PREFIX)) entity.show = tracks;
    }
  };
  let layersDirty = true;
  viewer.entities.collectionChanged.addEventListener(() => { layersDirty = true; });
  viewer.scene.preRender.addEventListener(() => {
    if (!layersDirty) return;
    updateLayers();
    layersDirty = false;
  });
  document.querySelectorAll("[id^=layer-]").forEach(input => input.addEventListener("change", () => { updateLayers(); viewer.scene.requestRender(); }));

}

async function refreshLaunchSuggestions(_viewer: Viewer): Promise<void> {
  const refreshSequence = ++routeRefreshSequence;
  setCalculateButtonLoading(true);
  hideLaunchPlanningPanels();

  try {
    await waitForLoadingIndicatorPaint();

    if (refreshSequence !== routeRefreshSequence) {
      return;
    }

    const route = await getConfiguredRoute();

    if (refreshSequence !== routeRefreshSequence) {
      return;
    }

    setRendezvousProfileSelectorVisible(route.routeType === "earth-to-orbit");
    candidateRoute = route;
    updateLaunchWindowOutput(route);
    if (route.launchSummary?.success === false || route.planningFailure) {
      setPlannerNotice(route.planningFailure?.message ?? route.launchSummary?.warning ?? "No route found. Try a lower spacecraft mass or a different launch time.", true);
      return;
    }
    if (!readAutoLaunchWindow() || route.routeType === "earth-to-moon") {
      renderLaunchWindowButtons([{ id: route.id, departureTimeIso: route.departureTimeIso, launchAzimuthDegrees: 0, planeAlignmentErrorDegrees: 0, opportunity: "ascending-plane", profile: null }]);
    }
    if (readAutoLaunchWindow() && !route.launchWindows.some(window => window.profile !== null)) {
      setPlannerNotice("No feasible journeys were found in the next 72 hours. Try another launch site or revise the mission parameters.", true);
      return;
    }
    setPlannerNotice(route.routeType === "earth-to-moon" ? "Concept preview ready. Select it to explore the illustrative arc." : "");
    const choices = document.getElementById("route-choices");
    if (choices) {
      const parameters = document.querySelector<HTMLDetailsElement>("#trip-options");
      if (parameters) parameters.open = false;
      choices.hidden = false;
      choices.scrollIntoView({ block: "nearest" });
    }

  } catch (error) {
    if (refreshSequence !== routeRefreshSequence) {
      return;
    }

    console.error("Unable to calculate launch opportunities.", error);
    showLaunchWindowErrorState();
    setPlannerNotice(error instanceof Error ? error.message : "Unable to find routes. Check the inputs and try again.", true);
  } finally {
    if (refreshSequence === routeRefreshSequence) {
      setCalculateButtonLoading(false);
    }
  }
}

function selectLaunchWindow(viewer: Viewer, button: HTMLButtonElement): void {
  const departureTimeIso = button.dataset.launchTime;
  if (!departureTimeIso) return;

  selectedLaunchWindowIso = departureTimeIso;
  setSelectedLaunchWindowButton(button);
  if (candidateRoute?.departureTimeIso === departureTimeIso && candidateRoute.rendezvousProfileMode === readRendezvousProfileMode()) {
    presentRoute(viewer, candidateRoute);
  } else {
    void refreshSelectedLaunch(viewer, departureTimeIso);
  }
}

async function refreshSelectedLaunch(viewer: Viewer, departureTimeIso: string): Promise<void> {
  const refreshSequence = ++routeRefreshSequence;
  updateNavigator({ type: "invalidate" });
  setPlannerNotice("");
  setCalculateButtonLoading(true);
  hideRouteOutput();
  activeRoute = null;
  removeRouteEntities(viewer);


  try {
    await waitForLoadingIndicatorPaint();
    if (refreshSequence !== routeRefreshSequence) return;
    const route = await getConfiguredRoute({
      departureTimeIso,
      autoSelectLaunchWindow: false
    });

    if (
      refreshSequence !== routeRefreshSequence ||
      selectedLaunchWindowIso !== departureTimeIso
    ) {
      return;
    }

    presentRoute(viewer, route);
  } catch (error) {
    if (refreshSequence !== routeRefreshSequence) {
      return;
    }

    selectedLaunchWindowIso = null;
    setSelectedLaunchWindowButton(null);
    console.error("Unable to calculate the selected launch profile.", error);
    setPlannerNotice(error instanceof Error ? error.message : "Unable to calculate this journey. Select another route or edit the trip.", true);
  } finally {
    if (refreshSequence === routeRefreshSequence) {
      setCalculateButtonLoading(false);
    }
  }
}

function presentRoute(viewer: Viewer, route: RouteResult): void {
  activeRoute = route;
  updateRouteOutput(route);
  showRouteOutput();

  if (route.launchSummary?.success === false || route.planningFailure !== null) {
    updateNavigator({ type: "invalidate" });
    setPlannerNotice(route.planningFailure?.message ?? route.launchSummary?.warning ?? "This journey could not be completed. Edit the trip and try again.", true);

    if (route.planningFailure !== null) {
      drawRoute(viewer, route);
    }
    return;
  }

  drawRoute(viewer, route);

  updateJourney(route);
  updateNavigator({ type: "select" });
  setPlannerNotice("");
}

function getConfiguredRoute(
  overrides: { departureTimeIso?: string; autoSelectLaunchWindow?: boolean } = {}
): Promise<RouteResult> {
  const destinationId = getSelect("target")?.value ?? "iss";
  getDestinationSolver(destinationId);
  if (getDestination(destinationId)?.status === "calculated" && !isVehicleCompatible(destinationId, getSelect("launch-vehicle")?.value ?? "", getSelect("transfer-vehicle")?.value ?? "")) {
    throw new Error("The selected rocket and spacecraft do not support this destination.");
  }
  return getRouteInWorker({
    routeType: readRouteType(),
    launchSiteId: getSelectedLaunchSite().id,
    targetId: readTargetId(),
    departureTimeIso: overrides.departureTimeIso ?? readLaunchTime(),
    autoSelectLaunchWindow: overrides.autoSelectLaunchWindow ?? readAutoLaunchWindow(),
    rendezvousProfileMode: readRendezvousProfileMode(),
    launchParameters: readLaunchParameters(),
    transferVehicleParameters: readTransferVehicleParameters()
  });
}

function invalidateLaunchPlan(viewer: Viewer): void {
  candidateRoute = null;
  setPlannerNotice("");
  launchProfileRankings = null;
  setCalculateButtonLoading(false);
  clearSelectedLaunch(viewer);
  hideLaunchPlanningPanels();
}

function clearSelectedLaunch(viewer: Viewer): void {
  updateNavigator({ type: "invalidate" });
  selectedLaunchWindowIso = null;
  routeRefreshSequence += 1;
  activeRoute = null;
  setSelectedLaunchWindowButton(null);
  hideRouteOutput();
  removeRouteEntities(viewer);

}

function hideLaunchPlanningPanels(): void {
  const choices = document.getElementById("route-choices");
  if (choices) choices.hidden = true;
  setRendezvousProfileSelectorVisible(false);
  hideLaunchWindows();
}

function setRendezvousProfileSelectorVisible(visible: boolean): void {
  const selector = document.getElementById("rendezvous-profile-mode");
  if (selector) selector.hidden = !visible;
}

function setCalculateButtonLoading(isLoading: boolean): void {
  const button = document.querySelector<HTMLButtonElement>(".calculate-button");
  const label = button?.querySelector<HTMLElement>(".calculate-button-label");
  if (!button || !label) return;

  const status = getDestination(getSelect("target")?.value ?? "iss")?.status;
  button.disabled = isLoading || status === "unavailable";
  label.textContent = isLoading ? "Computing…" : status === "unavailable" ? "Not implemented yet" : status === "conceptual" ? "Show concept preview" : "Compute trajectories";

  if (isLoading) {
    button.setAttribute("aria-busy", "true");
  } else {
    button.removeAttribute("aria-busy");
  }
}

function waitForLoadingIndicatorPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function drawRoute(viewer: Viewer, route: RouteResult): void {
  removeRouteEntities(viewer);

  if (route.launchSummary?.success === false) {
    return;
  }

  if (route.targetTrajectory.length > 1) {
    drawIssRendezvousTrajectory(viewer, route);
  }

  route.legs.forEach((leg, index) => {
    if (route.routeType === "earth-to-orbit" && leg.type === "launch-ascent") {
      drawLaunchAscent(
        viewer,
        index,
        leg.name,
        `${leg.model.name}. ${leg.assumptions.map((item) => item.consequence).join(" ")}`,
        leg.trajectory
      );
      return;
    }

    const positions = getLegPositions(viewer, route, leg.trajectory);

    if (positions.length < 2) {
      return;
    }

    if (route.routeType === "earth-to-orbit" && leg.type === "parking-orbit-coast") {
      drawParkingOrbitPhasingCoast(
        viewer,
        index,
        leg.name,
        `${leg.model.name}. ${leg.assumptions.map((item) => item.consequence).join(" ")}`,
        positions
      );
      return;
    }

    if (route.routeType === "earth-to-orbit" && leg.type === "transfer") {
      drawTransferCoast(
        viewer,
        index,
        leg.name,
        `${leg.model.name}. ${leg.assumptions.map((item) => item.consequence).join(" ")}`,
        positions,
        false
      );
      return;
    }

    if (route.routeType === "earth-to-orbit" && leg.type === "orbit-insertion") {
      drawTransferCoast(
        viewer,
        index,
        leg.name,
        `${leg.model.name}. ${leg.assumptions.map((item) => item.consequence).join(" ")}`,
        positions,
        true
      );
      return;
    }

    viewer.entities.add({
      id: `${ROUTE_ENTITY_PREFIX}${index}`,
      name: leg.name,
      description: `${leg.model.name}. ${leg.assumptions.map((item) => item.consequence).join(" ")}`,
      polyline: {
        positions,
        width: 4,
        material:
          route.routeType === "earth-to-moon"
            ? Color.fromCssColorString("#9ffcff").withAlpha(0.9)
            : TRANSFER_COAST_COLOR.withAlpha(0.94)
      }
    });
  });

  if (route.targetSnapshot) {
    const snapshot = route.targetSnapshot;
    viewer.entities.add({
      id: TARGET_ENTITY_ID,
      name: snapshot.name,
      description: `${snapshot.dataSource}. State epoch: ${formatDateTimeUtc(snapshot.state.timestampIso)}.`,
      position: statePositionToFixedCartesian(snapshot.state),
      point: {
        color: Color.fromCssColorString("#58d7ff"),
        outlineColor: Color.WHITE,
        outlineWidth: 2,
        pixelSize: 11
      },
      label: {
        text: "ISS • TRANSFER",
        fillColor: Color.WHITE,
        font: "500 14px Inter Variable, sans-serif",
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, -18),
        scaleByDistance: new NearFarScalar(100_000, 1.05, 24_000_000, 0.78),
        distanceDisplayCondition: new DistanceDisplayCondition(0, 28_000_000),
        style: LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: VerticalOrigin.BOTTOM
      }
    });
  }

  viewer.scene.requestRender();
}

function drawLaunchAscent(
  viewer: Viewer,
  legIndex: number,
  legName: string,
  description: string,
  trajectory: TrajectoryPoint[]
): void {
  if (trajectory.length < 2) {
    return;
  }

  viewer.entities.add({
    id: `${ROUTE_ENTITY_PREFIX}${legIndex}-powered-ascent`,
    name: `${legName} — powered ascent and orbital insertion`,
    description,
    polyline: {
      positions: trajectory.map(statePositionToFixedCartesian),
      width: MISSION_PATH_WIDTH,
      material: new PolylineGlowMaterialProperty({
        color: POWERED_ASCENT_COLOR.withAlpha(MISSION_PATH_ALPHA),
        glowPower: MISSION_PATH_GLOW_POWER,
        taperPower: 0.12
      })
    }
  });
}

function drawParkingOrbitPhasingCoast(
  viewer: Viewer,
  legIndex: number,
  legName: string,
  description: string,
  positions: Cartesian3[]
): void {
  viewer.entities.add({
    id: `${ROUTE_ENTITY_PREFIX}${legIndex}-parking-orbit-phasing-coast`,
    name: legName,
    description,
    polyline: {
      positions,
      width: MISSION_PATH_WIDTH,
      material: new PolylineGlowMaterialProperty({
        color: PARKING_ORBIT_COAST_COLOR.withAlpha(MISSION_PATH_ALPHA),
        glowPower: MISSION_PATH_GLOW_POWER,
        taperPower: 1
      })
    }
  });

  addDirectionalChevrons(viewer, positions, {
    entityPrefix: `${ROUTE_ENTITY_PREFIX}${legIndex}-parking-orbit-chevron-`,
    name: "Parking-orbit coast direction",
    color: PARKING_ORBIT_COAST_COLOR
  });
}

function drawTransferCoast(
  viewer: Viewer,
  legIndex: number,
  legName: string,
  description: string,
  positions: Cartesian3[],
  markRendezvousAtEnd: boolean
): void {
  viewer.entities.add({
    id: `${ROUTE_ENTITY_PREFIX}${legIndex}-transfer-coast`,
    name: legName,
    description,
    polyline: {
      positions,
      width: MISSION_PATH_WIDTH,
      material: new PolylineGlowMaterialProperty({
        color: TRANSFER_COAST_COLOR.withAlpha(MISSION_PATH_ALPHA),
        glowPower: MISSION_PATH_GLOW_POWER,
        taperPower: 1
      })
    }
  });

  addDirectionalChevrons(viewer, positions, {
    entityPrefix: `${ROUTE_ENTITY_PREFIX}${legIndex}-transfer-chevron-`,
    name: `${legName} direction`,
    color: TRANSFER_COAST_COLOR
  });

  const rendezvousPosition = markRendezvousAtEnd ? positions.at(-1) : null;
  if (rendezvousPosition) {
    addRendezvousMarker(viewer, rendezvousPosition);
  }
}

function addRendezvousMarker(viewer: Viewer, position: Cartesian3): void {
  viewer.entities.add({
    id: `${ROUTE_ENTITY_PREFIX}iss-rendezvous-marker`,
    name: "Modeled ISS intercept point",
    description:
      "Mathematical position-and-velocity match at the end of the finite velocity-matching burn. A real rendezvous would target a safe stand-off point before proximity operations and docking.",
    position,
    point: {
      color: ISS_RENDEZVOUS_MARKER_COLOR,
      outlineColor: Color.WHITE,
      outlineWidth: 2,
      pixelSize: 13,
      disableDepthTestDistance: Number.POSITIVE_INFINITY
    },
    label: {
      text: "ISS • MODELED INTERCEPT",
      fillColor: ISS_RENDEZVOUS_MARKER_COLOR,
      font: "500 14px Inter Variable, sans-serif",
      outlineColor: Color.BLACK,
      outlineWidth: 2,
      pixelOffset: new Cartesian2(18, 0),
      scaleByDistance: new NearFarScalar(100_000, 1.05, 24_000_000, 0.78),
      distanceDisplayCondition: new DistanceDisplayCondition(0, 28_000_000),
      horizontalOrigin: HorizontalOrigin.LEFT,
      style: LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: VerticalOrigin.CENTER
    }
  });
}

interface DirectionalChevronOptions {
  entityPrefix: string;
  name: string;
  color: Color;
}

function addDirectionalChevrons(
  viewer: Viewer,
  positions: Cartesian3[],
  options: DirectionalChevronOptions
): void {
  if (positions.length < 3) {
    return;
  }

  let accumulatedAngle = 0;
  let nextChevronAngle = ROUTE_CHEVRON_SPACING_RADIANS;
  let chevronIndex = 0;

  for (let index = 1; index < positions.length - 1; index += 1) {
    const previousAxis = normalizeCartesian(positions[index - 1]);
    const currentAxis = normalizeCartesian(positions[index]);
    accumulatedAngle += Math.acos(
      clamp(Cartesian3.dot(previousAxis, currentAxis), -1, 1)
    );

    if (accumulatedAngle < nextChevronAngle) {
      continue;
    }

    const center = positions[index];
    const radial = normalizeCartesian(center);
    const chord = subtractCartesian(positions[index + 1], positions[index - 1]);
    const tangentVector = subtractCartesian(
      chord,
      scaleCartesian(radial, Cartesian3.dot(chord, radial))
    );

    if (Cartesian3.magnitude(tangentVector) < 1e-6) {
      nextChevronAngle += ROUTE_CHEVRON_SPACING_RADIANS;
      continue;
    }

    const tangent = normalizeCartesian(tangentVector);
    const lateral = normalizeCartesian(Cartesian3.cross(radial, tangent, new Cartesian3()));
    const raisedCenter = addCartesian(
      center,
      scaleCartesian(radial, ROUTE_CHEVRON_LIFT_METERS)
    );
    const tip = addCartesian(
      raisedCenter,
      scaleCartesian(tangent, ROUTE_CHEVRON_HALF_LENGTH_METERS)
    );
    const rearCenter = subtractCartesian(
      raisedCenter,
      scaleCartesian(tangent, ROUTE_CHEVRON_HALF_LENGTH_METERS)
    );
    const rearLeft = addCartesian(
      rearCenter,
      scaleCartesian(lateral, ROUTE_CHEVRON_HALF_WIDTH_METERS)
    );
    const rearRight = subtractCartesian(
      rearCenter,
      scaleCartesian(lateral, ROUTE_CHEVRON_HALF_WIDTH_METERS)
    );

    viewer.entities.add({
      id: `${options.entityPrefix}${chevronIndex}`,
      name: options.name,
      polyline: {
        positions: [rearLeft, tip, rearRight],
        width: ROUTE_CHEVRON_WIDTH,
        material: new PolylineGlowMaterialProperty({
          color: options.color.withAlpha(0.96),
          glowPower: MISSION_PATH_GLOW_POWER,
          taperPower: 1
        })
      }
    });

    chevronIndex += 1;
    nextChevronAngle += ROUTE_CHEVRON_SPACING_RADIANS;
  }
}

function drawIssRendezvousTrajectory(viewer: Viewer, route: RouteResult): void {
  const rendezvousEnd = route.legs
    .find((leg) => leg.type === "orbit-insertion")
    ?.trajectory.at(-1) ?? route.legs
      .find((leg) => leg.type === "transfer")
      ?.trajectory.at(-1);
  if (!rendezvousEnd || route.targetTrajectory.length < 2) {
    return;
  }

  const rendezvousTimeMs = Date.parse(rendezvousEnd.timestampIso);
  if (!Number.isFinite(rendezvousTimeMs)) {
    return;
  }

  const rendezvousPosition = statePositionToFixedCartesian(rendezvousEnd);
  const beforeRendezvous = route.targetTrajectory
    .filter((state) => Date.parse(state.timestampIso) < rendezvousTimeMs)
    .map(statePositionToFixedCartesian);
  const afterRendezvous = route.targetTrajectory
    .filter((state) => Date.parse(state.timestampIso) > rendezvousTimeMs)
    .map(statePositionToFixedCartesian);
  const positions = [...beforeRendezvous, rendezvousPosition, ...afterRendezvous];
  const rendezvousProgress = beforeRendezvous.length / (positions.length - 1);

  addFadingIssTrail(viewer, positions, {
    entityPrefix: `${TARGET_ORBIT_ENTITY_PREFIX}rendezvous-path-`,
    name: `${route.targetName} rendezvous trajectory`,
    opacityAtProgress: (progress) =>
      getIssTransferPathOpacity(progress, rendezvousProgress),
    dashed: false,
    color: ISS_TRANSFER_PATH_COLOR,
    width: ISS_TRANSFER_PATH_WIDTH,
    segmentCount: ISS_TRAIL_SEGMENT_COUNT
  });
  addIssTransferTextureTicks(viewer, positions, rendezvousProgress);
}

function addIssTransferTextureTicks(
  viewer: Viewer,
  positions: Cartesian3[],
  rendezvousProgress: number
): void {
  let accumulatedAngle = 0;
  let nextTickAngle = ISS_TRANSFER_TICK_SPACING_RADIANS;
  let tickIndex = 0;

  for (let index = 1; index < positions.length - 1; index += 1) {
    const previousAxis = normalizeCartesian(positions[index - 1]);
    const currentAxis = normalizeCartesian(positions[index]);
    accumulatedAngle += Math.acos(
      clamp(Cartesian3.dot(previousAxis, currentAxis), -1, 1)
    );

    if (accumulatedAngle < nextTickAngle) {
      continue;
    }

    const center = positions[index];
    const radial = normalizeCartesian(center);
    const chord = subtractCartesian(positions[index + 1], positions[index - 1]);
    const tangentVector = subtractCartesian(
      chord,
      scaleCartesian(radial, Cartesian3.dot(chord, radial))
    );

    if (Cartesian3.magnitude(tangentVector) < 1e-6) {
      nextTickAngle += ISS_TRANSFER_TICK_SPACING_RADIANS;
      continue;
    }

    const tangent = normalizeCartesian(tangentVector);
    const lateral = normalizeCartesian(Cartesian3.cross(radial, tangent, new Cartesian3()));
    const raisedCenter = addCartesian(
      center,
      scaleCartesian(radial, ISS_TRANSFER_TICK_LIFT_METERS)
    );
    const tickOffset = scaleCartesian(lateral, ISS_TRANSFER_TICK_HALF_LENGTH_METERS);
    const progress = index / (positions.length - 1);
    const opacity =
      getIssTransferPathOpacity(progress, rendezvousProgress) *
      ISS_TRANSFER_TICK_ALPHA_FACTOR;

    if (opacity > 0.01) {
      viewer.entities.add({
        id: `${TARGET_ORBIT_ENTITY_PREFIX}texture-tick-${tickIndex}`,
        name: "ISS trajectory texture",
        polyline: {
          positions: [
            subtractCartesian(raisedCenter, tickOffset),
            addCartesian(raisedCenter, tickOffset)
          ],
          width: ISS_TRANSFER_TICK_WIDTH,
          material: ISS_TRANSFER_PATH_COLOR.withAlpha(opacity)
        }
      });
      tickIndex += 1;
    }

    nextTickAngle += ISS_TRANSFER_TICK_SPACING_RADIANS;
  }
}

function getIssTransferPathOpacity(progress: number, rendezvousProgress: number): number {
  const rendezvousDistance = Math.abs(progress - rendezvousProgress);
  const rendezvousEmphasis =
    1 -
    smoothStep(
      clamp(
        rendezvousDistance / ISS_TRANSFER_PATH_RENDEZVOUS_FADE_FRACTION,
        0,
        1
      )
    );
  const pathOpacity = lerp(
    ISS_TRANSFER_PATH_BASE_ALPHA,
    ISS_TRANSFER_PATH_RENDEZVOUS_ALPHA,
    rendezvousEmphasis
  );
  const fadeIn = smoothStep(
    clamp(progress / ISS_TRANSFER_PATH_EDGE_FADE_FRACTION, 0, 1)
  );
  const fadeOut = smoothStep(
    clamp((1 - progress) / ISS_TRANSFER_PATH_EDGE_FADE_FRACTION, 0, 1)
  );

  return pathOpacity * Math.min(fadeIn, fadeOut);
}

function updateRouteOutput(route: RouteResult): void {
  const target = route.targetSnapshot;
  const launch = route.launchSummary;
  const transfer = route.transferSummary;
  const isConceptualMoon = route.routeType === "earth-to-moon";
  const isStandaloneTransfer =
    !isConceptualMoon &&
    launch === null &&
    route.legs.some((leg) => leg.type === "transfer");
  const isFailedLaunch = launch?.success === false;
  const isPlanningFailure = route.planningFailure !== null;

  setRouteMetricGroupVisible("launch", launch !== null);
  setRouteMetricGroupVisible("transfer", transfer !== null);
  setRouteMetricGroupVisible("iss", target !== null);

  if (isConceptualMoon) {
    setText("departure-time-label", "Visualization epoch");
    setText("travel-time-label", "Conceptual visualization duration");
    setText("delta-v-label", "Delta-v");
    setText("route-distance-label", "Conceptual visualization arc length");
  } else if (isStandaloneTransfer) {
    setText("departure-time-label", "Transfer departure time");
    setText("travel-time-label", "Modeled transfer time (not docking)");
    setText("delta-v-label", "Modeled finite-burn transfer delta-v");
    setText("route-distance-label", "Modeled transfer path length");
  } else if (isFailedLaunch) {
    setText("departure-time-label", "Launch time");
    setText("travel-time-label", "Simulated ascent duration (route terminated)");
    setText("delta-v-label", "Ascent thrust delivered before termination");
    setText("route-distance-label", "Simulated ascent path length");
  } else if (isPlanningFailure) {
    setText("departure-time-label", "Launch time");
    setText("travel-time-label", "Modeled time to parking orbit (intercept unavailable)");
    setText("delta-v-label", "Ascent thrust delivered (no transfer found)");
    setText("route-distance-label", "Modeled ascent path length");
  } else {
    setText("departure-time-label", "Launch time");
    setText("travel-time-label", "Modeled launch-to-intercept time (not docking)");
    setText(
      "delta-v-label",
      "Modeled delta-v (ascent delivered + finite transfer burns)"
    );
    setText("route-distance-label", "Modeled route path length");
  }

  const targetEpochDescription = isFailedLaunch
    ? "launch epoch"
    : isPlanningFailure
      ? "parking-orbit insertion epoch"
      : "transfer-departure epoch";
  setText(
    "target-altitude-label",
    `ISS geodetic altitude at ${targetEpochDescription}`
  );
  setText("target-speed-label", `ISS speed at ${targetEpochDescription}`);

  const successfulLaunchStatus =
    "Parking orbit reached; J2 phasing and continuous finite-burn ISS intercept calculated";
  const routeStatus = isConceptualMoon
    ? "Conceptual Moon visualization; no flight trajectory or performance solution was calculated"
    : isStandaloneTransfer
      ? "Standalone finite-burn parking-orbit-to-ISS transfer calculated; launch ascent is not included"
      : isPlanningFailure
        ? route.planningFailure?.message ?? "Parking orbit reached, but no admissible ISS intercept was found"
      : launch?.success
        ? launch.warning
          ? `${successfulLaunchStatus}. Warning: ${launch.warning}`
          : successfulLaunchStatus
        : launch?.warning ?? "Launch inputs do not reach the requested parking-orbit bounds";

  setText("route-status", routeStatus);
  setText("departure-time", formatDateTimeUtc(route.departureTimeIso));
  const ascentDuration = route.legs.find((leg) => leg.type === "launch-ascent")?.metrics.durationSeconds;
  const phasingDuration = route.legs.find((leg) => leg.type === "parking-orbit-coast")?.metrics.durationSeconds;
  const transferDuration = route.legs.find((leg) => leg.type === "transfer")?.metrics.durationSeconds;
  const insertionDuration = route.legs.find((leg) => leg.type === "orbit-insertion")?.metrics.durationSeconds;
  setText(
    "estimated-travel-time",
    isConceptualMoon
      ? `${formatDuration(route.metrics.durationSeconds)} (fixed visualization parameter)`
      : ascentDuration !== undefined && phasingDuration !== undefined && transferDuration !== undefined && insertionDuration !== undefined
      ? `${formatDuration(route.metrics.durationSeconds)} (${formatDuration(
          ascentDuration
        )} ascent + ${formatDuration(phasingDuration)} phasing + ${formatDuration(
          transferDuration + insertionDuration
        )} finite-burn transfer)`
      : formatDuration(route.metrics.durationSeconds)
  );
  setText(
    "liftoff-margin",
    launch
      ? `${launch.initialThrustToWeightRatio.toFixed(3)} (${formatMass(
          launch.initialMassKilograms
        )} gross mass; must exceed 1.000)`
      : "Unavailable"
  );
  let deltaVText: string;
  if (isConceptualMoon) {
    deltaVText = "Not calculated — conceptual visualization only";
  } else if (route.metrics.totalModeledMetersPerSecond === null) {
    deltaVText = "Unavailable for this model";
  } else if (isStandaloneTransfer) {
    deltaVText = `${route.metrics.totalModeledMetersPerSecond.toFixed(
      1
    )} m/s finite-burn thrust delivered`;
  } else if (isFailedLaunch) {
    deltaVText = `${route.metrics.totalModeledMetersPerSecond.toFixed(
      1
    )} m/s ascent thrust delivered; no transfer was generated`;
  } else if (isPlanningFailure) {
    deltaVText = `${route.metrics.totalModeledMetersPerSecond.toFixed(
      1
    )} m/s ascent thrust delivered; no admissible transfer was found`;
  } else {
    deltaVText = `${route.metrics.totalModeledMetersPerSecond.toFixed(1)} m/s total (${formatDeltaVContribution(
      route.metrics.ascentDeliveredMetersPerSecond
    )} ascent delivered + ${formatDeltaVContribution(
      route.metrics.finiteBurnDeliveredMetersPerSecond
    )} finite transfer burns)`;
  }
  setText(
    "delta-v",
    deltaVText
  );
  setText(
    "route-distance",
    isConceptualMoon
      ? `${formatDistance(route.metrics.distanceMeters)} (visualization geometry only)`
      : formatDistance(route.metrics.distanceMeters)
  );
  setText(
    "launch-result",
    launch
      ? !launch.liftoffCapable
        ? "No liftoff; thrust is less than vehicle weight"
        : `${launch.success ? "Parking-orbit target reached" : "Orbit target not reached"}; ${formatDuration(
            launch.stage1BurnTimeSeconds + launch.stage2BurnTimeSeconds
          )} powered; staging at T+${formatDuration(launch.stagingTimeSeconds)}`
      : "Unavailable"
  );
  setText(
    "insertion-orbit",
    launch?.success
      ? `${formatKilometers(launch.achievedPerigeeAltitudeMeters)} × ${formatKilometers(
          launch.achievedApogeeAltitudeMeters
        )}, ${launch.achievedInclinationDegrees.toFixed(2)}° inclination, ${launch.achievedPlaneAlignmentErrorDegrees.toFixed(2)}° commanded-plane error`
      : "Not reached"
  );
  setText(
    "propellant-use",
    launch
      ? `${formatMass(launch.totalPropellantCapacityKilograms)} / ${formatMass(
          launch.propellantConsumedKilograms
        )} / ${formatMass(
          launch.propellantRemainingKilograms
        )}`
      : "Unavailable"
  );
  setText(
    "ascent-environment",
    launch?.liftoffCapable
      ? `${formatAccelerationSummary(launch)} / ${(
          launch.peakDynamicPressurePascals / 1_000
        ).toFixed(1)} kPa${launch.dynamicPressureTargetExceeded ? " (throttle target exceeded)" : ""} / Mach ${launch.peakMach.toFixed(1)}`
      : launch
        ? "Not applicable — no liftoff"
        : "Unavailable"
  );
  setText(
    "transfer-propellant-use",
    transfer
      ? `${formatMass(transfer.initialMassKilograms)} / ${formatMass(
          transfer.propellantConsumedKilograms
        )} / ${formatMass(transfer.propellantRemainingKilograms)}`
      : "Unavailable"
  );
  setText(
    "transfer-burns",
    transfer
      ? `${formatDuration(transfer.departureBurnDurationSeconds)} / ${formatDuration(
          transfer.arrivalBurnDurationSeconds
        )} / ${transfer.peakProperAccelerationG.toFixed(3)} g (cap ${transfer.accelerationLimitG.toFixed(3)} g; boundary error ${transfer.boundaryVelocityErrorMetersPerSecond.toFixed(3)} m/s)`
      : "Unavailable"
  );
  setText(
    "target-altitude",
    target ? `${(target.altitudeMeters / 1_000).toFixed(1)} km geodetic` : "Unavailable"
  );
  setText(
    "target-speed",
    target ? `${(target.speedMetersPerSecond / 1_000).toFixed(3)} km/s` : "Unavailable"
  );
  setText(
    "target-data-age",
    target
      ? `${formatDateTimeUtc(target.dataEpochIso)} (${formatDataAge(
          target.dataAgeSeconds
        )} from modeled state epoch)`
      : "Unavailable"
  );
  const modelSequence = route.legs
    .map((leg) => leg.model.name)
    .filter((name, index, names) => index === 0 || name !== names[index - 1]);
  setText("model-type", modelSequence.length > 0 ? modelSequence.join(" → ") : "Unavailable");
  setText(
    "assumption-level",
    isConceptualMoon
      ? "Conceptual visualization only; duration and path geometry are illustrative"
      : isStandaloneTransfer
        ? "Finite-burn parking-orbit transfer only; launch ascent, proximity operations, and docking excluded"
        : isFailedLaunch
          ? "Numerical 3-DOF ascent terminated before the requested parking-orbit bounds; no phasing or ISS transfer generated"
          : isPlanningFailure
            ? "Numerical 3-DOF ascent reached parking orbit; bounded periapsis-screened search found no Lambert intercept"
          : "Numerical 3-DOF ascent, J2 parking coast, finite spacecraft burns, and Lambert coast; proximity operations and docking excluded"
  );
  const launchTimeInput = document.getElementById("launch-time") as HTMLInputElement | null;
  if (launchTimeInput && readAutoLaunchWindow()) {
    launchTimeInput.value = route.departureTimeIso.slice(0, 19);
    launchTimeInput.disabled = true;
  }
}

function removeRouteEntities(viewer: Viewer): void {
  for (const entity of [...viewer.entities.values]) {
    if (
      entity.id.startsWith(ROUTE_ENTITY_PREFIX) ||
      entity.id.startsWith(TARGET_ORBIT_ENTITY_PREFIX) ||
      entity.id === TARGET_ENTITY_ID
    ) {
      viewer.entities.remove(entity);
    }
  }

  viewer.scene.requestRender();
}

function setSelectedMarker(markers: Map<string, Entity>, selectedSiteId: string): void {
  for (const [siteId, marker] of markers) {
    const selected = siteId === selectedSiteId;

    if (marker.point) {
      marker.point.pixelSize = new ConstantProperty(selected ? 14 : 8);
      marker.point.color = new ConstantProperty(
        selected ? Color.fromCssColorString("#f6b24a") : Color.fromCssColorString("#58d7ff").withAlpha(0.82)
      );
    }

    if (marker.label) {
      marker.label.show = new ConstantProperty(selected);
    }
  }
}

async function initializeIssTracker(viewer: Viewer): Promise<void> {
  const focusButton = document.querySelector<HTMLButtonElement>(
    '[data-cesium-action="focus-iss"]'
  );
  let orbitalDataEpoch: Date | null = null;
  let orbitalDataLoadAttempted = false;
  let estimateAvailable = false;
  let trajectoryUpdateInProgress = false;

  if (focusButton) {
    focusButton.disabled = true;
  }

  const updateStatus = (): void => {
    const now = JulianDate.toDate(viewer.clock.currentTime);
    setText("scene-time", now.toISOString().slice(0, 19).replace("T", " "));
    const position = estimateAvailable && liveIssEntity?.position?.getValue(viewer.clock.currentTime);
    const location = position ? viewer.scene.globe.ellipsoid.cartesianToCartographic(position) : undefined;
    setText("iss-lat", location ? `${CesiumMath.toDegrees(location.latitude).toFixed(2)}°` : "—");
    setText("iss-lon", location ? `${CesiumMath.toDegrees(location.longitude).toFixed(2)}°` : "—");
    setText("iss-alt", location ? `${(location.height / 1000).toFixed(1)} km` : "—");
    setText(
      "iss-model-time",
      estimateAvailable
        ? formatDateTimeUtc(now)
        : orbitalDataLoadAttempted
          ? "Estimate unavailable"
          : "Loading estimate…"
    );
    setText(
      "iss-source-status",
      orbitalDataEpoch
        ? `CelesTrak OMM snapshot · element epoch ${formatDateTimeUtc(
            orbitalDataEpoch
          )} · ${formatDataAge((now.getTime() - orbitalDataEpoch.getTime()) / 1_000)} old`
        : orbitalDataLoadAttempted
          ? "CelesTrak OMM snapshot unavailable"
          : "Loading CelesTrak OMM snapshot…"
    );
    setText("iss-data-summary", orbitalDataEpoch
      ? `Snapshot ${formatDataAge(Math.abs(now.getTime() - orbitalDataEpoch.getTime()) / 1000)} old${Math.abs(now.getTime() - orbitalDataEpoch.getTime()) > 72 * 3600 * 1000 ? " · Older than 72 hours" : ""}`
      : orbitalDataLoadAttempted ? "Orbital data unavailable" : "Loading orbital data…");
    updateIssTraveledTrail(viewer);
  };

  const updateNetworkStatus = (): void => {
    const status = document.getElementById("iss-network-status");
    if (!status) {
      return;
    }

    const isOnline = navigator.onLine;
    status.dataset.networkState = isOnline ? "online" : "offline";
    status.textContent = isOnline
      ? "Online · source remains a snapshot"
      : estimateAvailable
        ? "Offline · using loaded snapshot"
        : orbitalDataLoadAttempted
          ? "Offline · snapshot unavailable"
          : "Offline · loading snapshot";
  };

  const updateTrajectory = async (): Promise<void> => {
    if (trajectoryUpdateInProgress) {
      return;
    }

    trajectoryUpdateInProgress = true;
    if (!estimateAvailable) {
      orbitalDataLoadAttempted = false;
      updateStatus();
      updateNetworkStatus();
    }
    try {
      const omm = await loadIssOmm();
      const now = new Date();
      const past = sampleIssOrbit(
        omm,
        new Date(now.getTime() - ISS_TRACKING_WINDOW_SECONDS * 1_000),
        ISS_TRACKING_WINDOW_SECONDS,
        ISS_TRACKING_SAMPLE_COUNT
      );
      const future = sampleIssOrbit(
        omm,
        now,
        ISS_TRACKING_WINDOW_SECONDS,
        ISS_TRACKING_SAMPLE_COUNT
      );

      drawIssTracker(viewer, past, future);
      orbitalDataEpoch = getIssOmmEpoch(omm);
      orbitalDataLoadAttempted = true;
      estimateAvailable = true;
      updateStatus();
      updateNetworkStatus();
      if (focusButton) {
        focusButton.disabled = false;
      }
      const destinationFocus = document.querySelector<HTMLButtonElement>('[data-cesium-action="focus-destination"]');
      if (destinationFocus && getSelect("target")?.value === "iss") destinationFocus.disabled = false;
    } catch (error) {
      orbitalDataLoadAttempted = true;
      console.error("Unable to update the modeled ISS position.", error);
      updateStatus();
      updateNetworkStatus();
    } finally {
      trajectoryUpdateInProgress = false;
    }
  };

  updateStatus();
  updateNetworkStatus();
  window.addEventListener("online", updateNetworkStatus);
  window.addEventListener("offline", updateNetworkStatus);
  window.setInterval(updateStatus, ISS_STATUS_REFRESH_INTERVAL_MS);

  await updateTrajectory();
  window.setInterval(() => void updateTrajectory(), ISS_TRACKING_REFRESH_INTERVAL_MS);
  window.setInterval(() => {
    if (!issModelVisible) {
      viewer.scene.requestRender();
    }
  }, ISS_PULSE_RENDER_INTERVAL_MS);
}

function drawIssTracker(
  viewer: Viewer,
  past: TrajectoryPoint[],
  future: TrajectoryPoint[]
): void {
  removeIssTrackerEntities(viewer);

  const pastPositions = past.map(statePositionToFixedCartesian);
  const futurePositions = future.map(statePositionToFixedCartesian);

  addFadingIssTrail(viewer, pastPositions, {
    entityPrefix: ISS_PAST_TRAIL_ENTITY_PREFIX,
    name: "ISS modeled previous 30 minutes",
    opacityAtStart: 0,
    opacityAtEnd: 1,
    dashed: false
  });
  addFadingIssTrail(viewer, futurePositions, {
    entityPrefix: ISS_FUTURE_TRAIL_ENTITY_PREFIX,
    name: "ISS projected next 30 minutes",
    opacityAtStart: 1,
    opacityAtEnd: 0,
    dashed: true
  });

  issFutureTrailSamples = future.map((state, index) => ({
    timestampMilliseconds: new Date(state.timestampIso).getTime(),
    position: futurePositions[index]
  }));
  const futureStart = futurePositions[0];
  if (futureStart) {
    viewer.entities.add({
      id: ISS_TRAVELED_TRAIL_ENTITY_ID,
      name: "ISS modeled traveled path since the latest window refresh",
      polyline: {
        positions: [futureStart, futureStart],
        width: ISS_TRAIL_WIDTH,
        material: Color.WHITE,
        show: false
      }
    });
  }

  const sampledPosition = new SampledPositionProperty();
  for (const state of [...past, ...future.slice(1)]) {
    sampledPosition.addSample(
      JulianDate.fromIso8601(state.timestampIso),
      statePositionToFixedCartesian(state)
    );
  }

  const existingIssEntity = viewer.entities.getById(ISS_LIVE_ENTITY_ID);
  if (existingIssEntity) {
    // Preserve the Entity object so Cesium's native trackedEntity camera remains
    // attached while the ±30-minute sampled window is refreshed.
    existingIssEntity.position = sampledPosition;
    existingIssEntity.orientation = new VelocityOrientationProperty(sampledPosition);
    liveIssEntity = existingIssEntity;
    setIssPresentation(viewer, activeFocusMode === "iss");
  } else {
    liveIssEntity = viewer.entities.add({
      id: ISS_LIVE_ENTITY_ID,
      name: "International Space Station — modeled SGP4 position",
      description:
        "Current estimated ISS position propagated from the bundled CelesTrak OMM. Model credit: NASA VTAD.",
      position: sampledPosition,
      orientation: new VelocityOrientationProperty(sampledPosition),
      viewFrom: getIssInitialViewOffset(),
      model: {
        uri: ISS_MODEL_URL,
        scale: 1,
        show: activeFocusMode === "iss",
        silhouetteColor: Color.WHITE.withAlpha(0.42),
        silhouetteSize: 1
      },
      point: {
        color: Color.WHITE,
        outlineColor: Color.fromCssColorString("#041018"),
        outlineWidth: 2,
        pixelSize: new CallbackProperty(getIssPulsePixelSize, false),
        show: activeFocusMode !== "iss"
      },
      label: {
        text: "ISS • ESTIMATED",
        fillColor: Color.WHITE,
        font: "500 14px Inter Variable, sans-serif",
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        pixelOffset: new Cartesian2(0, -34),
        scaleByDistance: new NearFarScalar(100_000, 1.12, 28_000_000, 0.8),
        distanceDisplayCondition: new DistanceDisplayCondition(0, 32_000_000),
        style: LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: VerticalOrigin.BOTTOM
      }
    });
  }

  viewer.scene.requestRender();
}

interface IssTrailOptions {
  entityPrefix: string;
  name: string;
  opacityAtStart?: number;
  opacityAtEnd?: number;
  opacityAtProgress?: (progress: number) => number;
  dashed: boolean;
  color?: Color;
  segmentCount?: number;
  width?: number;
}

function addFadingIssTrail(
  viewer: Viewer,
  positions: Cartesian3[],
  options: IssTrailOptions
): void {
  const edgeCount = positions.length - 1;
  if (edgeCount < 1) {
    return;
  }

  const segmentCount = Math.min(options.segmentCount ?? ISS_TRAIL_SEGMENT_COUNT, edgeCount);
  const edgesPerSegment = Math.ceil(edgeCount / segmentCount);
  const segments: Cartesian3[][] = [];

  for (let startIndex = 0; startIndex < edgeCount; startIndex += edgesPerSegment) {
    const endIndex = Math.min(startIndex + edgesPerSegment, edgeCount);
    segments.push(positions.slice(startIndex, endIndex + 1));
  }

  segments.forEach((segmentPositions, segmentIndex) => {
    const progress = segments.length === 1 ? 0 : segmentIndex / (segments.length - 1);
    const opacity = getIssTrailOpacity(progress, options);
    const color = (options.color ?? Color.WHITE).withAlpha(opacity);

    viewer.entities.add({
      id: `${options.entityPrefix}${segmentIndex}`,
      name: options.name,
      polyline: {
        positions: segmentPositions,
        width: options.width ?? ISS_TRAIL_WIDTH,
        material: options.dashed
          ? new PolylineDashMaterialProperty({
              color,
              dashLength: 12,
              dashPattern: 0x1111
            })
          : color
      }
    });
  });
}

function updateIssTraveledTrail(viewer: Viewer): void {
  const traveledTrail = viewer.entities.getById(ISS_TRAVELED_TRAIL_ENTITY_ID);
  const polyline = traveledTrail?.polyline;
  const firstSample = issFutureTrailSamples[0];
  if (!polyline || !firstSample) {
    return;
  }

  const currentTimeMilliseconds = JulianDate.toDate(viewer.clock.currentTime).getTime();
  const positions = issFutureTrailSamples
    .filter((sample) => sample.timestampMilliseconds <= currentTimeMilliseconds)
    .map((sample) => sample.position);
  const currentPosition =
    liveIssEntity?.position?.getValue(viewer.clock.currentTime, new Cartesian3()) ?? null;

  if (positions.length === 0) {
    positions.push(firstSample.position);
  }
  if (
    currentPosition &&
    currentTimeMilliseconds >= firstSample.timestampMilliseconds &&
    Cartesian3.distanceSquared(positions[positions.length - 1], currentPosition) > 0.01
  ) {
    positions.push(currentPosition);
  }

  const hasTraveledDistance = positions.length > 1;
  polyline.show = new ConstantProperty(hasTraveledDistance);
  if (hasTraveledDistance) {
    polyline.positions = new ConstantProperty(positions);
  }
  viewer.scene.requestRender();
}

function getIssTrailOpacity(progress: number, options: IssTrailOptions): number {
  return (
    options.opacityAtProgress?.(progress) ??
    lerp(options.opacityAtStart ?? 1, options.opacityAtEnd ?? 1, progress)
  );
}

function getIssPulsePixelSize(): number {
  const phase = ((Date.now() % ISS_PULSE_PERIOD_MS) / ISS_PULSE_PERIOD_MS) * Math.PI * 2;

  return 11 + (Math.sin(phase) + 1) * 2;
}

function getIssInitialViewOffset(): Cartesian3 {
  // 0.96² + 0.28² = 1, so this offset is exactly 900 m from the ISS center.
  return new Cartesian3(
    0,
    -ISS_MAX_VIEW_DISTANCE_METERS * 0.96,
    ISS_MAX_VIEW_DISTANCE_METERS * 0.28
  );
}

function removeIssTrackerEntities(viewer: Viewer): void {
  issFutureTrailSamples = [];
  for (const entity of [...viewer.entities.values]) {
    if (
      entity.id === ISS_TRAVELED_TRAIL_ENTITY_ID ||
      entity.id.startsWith(ISS_FUTURE_TRAIL_ENTITY_PREFIX) ||
      entity.id.startsWith(ISS_PAST_TRAIL_ENTITY_PREFIX)
    ) {
      viewer.entities.remove(entity);
    }
  }
}

function configurePersistentFocus(viewer: Viewer): void {
  // Cesium's default double-click action can retarget the camera to a picked entity.
  // Explicit focus controls are the only way this scene changes its persistent target.
  viewer.screenSpaceEventHandler.removeInputAction(ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

  viewer.scene.postUpdate.addEventListener(() => {
    if (!activeFocusMode) {
      return;
    }

    const target = getFocusTarget(viewer, activeFocusMode);
    if (!target) {
      return;
    }

    if (activeFocusMode === "iss") {
      updateIssFocusedCamera(viewer, target);
      lastFocusTarget = Cartesian3.clone(target, lastFocusTarget ?? new Cartesian3());
      return;
    }

    const targetDelta = lastFocusTarget
      ? Cartesian3.subtract(target, lastFocusTarget, new Cartesian3())
      : Cartesian3.ZERO;
    let destination = Cartesian3.add(viewer.camera.positionWC, targetDelta, new Cartesian3());
    const targetOffset = Cartesian3.subtract(destination, target, new Cartesian3());
    const cameraDistance = Cartesian3.magnitude(targetOffset);
    const boundedDistance = clampZoomCenterDistance(
      cameraDistance,
      activeFocusMode === "earth" ? EARTH_ZOOM_PROFILE : MOON_ZOOM_PROFILE
    );
    const needsDistanceClamp = Math.abs(cameraDistance - boundedDistance) > 0.001;

    if (needsDistanceClamp && cameraDistance > 0) {
      Cartesian3.multiplyByScalar(targetOffset, boundedDistance / cameraDistance, targetOffset);
      destination = Cartesian3.add(target, targetOffset, new Cartesian3());
    }

    const direction = Cartesian3.subtract(target, destination, new Cartesian3());

    if (Cartesian3.magnitudeSquared(direction) < 1) {
      return;
    }

    Cartesian3.normalize(direction, direction);
    const needsTranslation =
      Cartesian3.magnitudeSquared(targetDelta) > 0.01 || needsDistanceClamp;
    const needsRecentering = Cartesian3.dot(direction, viewer.camera.directionWC) < 0.9999999;

    if (needsTranslation || needsRecentering) {
      const right = Cartesian3.cross(direction, viewer.camera.upWC, new Cartesian3());
      if (Cartesian3.magnitudeSquared(right) < 1e-8) {
        Cartesian3.cross(direction, getPerpendicularAxis(direction), right);
      }
      Cartesian3.normalize(right, right);
      const up = Cartesian3.normalize(
        Cartesian3.cross(right, direction, new Cartesian3()),
        new Cartesian3()
      );

      viewer.camera.setView({
        destination,
        orientation: { direction, up }
      });
    }

    lastFocusTarget = Cartesian3.clone(target, lastFocusTarget ?? new Cartesian3());
  });
}

function updateIssFocusedCamera(viewer: Viewer, entityCenter: Cartesian3): void {
  const transformCenter = Matrix4.getTranslation(viewer.camera.transform, new Cartesian3());
  const usesManualTransform =
    lastManualIssFocusCenter !== null &&
    Cartesian3.distanceSquared(transformCenter, lastManualIssFocusCenter) < 1;
  const usesNativeTrackingTransform =
    !usesManualTransform &&
    viewer.trackedEntity === liveIssEntity &&
    Cartesian3.distance(transformCenter, entityCenter) <= ISS_TRACKED_CENTER_TOLERANCE_METERS;
  const currentOffset =
    usesManualTransform || usesNativeTrackingTransform
      ? Cartesian3.clone(viewer.camera.position, new Cartesian3())
      : getIssInitialViewOffset();
  const currentDistance = Cartesian3.magnitude(currentOffset);
  const boundedDistance = clampZoomCenterDistance(currentDistance, ISS_ZOOM_PROFILE);

  if (currentDistance <= 0) {
    viewer.camera.lookAt(entityCenter, getIssInitialViewOffset());
    lastManualIssFocusCenter = Cartesian3.clone(entityCenter, new Cartesian3());
    return;
  }

  const needsDistanceClamp = Math.abs(currentDistance - boundedDistance) > 0.001;
  if (usesNativeTrackingTransform && !needsDistanceClamp) {
    lastManualIssFocusCenter = null;
    return;
  }

  Cartesian3.multiplyByScalar(currentOffset, boundedDistance / currentDistance, currentOffset);
  if (!usesNativeTrackingTransform) {
    // Keep following the station while Cesium waits for the GLB bounding sphere.
    viewer.camera.lookAt(entityCenter, currentOffset);
    lastManualIssFocusCenter = Cartesian3.clone(
      entityCenter,
      lastManualIssFocusCenter ?? new Cartesian3()
    );
  } else {
    // Preserve the native tracked entity's moving reference frame and orbit angle.
    viewer.camera.lookAtTransform(viewer.camera.transform, currentOffset);
    lastManualIssFocusCenter = null;
  }
  viewer.scene.requestRender();
}

function getFocusTarget(viewer: Viewer, mode: FocusMode): Cartesian3 | null {
  if (mode === "earth") {
    return Cartesian3.ZERO;
  }

  if (mode === "moon") {
    return getMoonPositionFixed(viewer);
  }

  const entityCenter =
    liveIssEntity?.position?.getValue(viewer.clock.currentTime, new Cartesian3()) ?? null;
  if (
    !entityCenter ||
    activeFocusMode !== "iss" ||
    lastManualIssFocusCenter !== null ||
    viewer.trackedEntity !== liveIssEntity
  ) {
    return entityCenter;
  }

  const trackedCenter = Matrix4.getTranslation(viewer.camera.transform, new Cartesian3());

  return Cartesian3.distance(trackedCenter, entityCenter) <= ISS_TRACKED_CENTER_TOLERANCE_METERS
    ? trackedCenter
    : entityCenter;
}

function prepareFocusChange(viewer: Viewer, showIssModel: boolean): number {
  focusRequestSequence += 1;
  activeFocusMode = null;
  lastFocusTarget = null;
  lastManualIssFocusCenter = null;
  viewer.trackedEntity = undefined;
  setIssPresentation(viewer, showIssModel);

  return focusRequestSequence;
}

function activateFocus(viewer: Viewer, mode: FocusMode, requestSequence: number): void {
  if (requestSequence !== focusRequestSequence) {
    return;
  }

  activeFocusMode = mode;
  const target = getFocusTarget(viewer, mode);
  lastFocusTarget = target ? Cartesian3.clone(target, new Cartesian3()) : null;
  viewer.scene.requestRender();
}

function releaseFocus(viewer: Viewer): void {
  prepareFocusChange(viewer, false);
  setSelectedFocusButton(null);
}

function setIssPresentation(viewer: Viewer, showModel: boolean): void {
  issModelVisible = showModel;
  if (!liveIssEntity) {
    return;
  }

  if (liveIssEntity.model) {
    liveIssEntity.model.show = new ConstantProperty(showModel);
  }
  if (liveIssEntity.point) {
    liveIssEntity.point.show = new ConstantProperty(!showModel);
  }
  viewer.scene.requestRender();
}

function focusEarth(viewer: Viewer): void {
  const requestSequence = prepareFocusChange(viewer, false);
  setSelectedFocusButton("earth");
  applyEarthZoomLimits(viewer);

  viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(
      EARTH_FOCUS_LONGITUDE_DEG,
      EARTH_FOCUS_LATITUDE_DEG,
      EARTH_FOCUS_ALTITUDE_METERS
    ),
    orientation: {
      heading: 0,
      pitch: CesiumMath.toRadians(-90),
      roll: 0
    },
    duration: 1.2,
    complete: () => activateFocus(viewer, "earth", requestSequence)
  });
  viewer.scene.requestRender();
}

function focusMoon(viewer: Viewer): void {
  const requestSequence = prepareFocusChange(viewer, false);
  setSelectedFocusButton("moon");
  applyMoonZoomLimits(viewer);

  viewer.camera.flyToBoundingSphere(new BoundingSphere(getMoonPositionFixed(viewer), MOON_RADIUS_METERS), {
    duration: 1.4,
    offset: new HeadingPitchRange(0, CesiumMath.toRadians(-20), MOON_RADIUS_METERS * 7),
    complete: () => activateFocus(viewer, "moon", requestSequence)
  });
  viewer.scene.requestRender();
}

function focusIss(viewer: Viewer): void {
  if (!liveIssEntity) {
    return;
  }

  const requestSequence = prepareFocusChange(viewer, true);
  setSelectedFocusButton("iss");
  applyIssZoomLimits(viewer);
  const target = getFocusTarget(viewer, "iss");
  if (target) {
    // Establish a usable view immediately; native tracking can take time while
    // the detailed NASA model finishes loading its bounding sphere.
    viewer.camera.lookAt(target, getIssInitialViewOffset());
    lastManualIssFocusCenter = Cartesian3.clone(target, new Cartesian3());
  }
  viewer.trackedEntity = liveIssEntity;
  activateFocus(viewer, "iss", requestSequence);
}

function setSelectedFocusButton(mode: FocusMode | null): void {
  document
    .querySelectorAll<HTMLButtonElement>('[data-cesium-action^="focus-"]')
    .forEach((button) => {
      const selected = button.dataset.cesiumAction === `focus-${mode}`;
      button.setAttribute("aria-pressed", selected.toString());
    });
}

function getLegPositions(
  viewer: Viewer,
  route: RouteResult,
  trajectory: TrajectoryPoint[]
): Cartesian3[] {
  if (route.routeType !== "earth-to-moon") {
    return trajectory.map(statePositionToFixedCartesian);
  }

  return getMoonRoutePositions(viewer, trajectory);
}

function getMoonRoutePositions(viewer: Viewer, trajectory: TrajectoryPoint[]): Cartesian3[] {
  if (trajectory.length === 0) {
    return [];
  }

  const start = vectorToCartesian(trajectory[0].positionMeters);
  const moonPosition = getMoonPositionFixed(viewer);
  const moonDistance = Cartesian3.magnitude(moonPosition);
  const moonAxis = normalizeCartesian(moonPosition);
  const sideAxis = getPerpendicularAxis(moonAxis);
  const upAxis = normalizeCartesian(Cartesian3.cross(sideAxis, moonAxis, new Cartesian3()));
  const control = addCartesian(
    scaleCartesian(moonAxis, moonDistance * MOON_ROUTE_CONTROL_DISTANCE_RATIO),
    addCartesian(
      scaleCartesian(sideAxis, moonDistance * MOON_ROUTE_SIDE_OFFSET_RATIO),
      scaleCartesian(upAxis, moonDistance * MOON_ROUTE_UP_OFFSET_RATIO)
    )
  );

  return trajectory.map((_, index) => {
    const t = trajectory.length === 1 ? 1 : index / (trajectory.length - 1);

    return quadraticBezierCartesian(start, control, moonPosition, t);
  });
}

function getMoonPositionFixed(viewer: Viewer): Cartesian3 {
  const time = viewer.clock.currentTime;
  const icrfToFixed =
    Transforms.computeIcrfToFixedMatrix(time, new Matrix3()) ??
    Transforms.computeTemeToPseudoFixedMatrix(time, new Matrix3());
  const moonInInertial = Simon1994PlanetaryPositions.computeMoonPositionInEarthInertialFrame(
    time,
    new Cartesian3()
  );

  return Matrix3.multiplyByVector(icrfToFixed, moonInInertial, new Cartesian3());
}

function vectorToCartesian(position: Vector3Meters): Cartesian3 {
  return Cartesian3.fromElements(position.x, position.y, position.z);
}

function statePositionToFixedCartesian(state: StateVector): Cartesian3 {
  const position = vectorToCartesian(state.positionMeters);

  if (state.referenceFrame !== "TEME") {
    return position;
  }

  const transform = Transforms.computeTemeToPseudoFixedMatrix(
    JulianDate.fromIso8601(state.timestampIso),
    new Matrix3()
  );

  return Matrix3.multiplyByVector(transform, position, new Cartesian3());
}

function getPerpendicularAxis(axis: Cartesian3): Cartesian3 {
  const referenceAxis =
    Math.abs(Cartesian3.dot(axis, Cartesian3.UNIT_Z)) > 0.92
      ? Cartesian3.UNIT_X
      : Cartesian3.UNIT_Z;

  return normalizeCartesian(Cartesian3.cross(referenceAxis, axis, new Cartesian3()));
}


function quadraticBezierCartesian(
  start: Cartesian3,
  control: Cartesian3,
  end: Cartesian3,
  t: number
): Cartesian3 {
  const inverse = 1 - t;
  const startTerm = scaleCartesian(start, inverse * inverse);
  const controlTerm = scaleCartesian(control, 2 * inverse * t);
  const endTerm = scaleCartesian(end, t * t);

  return addCartesian(addCartesian(startTerm, controlTerm), endTerm);
}

function addCartesian(a: Cartesian3, b: Cartesian3): Cartesian3 {
  return Cartesian3.add(a, b, new Cartesian3());
}

function subtractCartesian(a: Cartesian3, b: Cartesian3): Cartesian3 {
  return Cartesian3.subtract(a, b, new Cartesian3());
}

function scaleCartesian(vector: Cartesian3, factor: number): Cartesian3 {
  return Cartesian3.multiplyByScalar(vector, factor, new Cartesian3());
}

function normalizeCartesian(vector: Cartesian3): Cartesian3 {
  return Cartesian3.normalize(vector, new Cartesian3());
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function getCameraAltitudeMeters(viewer: Viewer): number {
  return Math.max(Cartesian3.magnitude(viewer.camera.positionWC) - EARTH_RADIUS_METERS, 0);
}

function lerp(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function smoothStep(t: number): number {
  return t * t * (3 - 2 * t);
}

function formatDeltaVContribution(valueMetersPerSecond: number | null): string {
  return valueMetersPerSecond === null
    ? "unavailable"
    : `${valueMetersPerSecond.toFixed(1)} m/s`;
}

function formatDistance(distanceMeters: number): string {
  if (distanceMeters >= 1_000_000) {
    return `${(distanceMeters / 1_000_000).toFixed(1)} Mm`;
  }

  return `${(distanceMeters / 1_000).toFixed(0)} km`;
}

function formatDuration(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    return "Unavailable";
  }

  const roundedSeconds = Math.round(durationSeconds);
  if (roundedSeconds >= 3_600) {
    const hours = Math.floor(roundedSeconds / 3_600);
    const minutes = Math.floor((roundedSeconds % 3_600) / 60);
    return `${hours} h ${minutes.toString().padStart(2, "0")} min`;
  }
  const minutes = Math.floor(roundedSeconds / 60);
  const seconds = roundedSeconds % 60;

  return `${minutes} min ${seconds.toString().padStart(2, "0")} s`;
}

function getSelectedLaunchSite(): LaunchSite {
  const selectedId = getSelect("launch-site")?.value ?? "kennedy-space-center";

  return getSpaceportById(selectedId);
}

function readRouteType(): RouteType {
  return getDestinationSolver(getSelect("target")?.value ?? "iss").routeType;
}

function readTargetId(): TargetId {
  return getDestinationSolver(getSelect("target")?.value ?? "iss").targetId;
}

function readAutoLaunchWindow(): boolean {
  return getSelect("target")?.value === "iss" && ((document.getElementById("auto-launch-window") as HTMLInputElement | null)?.checked ?? true);
}

function readRendezvousProfileMode(): RendezvousProfileMode {
  const checked = document.querySelector<HTMLInputElement>(
    'input[name="rendezvousProfileMode"]:checked'
  )?.value;
  return isRendezvousProfileMode(checked) ? checked : "balanced";
}

function readLaunchTime(): string {
  if (readAutoLaunchWindow()) return new Date().toISOString();

  const input = document.getElementById("launch-time") as HTMLInputElement | null;
  if (!input?.value) return new Date().toISOString();

  const normalized = input.value.length === 16 ? `${input.value}:00` : input.value;
  const parsed = parseUtcDateTimeInput(`${normalized.replace("T", " ")} UTC`);
  if (!parsed) throw new Error("Enter a valid launch date and time in UTC.");
  return parsed;
}

function readLaunchParameters(): LaunchSimulationParameters {
  const defaults = ROCKET_MODELS.find(model => model.id === getSelect("launch-vehicle")?.value)?.parameters ?? DEFAULT_FALCON_9_PARAMETERS;

  return {
    ...defaults,
    payloadMassKilograms: readNumberInput("payload-mass", defaults.payloadMassKilograms),
    fairingMassKilograms: readNumberInput("fairing-mass", defaults.fairingMassKilograms),
    referenceAreaSquareMeters: readNumberInput("reference-area", defaults.referenceAreaSquareMeters),
    dragCoefficient: readNumberInput("drag-coefficient", defaults.dragCoefficient),
    targetParkingAltitudeMeters:
      readNumberInput("parking-altitude", defaults.targetParkingAltitudeMeters / 1_000) * 1_000,
    maximumProperAccelerationG: readNumberInput(
      "max-acceleration",
      defaults.maximumProperAccelerationG
    ),
    maximumDynamicPressurePascals:
      readNumberInput("max-dynamic-pressure", defaults.maximumDynamicPressurePascals / 1_000) *
      1_000,
    integrationTimeStepSeconds: readNumberInput(
      "integration-step",
      defaults.integrationTimeStepSeconds
    ),
    stage1: {
      ...defaults.stage1,
      dryMassKilograms: readNumberInput("stage1-dry-mass", defaults.stage1.dryMassKilograms),
      propellantMassKilograms: readNumberInput(
        "stage1-propellant",
        defaults.stage1.propellantMassKilograms
      ),
      thrustSeaLevelNewtons:
        readNumberInput("stage1-thrust", defaults.stage1.thrustSeaLevelNewtons / 1_000) * 1_000,
      specificImpulseSeaLevelSeconds: readNumberInput(
        "stage1-isp",
        defaults.stage1.specificImpulseSeaLevelSeconds
      )
    },
    stage2: {
      ...defaults.stage2,
      dryMassKilograms: readNumberInput("stage2-dry-mass", defaults.stage2.dryMassKilograms),
      propellantMassKilograms: readNumberInput(
        "stage2-propellant",
        defaults.stage2.propellantMassKilograms
      ),
      thrustVacuumNewtons:
        readNumberInput("stage2-thrust", defaults.stage2.thrustVacuumNewtons / 1_000) * 1_000,
      specificImpulseVacuumSeconds: readNumberInput(
        "stage2-isp",
        defaults.stage2.specificImpulseVacuumSeconds
      )
    }
  };
}

function readTransferVehicleParameters(): TransferVehicleParameters {
  const defaults = SPACECRAFT_MODELS.find(model => model.id === getSelect("transfer-vehicle")?.value)?.parameters ?? DEFAULT_TRANSFER_VEHICLE_PARAMETERS;

  return {
    propellantMassKilograms: readNumberInput(
      "transfer-propellant",
      defaults.propellantMassKilograms
    ),
    thrustNewtons:
      readNumberInput("transfer-thrust", defaults.thrustNewtons / 1_000) *
      1_000,
    specificImpulseSeconds: readNumberInput(
      "transfer-isp",
      defaults.specificImpulseSeconds
    ),
    maximumProperAccelerationG: readNumberInput(
      "transfer-max-acceleration",
      defaults.maximumProperAccelerationG
    ),
    integrationTimeStepSeconds: readNumberInput(
      "transfer-integration-step",
      defaults.integrationTimeStepSeconds
    )
  };
}

function readNumberInput(id: string, fallback: number): number {
  const value = Number((document.getElementById(id) as HTMLInputElement | null)?.value);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function updateLaunchWindowOutput(route: RouteResult): void {
  const container = document.getElementById("launch-window-list");
  if (!container) return;

  const section = document.getElementById("launch-windows");
  container.removeAttribute("aria-busy");

  if (route.routeType === "earth-to-moon") {
    if (section) section.hidden = true;
    container.replaceChildren();
    return;
  }

  if (Object.values(route.launchProfileRankings).some((rankings) => rankings.length > 0)) {
    launchProfileRankings = route.launchProfileRankings;
  }

  if (section) section.hidden = false;

  if (route.launchSummary?.success === false) {
    const launch = route.launchSummary;
    const message = launch.liftoffCapable
      ? launch.warning ?? "The selected vehicle cannot reach the requested parking orbit."
      : `${launch.warning} Gross mass is ${formatMass(launch.initialMassKilograms)}; no ascent or orbital route was generated.`;
    container.replaceChildren(createTextElement("div", message, "feasibility-warning"));
    return;
  }

  if (route.launchWindows.length === 0) {
    container.replaceChildren(
      createTextElement("span", "No launch windows for this route.", "muted-copy")
    );
    return;
  }

  renderLaunchWindowButtons(route.launchWindows.filter(window => window.profile !== null));
}

function showCachedLaunchProfileRankings(
  _viewer: Viewer,
  rankings: LaunchWindowSuggestion[]
): void {
  renderLaunchWindowButtons(rankings);
  const choices = document.getElementById("route-choices");
  if (choices) choices.hidden = false;
  setPlannerNotice("");
}

function renderLaunchWindowButtons(windows: LaunchWindowSuggestion[]): void {
  const container = document.getElementById("launch-window-list");
  if (!container) return;
  const section = document.getElementById("launch-windows");
  if (section) section.hidden = false;
  container.removeAttribute("aria-busy");

  const buttons = windows.map((window) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "launch-window-button";
    button.dataset.launchTime = window.departureTimeIso;
    button.setAttribute("aria-pressed", "false");
    const conceptual = getSelect("target")?.value === "moon";
    const duration = window.profile?.modeledRouteDurationSeconds ?? candidateRoute?.metrics.durationSeconds;
    const title = conceptual ? "Moon concept preview" : duration !== undefined ? `${formatDuration(duration)} in flight` : "Launch opportunity";
    const heading = createTextElement("strong", title);
    const departure = createTextElement("span", `${conceptual ? "Preview epoch" : "Launch"} · ${formatTripDate(window.departureTimeIso)}`);
    const arrival = duration !== undefined && !conceptual
      ? createTextElement("span", `Estimated intercept · ${formatTripDate(new Date(Date.parse(window.departureTimeIso) + duration * 1000).toISOString())}`)
      : createTextElement("span", "Illustrative arc · No flight solution");
    button.append(heading, departure, arrival);
    return button;
  });
  container.replaceChildren(...buttons);
}

function showLaunchWindowErrorState(): void {
  const section = document.getElementById("launch-windows");
  const container = document.getElementById("launch-window-list");
  if (!section || !container) return;

  section.hidden = false;
  container.removeAttribute("aria-busy");
  container.replaceChildren(
    createTextElement("span", "Launch opportunities unavailable.", "muted-copy")
  );
}

function hideLaunchWindows(): void {
  const section = document.getElementById("launch-windows");
  const container = document.getElementById("launch-window-list");
  if (section) section.hidden = true;
  if (container) {
    container.removeAttribute("aria-busy");
    container.replaceChildren();
  }
}

function setSelectedLaunchWindowButton(selectedButton: HTMLButtonElement | null): void {
  const container = document.getElementById("launch-window-list");
  if (!container) return;

  container.querySelectorAll<HTMLButtonElement>("[data-launch-time]").forEach((button) => {
    const isSelected = button === selectedButton;
    button.classList.toggle("is-selected", isSelected);
    button.setAttribute("aria-pressed", isSelected.toString());
  });
}

function showRouteOutput(): void {
  const output = document.getElementById("route-output");
  if (output) output.hidden = false;
}

function hideRouteOutput(): void {
  const output = document.getElementById("route-output");
  if (output) output.hidden = true;
}

function createTextElement<K extends keyof HTMLElementTagNameMap>(
  tagName: K,
  value: string,
  className?: string
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tagName);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function formatKilometers(meters: number): string {
  return `${(meters / 1_000).toFixed(1)} km`;
}

function formatMass(kilograms: number): string {
  return kilograms >= 1_000
    ? `${(kilograms / 1_000).toFixed(1)} t`
    : `${kilograms.toFixed(0)} kg`;
}

function formatAccelerationSummary(
  launch: NonNullable<RouteResult["launchSummary"]>
): string {
  const peakTime = launch.peakProperAccelerationElapsedSeconds === null
    ? "time unavailable"
    : `T+${formatDuration(launch.peakProperAccelerationElapsedSeconds)}`;
  const phase = launch.peakProperAccelerationPhase ?? "phase unavailable";
  const capActivity = launch.accelerationLimitActiveSeconds > 0.05
    ? `${launch.accelerationLimitG.toFixed(2)} g cap commanded for ${formatDuration(
        launch.accelerationLimitActiveSeconds
      )}${launch.accelerationLimitExceeded ? "; exceeded" : ""}`
    : `${launch.accelerationLimitG.toFixed(2)} g cap not reached`;

  return `${launch.peakProperAccelerationG.toFixed(2)} g at ${peakTime} (${phase}; ${capActivity})`;
}

function getSelect(id: string): HTMLSelectElement | null {
  return document.getElementById(id) as HTMLSelectElement | null;
}

function setText(id: string, value: string): void {
  const element = document.getElementById(id);

  if (element) {
    element.textContent = value;
  }
}

function setRouteMetricGroupVisible(
  group: "launch" | "transfer" | "iss",
  visible: boolean
): void {
  document
    .querySelectorAll<HTMLElement>(`[data-route-metric="${group}"]`)
    .forEach((element) => {
      element.hidden = !visible;
    });
}
