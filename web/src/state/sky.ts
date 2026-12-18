import { save } from "@/lib/persist"
import type { SkyArt } from "@/lib/types"
import { setState } from "./store"

/** The pictures the sidebar can show behind its top (components/night-sky.tsx), as Settings and the menus name them. */
export const SKY_ARTS: { id: SkyArt; name: string }[] = [
  { id: "stars", name: "Starry night" },
  { id: "stream", name: "Star stream" },
  { id: "planets", name: "Planets" },
  { id: "aurora", name: "Aurora" },
  { id: "constellations", name: "Constellations" },
  { id: "moon", name: "Moonrise" },
  { id: "off", name: "None" },
]

export function pickSkyArt(art: SkyArt) {
  setState({ skyArt: art })
  save("skyArt", art)
}
