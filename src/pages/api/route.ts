import type { APIRoute } from "astro";
import { DEFAULT_ROUTE_REQUEST, getMockRoute } from "@/lib/orbital/mockRoute";

export const prerender = true;

export const GET: APIRoute = () => {
  return Response.json(getMockRoute(DEFAULT_ROUTE_REQUEST));
};
