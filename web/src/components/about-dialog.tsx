import { BugIcon, GitBranchIcon, GlobeIcon, ScrollIcon } from "@phosphor-icons/react"
import { Marble, SignatureStroke, Silk, Stardust } from "@/components/cosmos"
import { NibMark } from "@/components/nib"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { LINKS, openLink } from "@/lib/links"
import { isNative } from "@/lib/native"
import { setState, useApp } from "@/state/store"

const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties

export function AboutDialog() {
  const open = useApp((s) => s.aboutOpen)
  const version = useApp((s) => s.appInfo?.version)
  return (
    <Dialog open={open} onOpenChange={(o) => setState({ aboutOpen: o })}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[460px] [&>[data-slot=dialog-close]]:z-10 [&>[data-slot=dialog-close]]:text-white [&>[data-slot=dialog-close]_svg]:text-white [&>[data-slot=dialog-close]]:hover:bg-white/15">
        <Banner />
        <div className="flex flex-col gap-5 px-5 pt-4 pb-5">
          <div className="flex enter flex-col gap-1" style={stagger(0)}>
            <div className="flex items-baseline gap-2">
              <DialogTitle className="flex items-baseline gap-2 font-serif text-[26px] leading-none font-medium tracking-[-0.015em]">
                <NibMark className="h-[21px] translate-y-[2px] text-brand" />
                Smart Sign
              </DialogTitle>
              <span className="text-[13px] text-muted-foreground tabular-nums">
                {isNative && version ? `Version ${version}` : "Web demo"}
              </span>
            </div>
            <DialogDescription className="text-foreground">
              Fill in and sign PDFs on your Mac. Your files never leave it.
            </DialogDescription>
          </div>

          <div
            className="flex enter items-end justify-between gap-4 border-y py-3"
            style={stagger(1)}
          >
            <div className="flex flex-col">
              <span className="text-[13px]">Made by</span>
              <SignedName />
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openLink(LINKS.author)}
            >
              @gab-cat on GitHub
            </Button>
          </div>

          <div className="grid enter grid-cols-2 gap-2" style={stagger(2)}>
            <Button
              variant="outline"
              className="justify-start"
              onClick={() => openLink(LINKS.website)}
            >
              <GlobeIcon />
              Website
            </Button>
            <Button
              variant="outline"
              className="justify-start"
              onClick={() => openLink(LINKS.source)}
            >
              <GitBranchIcon />
              Source code
            </Button>
            <Button
              variant="outline"
              className="justify-start"
              onClick={() => openLink(LINKS.releases)}
            >
              <ScrollIcon />
              What’s new
            </Button>
            <Button
              variant="outline"
              className="justify-start"
              onClick={() => openLink(LINKS.issue)}
            >
              <BugIcon />
              Report a problem
            </Button>
          </div>

          <p className="enter text-[13px] leading-relaxed" style={stagger(3)}>
            Thanks to pdf.js and pdf-lib for reading and writing PDFs, React,
            Base UI and Phosphor for the interface, and Inter and Apple’s New York
            for the text.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** "Gab" written out in a handwriting font, inked from left to right. */
function SignedName() {
  return (
    <span
      aria-label="Gab"
      className="signature-ink -mb-1 font-['Snell_Roundhand','Apple_Chancery',cursive] text-[42px] leading-none text-brand"
    >
      Gab
    </span>
  )
}

/** A strip of the brand sky: the star stream, two planets and the signature stroke drawn across. */
function Banner() {
  return (
    <div aria-hidden className="relative aspect-[3/1] w-full overflow-hidden">
      <Silk />
      <Stardust count={260} seed={9} />
      <Marble
        kind="ember"
        className="planet-art absolute top-[26%] left-[6%] size-[112px]"
      />
      <Marble
        kind="pearl"
        className="planet-art absolute right-[9%] bottom-[12%] size-[24px]"
      />
      <SignatureStroke
        className="absolute top-[28%] left-[31%] aspect-[620/160] w-[62%]"
        delay={250}
        duration={1400}
      />
    </div>
  )
}
