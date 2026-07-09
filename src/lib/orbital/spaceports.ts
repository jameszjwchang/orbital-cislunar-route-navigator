import type { LaunchSite } from "./types";

export const SPACEPORTS: LaunchSite[] = [
  {
    id: "kennedy-space-center",
    name: "Kennedy Space Center",
    country: "United States",
    latitudeDeg: 28.5729,
    longitudeDeg: -80.649,
    notes: "Historic crewed launch site on Florida's Space Coast."
  },
  {
    id: "cape-canaveral",
    name: "Cape Canaveral",
    country: "United States",
    latitudeDeg: 28.3922,
    longitudeDeg: -80.6077,
    notes: "Major orbital launch range adjacent to Kennedy Space Center."
  },
  {
    id: "vandenberg",
    name: "Vandenberg Space Force Base",
    country: "United States",
    latitudeDeg: 34.742,
    longitudeDeg: -120.5724,
    notes: "Commonly used for polar and sun-synchronous trajectories."
  },
  {
    id: "starbase-boca-chica",
    name: "Starbase / Boca Chica",
    country: "United States",
    latitudeDeg: 25.9972,
    longitudeDeg: -97.1566,
    notes: "Gulf Coast launch and test site near Brownsville, Texas."
  },
  {
    id: "baikonur",
    name: "Baikonur Cosmodrome",
    country: "Kazakhstan",
    latitudeDeg: 45.965,
    longitudeDeg: 63.305,
    notes: "Long-running launch complex used for crewed and uncrewed missions."
  },
  {
    id: "kourou",
    name: "Guiana Space Centre, Kourou",
    country: "French Guiana",
    latitudeDeg: 5.236,
    longitudeDeg: -52.768,
    notes: "Near-equatorial launch site with favorable eastward rotation boost."
  },
  {
    id: "wenchang",
    name: "Wenchang Space Launch Site",
    country: "China",
    latitudeDeg: 19.6145,
    longitudeDeg: 110.951,
    notes: "Coastal launch site used for large Chinese launch vehicles."
  },
  {
    id: "tanegashima",
    name: "Tanegashima Space Center",
    country: "Japan",
    latitudeDeg: 30.3752,
    longitudeDeg: 130.9601,
    notes: "Japan's largest launch complex, located on Tanegashima Island."
  },
  {
    id: "satish-dhawan",
    name: "Satish Dhawan Space Centre",
    country: "India",
    latitudeDeg: 13.7199,
    longitudeDeg: 80.2304,
    notes: "India's primary orbital launch center on Sriharikota island."
  }
];

export function getSpaceportById(id: string): LaunchSite {
  const site = SPACEPORTS.find((spaceport) => spaceport.id === id);

  if (!site) {
    throw new Error(`Unknown launch site: ${id}`);
  }

  return site;
}
