# Navigator interface

The planner has three views. A search produces choices inside Plan. Routes and
Details remain disabled until a user explicitly selects a successful journey.
Selecting a journey opens Details; Routes retains the comparison list. Returning
to Plan preserves the selection until an input changes. Input edits, another
search, preference changes, and failed replacement routes invalidate the old
selection and return to Plan. Async results are checked against the request
sequence before they can update the interface.

`src/lib/navigatorState.ts` owns the view/selection invariant. Route computation
and Cesium integration remain in `src/scripts/cesium/initCesium.ts`. Components
separate trip inputs, vehicle parameters, choices, details, map tools, and tracking.

## Adding destinations and models

- Register destination presentation, availability, and solver mapping in
  `src/lib/navigationCatalog.ts`. Surface entries can carry Moon-fixed latitude
  and longitude. Unimplemented entries must have no solver mapping.
- Implement and validate the relevant solver before marking a destination as
  calculated. Extend the orbital request types and explicit dispatch in
  `src/lib/orbital/routePlanner.ts` as needed. A catalog entry alone does not add
  physical capability. Unknown or mismatched destinations must be rejected.
- Add launch-site geometry in `src/lib/orbital/spaceports.ts`; this populates both
  the origin picker and map markers. These sites represent geometric starting
  points, not verified pad/rocket operational compatibility.
- Register rocket and spacecraft presets and supported destination IDs in the
  navigation catalog. The selectors and preset application use these entries.
  A new rocket also requires extending the currently Falcon-specific orbital
  vehicle type, normalization, and ascent reporting; different stage architecture
  requires an appropriate ascent solver. Do not relabel Falcon physics as another
  rocket. Lunar landing will require a lander model and descent solver.
- Add journey leg labels/descriptions in `updateJourney` for new solver leg types.
  The itinerary uses the computed legs and focuses their actual trajectory points.

Candidate cards show estimated launch-to-intercept duration and dates. Selection
refines the chosen trajectory (or reuses the already calculated winning route).
The shortest-flight objective is not earliest arrival. Lowest transfer delta-v
ranks the transfer maneuver requirement, not total launch fuel consumption.
Launch and spacecraft fuel remain separately accounted for in expanded details.

Moon overview retains its conceptual visualization with an explicit selection
step and no arrival estimate. It does not claim lunar orbit insertion or landing.
Tiangong, lunar orbit, and lunar surface planning remain unavailable.

The mobile planner is a scrollable bottom sheet that can be minimized to reveal
the globe. Camera focus and layer controls belong to the map, independently of
the current sidebar view. The ISS toolbar control contains the modeled position,
snapshot provenance, network status, and orbit-trail legend; these do not appear
in any sidebar view. Trip endpoints show From above To, each with an inline selector.


## Visual style and ascent advisories

Keep the original mission-console treatment: square corners, thin outlines,
uppercase navigation labels, dark surfaces, and restrained cyan accents. Body
copy and route timing stay readable. Full-route camera fitting and automatic
route framing are intentionally removed; departure, destination, Earth, and
individual journey-stage focus remain available.

A successful route with an ascent-limit exceedance shows an expandable advisory
in Details, with peak and target values visible in its summary. Solver failures
still use the planner's error message. Max-Q exceedance alone is not classified
as a route-computation failure, nor as proof of physical vehicle safety.

The existing Max-Q throttle command is reactive: target pressure divided by
current pressure, capped at full throttle and bounded by engine minimum throttle.
It does not reduce thrust before the target is exceeded and cannot undo acquired
speed immediately. Exceedance does not establish minimum-throttle saturation.
The numerical behavior is unchanged by the warning correction.

To improve pressure control, implement and validate anticipatory ascent guidance
using pressure trend or forward propagation, record commanded/applied throttle
and saturation around the pressure peak, and distinguish feasible target tracking
from physically unachievable requests. Validate insertion success, pressure
peaks, fuel use, and time-step convergence over multiple payloads and launch
conditions. Rendezvous ranking preferences do not change this ascent controller.
