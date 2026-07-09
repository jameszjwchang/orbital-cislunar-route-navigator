import "cesium/Build/Cesium/Widgets/widgets.css";

import {
  ArcGisMapServerImageryProvider,
  BoundingSphere,
  buildModuleUrl,
  CameraEventType,
  Cartesian2,
  Cartesian3,
  ClockStep,
  Color,
  ConstantProperty,
  createWorldImageryAsync,
  Entity,
  HeadingPitchRange,
  ImageryLayer,
  Ion,
  IonWorldImageryStyle,
  JulianDate,
  LabelStyle,
  Matrix3,
  Math as CesiumMath,
  Simon1994PlanetaryPositions,
  SingleTileImageryProvider,
  SunLight,
  TileMapServiceImageryProvider,
  Transforms,
  VerticalOrigin,
  Viewer
} from "cesium";
import {
  AVERAGE_EARTH_MOON_DISTANCE_METERS,
  EARTH_RADIUS_METERS,
  MOON_RADIUS_METERS
} from "@/lib/orbital/constants";
import { SPACEPORTS, getSpaceportById } from "@/lib/orbital/spaceports";
import {
  getDefaultTargetForRouteType,
  getMockRoute,
  isRouteType,
  isTargetId
} from "@/lib/orbital/mockRoute";
import type { LaunchSite, RouteResult, RouteType, TargetId, Vector3Meters } from "@/lib/orbital/types";

const ROUTE_ENTITY_ID = "active-placeholder-route";
const EARTH_FOCUS_LONGITUDE_DEG = -60;
const EARTH_FOCUS_LATITUDE_DEG = 18;
const EARTH_FOCUS_ALTITUDE_METERS = 24_000_000;

// Manual Earth zoom tuning: adjust these altitude limits to change Earth-focused zoom range.
// const EARTH_FOCUS_MIN_ALTITUDE_METERS = 1_250_000;
const EARTH_FOCUS_MIN_ALTITUDE_METERS = 50_000;
const EARTH_FOCUS_MAX_ALTITUDE_METERS = 500_000_000;

const CISLUNAR_MAX_ZOOM_DISTANCE_METERS = AVERAGE_EARTH_MOON_DISTANCE_METERS * 2.4;
const HIGH_RES_IMAGERY_TIMEOUT_MS = 5_000;
const EARTH_OVERVIEW_TEXTURE_URL = "/textures/earth-overview.jpg";
const EARTH_OVERVIEW_HIGH_RES_TEXTURE_URL = "/textures/earth-overview-5400.jpg";
const EARTH_OVERVIEW_HIGH_RES_TEXTURE_MINIMUM_SIZE = 8_192;
const EARTH_DETAIL_IMAGERY_FULL_ALTITUDE_METERS = 1_000_000;
const EARTH_OVERVIEW_IMAGERY_FULL_ALTITUDE_METERS = 6_000_000;
const EARTH_DETAIL_SCREEN_SPACE_ERROR = 1.35;
const EARTH_OVERVIEW_SCREEN_SPACE_ERROR = 3.0;
const IMAGERY_ALPHA_EPSILON = 0.01;
const MOON_ROUTE_CONTROL_DISTANCE_RATIO = 0.42;
const MOON_ROUTE_SIDE_OFFSET_RATIO = 0.18;
const MOON_ROUTE_UP_OFFSET_RATIO = 0.12;
const FULL_ROUTE_SIDEBAR_COMPENSATION_RATIO = 0.35;
const PERFORMANCE_UPDATE_INTERVAL_MS = 500;
const PERFORMANCE_SAMPLE_COUNT = 90;
const MS_PER_SECOND = 1_000;
const PUBLIC_ARCGIS_WORLD_IMAGERY_URL =
  "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";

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

type RegisterDetailImageryLayer = (layer: ImageryLayer) => void;

const container = document.getElementById("cesium-container");

if (container) {
  void initializeCesium(container);
}

