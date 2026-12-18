import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"
import { useApp } from "@/state/store"

const Toaster = ({ ...props }: ToasterProps) => {
  const dark = useApp((s) => s.dark)
  return (
    <Sonner
      theme={dark ? "dark" : "light"}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4 text-destructive" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast !text-sm !font-normal !gap-2 !py-2.5 !px-3 [overflow-wrap:anywhere]",
          actionButton: "!bg-primary !text-primary-foreground !rounded-md !font-medium !h-6 !px-2",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
