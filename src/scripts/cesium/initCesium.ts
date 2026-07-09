import "cesium/Build/Cesium/Widgets/widgets.css";

import {
  BoundingSphere,
  buildModuleUrl,
  Cartesian2,
  Cartesian3,
  Color,
  ConstantProperty,
  Entity,
  HeadingPitchRange,
  ImageryLayer,
  Ion,
  LabelStyle,
  Math as CesiumMath,
  TileMapServiceImageryProvider,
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

const MOON_DISTANCE_VISUAL_SCALE = 0.18;
const ROUTE_ENTITY_ID = "active-placeholder-route";
const MOON_ENTITY_ID = "moon-placeholder";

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

  const naturalEarthLayer = ImageryLayer.fromProviderAsync(
    TileMapServiceImageryProvider.fromUrl(buildModuleUrl("Assets/Textures/NaturalEarthII"))
  );

  const viewer = new Viewer(target, {
    animation: false,
    baseLayer: naturalEarthLayer,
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

  viewer.scene.globe.enableLighting = true;
  viewer.scene.globe.showGroundAtmosphere = true;
  if (viewer.scene.skyAtmosphere) {
    viewer.scene.skyAtmosphere.show = true;
  }
  viewer.scene.fog.enabled = true;

  const launchMarkers = createLaunchSiteMarkers(viewer);
  const moonEntity = createMoonMarker(viewer);

  wireInterfaceControls(viewer, launchMarkers, moonEntity);

  refreshRoute(viewer);
  focusEarth(viewer, getSelectedLaunchSite());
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

function createMoonMarker(viewer: Viewer): Entity {
  const moonPosition = projectForCislunarDisplay({
    x: AVERAGE_EARTH_MOON_DISTANCE_METERS,
    y: 0,
    z: 0
  });

  return viewer.entities.add({
    id: MOON_ENTITY_ID,
    name: "Moon placeholder",
    description:
      "A visually compressed Moon marker. The real average Earth-Moon distance is stored in SI units and the display distance is scaled for readability.",
    position: moonPosition,
    ellipsoid: {
      radii: new Cartesian3(
        MOON_RADIUS_METERS * MOON_DISTANCE_VISUAL_SCALE,
        MOON_RADIUS_METERS * MOON_DISTANCE_VISUAL_SCALE,
        MOON_RADIUS_METERS * MOON_DISTANCE_VISUAL_SCALE
      ),
      material: Color.fromCssColorString("#d8dde6").withAlpha(0.9),
      outline: true,
      outlineColor: Color.fromCssColorString("#8fa1b6").withAlpha(0.9)
    },
    label: {
      text: "Moon placeholder",
      fillColor: Color.WHITE,
      font: "14px system-ui, sans-serif",
      outlineColor: Color.BLACK,
      outlineWidth: 3,
      pixelOffset: new Cartesian2(0, -26),
      style: LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: VerticalOrigin.BOTTOM
    }
  });
}

function wireInterfaceControls(
  viewer: Viewer,
  launchMarkers: Map<string, Entity>,
  moonEntity: Entity
): void {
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
        focusEarth(viewer, getSelectedLaunchSite());
      }

      if (action === "focus-moon") {
        focusMoon(viewer, moonEntity);
      }

      if (action === "show-full-route") {
        showFullRoute(viewer, moonEntity);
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

  const positions = route.trajectory.map((point) => projectForCislunarDisplay(point.positionMeters));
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

function focusEarth(viewer: Viewer, launchSite: LaunchSite): void {
  viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(launchSite.longitudeDeg, launchSite.latitudeDeg, 11_000_000),
    orientation: {
      heading: CesiumMath.toRadians(0),
      pitch: CesiumMath.toRadians(-65),
      roll: 0
    },
    duration: 1.4
  });
}

function focusMoon(viewer: Viewer, moonEntity: Entity): void {
  const position = moonEntity.position?.getValue(viewer.clock.currentTime);

  if (!position) {
    return;
  }

  viewer.camera.flyToBoundingSphere(new BoundingSphere(position, MOON_RADIUS_METERS), {
    duration: 1.4,
    offset: new HeadingPitchRange(0, CesiumMath.toRadians(-20), MOON_RADIUS_METERS * 7)
  });
}

function showFullRoute(viewer: Viewer, moonEntity: Entity): void {
  const routeEntity = viewer.entities.getById(ROUTE_ENTITY_ID);

  if (routeEntity) {
    void viewer.flyTo([routeEntity, moonEntity], {
      duration: 1.5,
      offset: new HeadingPitchRange(CesiumMath.toRadians(-35), CesiumMath.toRadians(-30), 40_000_000)
    });
  }
}

// Cislunar distances are visually compressed so Earth, Moon, and transfer arc fit in one scene.
function projectForCislunarDisplay(position: Vector3Meters): Cartesian3 {
  const magnitude = Math.hypot(position.x, position.y, position.z);

  if (magnitude <= EARTH_RADIUS_METERS * 1.4) {
    return Cartesian3.fromElements(position.x, position.y, position.z);
  }

  const unit = {
    x: position.x / magnitude,
    y: position.y / magnitude,
    z: position.z / magnitude
  };
  const displayMagnitude =
    EARTH_RADIUS_METERS + (magnitude - EARTH_RADIUS_METERS) * MOON_DISTANCE_VISUAL_SCALE;

  return Cartesian3.fromElements(
    unit.x * displayMagnitude,
    unit.y * displayMagnitude,
    unit.z * displayMagnitude
  );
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