async function initializeCesium(target: HTMLElement): Promise<void> {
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
    navigationHelpButton: false,
    sceneModePicker: false,
    selectionIndicator: true,
    shouldAnimate: true,
    timeline: false
  });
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
  configureCenterWheelZoom(target, viewer);
  configureRealtimeLighting(viewer);
  configurePerformanceMonitor(viewer);
  void upgradeImageryWhenAvailable(viewer, registerDetailImageryLayer);

  viewer.scene.globe.baseColor = Color.fromCssColorString("#163b63");
  viewer.scene.globe.showGroundAtmosphere = true;
  if (viewer.scene.skyAtmosphere) {
    viewer.scene.skyAtmosphere.show = true;
  }
  viewer.scene.fog.enabled = true;

  const launchMarkers = createLaunchSiteMarkers(viewer);

  wireInterfaceControls(viewer, launchMarkers);

  refreshRoute(viewer);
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
  viewer.resolutionScale = getResolutionScale();
  viewer.scene.postProcessStages.fxaa.enabled = true;

  window.addEventListener("resize", () => {
    viewer.resolutionScale = getResolutionScale();
  });
}

function getResolutionScale(): number {
  const devicePixelRatio = window.devicePixelRatio || 1;

  return Math.min(Math.max(devicePixelRatio, 1.25), 1.5);
  // Resolution for the UI apparently
}

function configureGlobeDetail(viewer: Viewer): void {
  viewer.scene.globe.maximumScreenSpaceError = EARTH_DETAIL_SCREEN_SPACE_ERROR;
  viewer.scene.globe.tileCacheSize = 512;
  viewer.scene.globe.preloadAncestors = true;
  viewer.scene.globe.preloadSiblings = true;
}

function applyEarthZoomLimits(viewer: Viewer): void {
  const controller = viewer.scene.screenSpaceCameraController;

  controller.minimumZoomDistance = EARTH_RADIUS_METERS + EARTH_FOCUS_MIN_ALTITUDE_METERS;
  controller.maximumZoomDistance = EARTH_RADIUS_METERS + EARTH_FOCUS_MAX_ALTITUDE_METERS;
  controller.enableCollisionDetection = true;
}

function applyCislunarZoomLimits(viewer: Viewer): void {
  const controller = viewer.scene.screenSpaceCameraController;

  controller.minimumZoomDistance = EARTH_RADIUS_METERS + EARTH_FOCUS_MIN_ALTITUDE_METERS;
  controller.maximumZoomDistance = CISLUNAR_MAX_ZOOM_DISTANCE_METERS;
  controller.enableCollisionDetection = true;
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
  const frameSamples: number[] = [];
  let lastFrameTimeMs = performance.now();
  let lastUpdateTimeMs = 0;

  viewer.scene.postRender.addEventListener(() => {
    const nowMs = performance.now();
    const frameTimeMs = nowMs - lastFrameTimeMs;
    lastFrameTimeMs = nowMs;

    if (frameTimeMs > 0 && frameTimeMs < MS_PER_SECOND) {
      frameSamples.push(frameTimeMs);
      if (frameSamples.length > PERFORMANCE_SAMPLE_COUNT) {
        frameSamples.shift();
      }
    }

    if (nowMs - lastUpdateTimeMs < PERFORMANCE_UPDATE_INTERVAL_MS) {
      return;
    }

    lastUpdateTimeMs = nowMs;
    updatePerformancePanel(viewer, frameSamples);
  });
}

