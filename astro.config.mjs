import { defineConfig } from "astro/config";
import { fileURLToPath, URL } from "node:url";
import { viteStaticCopy } from "vite-plugin-static-copy";

const cesiumBuildPath = "node_modules/cesium/Build/Cesium";
const basePath = "/orbital-cislunar-route-navigator";

export default defineConfig({
  site: "https://jameszjwchang.github.io",
  base: basePath,
  vite: {
    define: {
      CESIUM_BASE_URL: JSON.stringify(`${basePath}/cesium`)
    },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url))
      }
    },
    plugins: [
      viteStaticCopy({
        targets: [
          { src: `${cesiumBuildPath}/Assets`, dest: "cesium" },
          { src: `${cesiumBuildPath}/ThirdParty`, dest: "cesium" },
          { src: `${cesiumBuildPath}/Workers`, dest: "cesium" },
          { src: `${cesiumBuildPath}/Widgets`, dest: "cesium" }
        ]
      })
    ]
  }
});
