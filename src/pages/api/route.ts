import type { APIRoute } from "astro";
import { serverIssRecord } from "@/lib/issSource";
import { buildIssGroundLaunchRoute } from "@/lib/orbital/issLaunchRoute";
import { DEFAULT_ROUTE_REQUEST } from "@/lib/orbital/routePlanner";


export const prerender = true;

export const GET: APIRoute = async () => {
  const request = {
    ...DEFAULT_ROUTE_REQUEST,
    departureTimeIso: new Date().toISOString()
  };
  const route = buildIssGroundLaunchRoute(await serverIssRecord(), request);

  return Response.json(route);
};