function updatePerformancePanel(viewer: Viewer, frameSamples: number[]): void {
  const averageFrameTimeMs = getAverage(frameSamples);
  const fps = averageFrameTimeMs > 0 ? MS_PER_SECOND / averageFrameTimeMs : 0;
  const drawCommands = getDrawCommandCount(viewer);
  const cameraAltitudeMeters = getCameraAltitudeMeters(viewer);

  setText("perf-fps", fps > 0 ? fps.toFixed(0) : "--");
  setText("perf-frame-time", averageFrameTimeMs > 0 ? `${averageFrameTimeMs.toFixed(1)} ms` : "--");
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

function configureCenterWheelZoom(target: HTMLElement, viewer: Viewer): void {
  viewer.scene.screenSpaceCameraController.zoomEventTypes = [
    CameraEventType.RIGHT_DRAG,
    CameraEventType.PINCH
  ];

  target.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();

      const cameraDistanceFromEarthCenter = Cartesian3.magnitude(viewer.camera.positionWC);
      const heightAboveEarth = Math.max(cameraDistanceFromEarthCenter - EARTH_RADIUS_METERS, 10_000);
      const zoomRatio = Math.min(Math.abs(event.deltaY) / 600, 0.45);
      const zoomAmount = Math.max(heightAboveEarth * zoomRatio, 5_000);
      const controller = viewer.scene.screenSpaceCameraController;
      const requestedDistance =
        event.deltaY < 0
          ? cameraDistanceFromEarthCenter - zoomAmount
          : cameraDistanceFromEarthCenter + zoomAmount;
      const clampedDistance = clamp(
        requestedDistance,
        controller.minimumZoomDistance,
        controller.maximumZoomDistance
      );
      const clampedZoomAmount = Math.abs(cameraDistanceFromEarthCenter - clampedDistance);

      if (clampedZoomAmount < 1) {
        return;
      }

      if (clampedDistance < cameraDistanceFromEarthCenter) {
        viewer.camera.zoomIn(clampedZoomAmount);
      } else {
        viewer.camera.zoomOut(clampedZoomAmount);
      }
    },
    { passive: false }
  );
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
        font: "13px system-ui, sans-serif",
        outlineColor: Color.BLACK,
        outlineWidth: 3,
        pixelOffset: new Cartesian2(0, -18),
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

function wireInterfaceControls(viewer: Viewer, launchMarkers: Map<string, Entity>): void {
  const routeTypeSelect = getSelect("route-type");
  const launchSiteSelect = getSelect("launch-site");
  const targetSelect = getSelect("target");

  routeTypeSelect?.addEventListener("change", () => {
    const routeType = readRouteType();
    if (targetSelect) {
      targetSelect.value = getDefaultTargetForRouteType(routeType);
    }

    refreshRoute(viewer);
  });

  launchSiteSelect?.addEventListener("change", () => {
    setSelectedMarker(launchMarkers, getSelectedLaunchSite().id);
    refreshRoute(viewer);
  });

  targetSelect?.addEventListener("change", () => {
    refreshRoute(viewer);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-cesium-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.cesiumAction;

      if (action === "focus-earth") {
        focusEarth(viewer);
      }

      if (action === "focus-moon") {
        focusMoon(viewer);
      }

      if (action === "show-full-route") {
        showFullRoute(viewer);
      }
    });
  });
}

function refreshRoute(viewer: Viewer): void {
  const route = getMockRoute({
    routeType: readRouteType(),
    launchSiteId: getSelectedLaunchSite().id,
    targetId: readTargetId()
  });

  updateRouteOutput(route);
  drawRoute(viewer, route);
}

function drawRoute(viewer: Viewer, route: RouteResult): void {
  const existingRoute = viewer.entities.getById(ROUTE_ENTITY_ID);
  if (existingRoute) {
    viewer.entities.remove(existingRoute);
  }

  const positions = getRoutePositions(viewer, route);
  const color =
    route.routeType === "earth-to-moon"
      ? Color.fromCssColorString("#9ffcff")
      : Color.fromCssColorString("#f6b24a");

  viewer.entities.add({
    id: ROUTE_ENTITY_ID,
    name: route.targetName,
    polyline: {
      positions,
      width: 4,
      material: color.withAlpha(0.9)
    }
  });
}

function updateRouteOutput(route: RouteResult): void {
  setText("estimated-travel-time", route.estimatedTravelTime);
  setText("delta-v-category", route.deltaVCategory);
  setText("model-type", route.modelType);
  setText("assumption-level", route.assumptionLevel);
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

function focusEarth(viewer: Viewer): void {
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
    duration: 1.2
  });
}

function focusMoon(viewer: Viewer): void {
  applyCislunarZoomLimits(viewer);

  viewer.camera.flyToBoundingSphere(new BoundingSphere(getMoonPositionFixed(viewer), MOON_RADIUS_METERS), {
    duration: 1.4,
    offset: new HeadingPitchRange(0, CesiumMath.toRadians(-20), MOON_RADIUS_METERS * 7)
  });
}

