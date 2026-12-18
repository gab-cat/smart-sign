import { callNative, isNative } from "@/lib/native"

export const LINKS = {
  website: "https://gab-cat.github.io/smart-sign/",
  source: "https://github.com/gab-cat/smart-sign",
  releases: "https://github.com/gab-cat/smart-sign/releases",
  issue: "https://github.com/gab-cat/smart-sign/issues/new",
  author: "https://github.com/gab-cat",
} as const

/** Opens one of the project's pages in the browser. */
export function openLink(url: string) {
  if (isNative) return callNative<boolean>("openLink", { url }).catch(() => false)
  window.open(url, "_blank", "noopener,noreferrer")
  return Promise.resolve(true)
}