function showFullRoute(viewer: Viewer): void {
  applyCislunarZoomLimits(viewer);

  const route = getMockRoute({
    routeType: readRouteType(),
    launchSiteId: getSelectedLaunchSite().id,
    targetId: readTargetId()
  });
  const routePositions = getRoutePositions(viewer, route);
  const boundingSphere = BoundingSphere.fromPoints(routePositions);

  flyToRouteOverview(viewer, routePositions, boundingSphere);
}

function getRoutePositions(viewer: Viewer, route: RouteResult): Cartesian3[] {
  if (route.routeType !== "earth-to-moon") {
    return route.trajectory.map((point) => vectorToCartesian(point.positionMeters));
  }

  return getMoonRoutePositions(viewer, route);
}

function getMoonRoutePositions(viewer: Viewer, route: RouteResult): Cartesian3[] {
  const start = vectorToCartesian(route.trajectory[0].positionMeters);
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

  return route.trajectory.map((_, index) => {
    const t = route.trajectory.length === 1 ? 1 : index / (route.trajectory.length - 1);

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

function flyToRouteOverview(
  viewer: Viewer,
  routePositions: Cartesian3[],
  boundingSphere: BoundingSphere
): void {
  if (routePositions.length < 2) {
    return;
  }

  const start = routePositions[0];
  const end = routePositions[routePositions.length - 1];
  const midpoint = routePositions[Math.floor(routePositions.length / 2)];
  const routeAxis = normalizeCartesian(subtractCartesian(end, start));
  const arcAxis = normalizeCartesian(subtractCartesian(midpoint, boundingSphere.center));
  const routePlaneNormal = getSafeNormal(routeAxis, arcAxis);
  const framingCenter = subtractCartesian(
    boundingSphere.center,
    scaleCartesian(routeAxis, boundingSphere.radius * FULL_ROUTE_SIDEBAR_COMPENSATION_RATIO)
  );
  const destination = addCartesian(
    framingCenter,
    scaleCartesian(routePlaneNormal, boundingSphere.radius * 4.5)
  );
  const direction = normalizeCartesian(subtractCartesian(framingCenter, destination));
  const up = getSafeNormal(routeAxis, direction);

  viewer.camera.flyTo({
    destination,
    orientation: {
      direction,
      up
    },
    duration: 1.5
  });
}

function vectorToCartesian(position: Vector3Meters): Cartesian3 {
  return Cartesian3.fromElements(position.x, position.y, position.z);
}

function getPerpendicularAxis(axis: Cartesian3): Cartesian3 {
  const referenceAxis =
    Math.abs(Cartesian3.dot(axis, Cartesian3.UNIT_Z)) > 0.92
      ? Cartesian3.UNIT_X
      : Cartesian3.UNIT_Z;

  return normalizeCartesian(Cartesian3.cross(referenceAxis, axis, new Cartesian3()));
}

function getSafeNormal(firstAxis: Cartesian3, secondAxis: Cartesian3): Cartesian3 {
  const normal = Cartesian3.cross(firstAxis, secondAxis, new Cartesian3());

  if (Cartesian3.magnitude(normal) < 1e-6) {
    return getPerpendicularAxis(firstAxis);
  }

  return normalizeCartesian(normal);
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

function formatDistance(distanceMeters: number): string {
  if (distanceMeters >= 1_000_000) {
    return `${(distanceMeters / 1_000_000).toFixed(1)} Mm`;
  }

  return `${(distanceMeters / 1_000).toFixed(0)} km`;
}

function getSelectedLaunchSite(): LaunchSite {
  const selectedId = getSelect("launch-site")?.value ?? "kennedy-space-center";

  return getSpaceportById(selectedId);
}

function readRouteType(): RouteType {
  const selected = getSelect("route-type")?.value ?? "earth-to-moon";

  return isRouteType(selected) ? selected : "earth-to-moon";
}

function readTargetId(): TargetId {
  const selected = getSelect("target")?.value ?? getDefaultTargetForRouteType(readRouteType());

  return isTargetId(selected) ? selected : getDefaultTargetForRouteType(readRouteType());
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
