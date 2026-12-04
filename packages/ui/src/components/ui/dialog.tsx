"use client"

// A dialog on UI SDK's dialog behaviour: focus is trapped and returns to the trigger, Escape or
// an outside press closes it. `presentation="auto"` is a bottom sheet on a phone (narrow screen,
// touch) and the centred dialog elsewhere, decided each time it opens.
// Recipe: popup + focus-trap + dismiss
import {
  DialogBackdrop,
  DialogClose as DialogClosePrimitive,
  DialogContent as DialogContentPrimitive,
  DialogDescription as DialogDescriptionPrimitive,
  Dialog as DialogPrimitive,
  DialogTitle as DialogTitlePrimitive,
  DialogTrigger as DialogTriggerPrimitive,
} from "@ui-sdk/react/dialog"
import { XIcon } from "lucide-react"
import * as React from "react"
import { useLabels } from "../../lib/labels.js"
import { PopupHostContext } from "../../lib/popup-host.js"
import { SHEET_HANDLE, SHEET_SURFACE, sheetPadding } from "../../lib/sheet.js"
import { cn } from "../../lib/utils.js"
import { Button } from "./button.js"

function Dialog(props: React.ComponentProps<typeof DialogPrimitive>) {
  return <DialogPrimitive {...props} />
}

function DialogTrigger(props: React.ComponentProps<typeof DialogTriggerPrimitive>) {
  return <DialogTriggerPrimitive {...props} />
}

/** UI SDK renders dialogs in the top layer; this is kept so imports keep working. */
function DialogPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

function DialogClose(props: React.ComponentProps<typeof DialogClosePrimitive>) {
  return <DialogClosePrimitive data-slot="dialog-close" {...props} />
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogBackdrop>) {
  return (
    <DialogBackdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-ending-style:animate-out data-ending-style:fade-out-0",
        className,
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: Omit<React.ComponentProps<typeof DialogContentPrimitive>, "children"> & {
  showCloseButton?: boolean
  children?: React.ReactNode
}) {
  const l = useLabels()
  // Where Combobox and Drawer popups opened in this dialog portal to.
  const [popupHost, setPopupHost] = React.useState<HTMLElement | null>(null)
  return (
    <>
      <DialogOverlay />
      <DialogContentPrimitive
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 m-0 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border-0 bg-bg-surface p-4 text-sm text-text-primary ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-ending-style:animate-out data-ending-style:fade-out-0 data-ending-style:zoom-out-95",
          SHEET_SURFACE,
          sheetPadding(1),
          SHEET_HANDLE,
          className,
        )}
        {...props}
      >
        <PopupHostContext.Provider value={popupHost}>{children}</PopupHostContext.Provider>
        {/* Out of the grid's flow, so it adds no gap. A drag in a popup must not move a sheet. */}
        <div
          ref={setPopupHost}
          data-slot="dialog-popup-host"
          data-drawer-no-drag=""
          className="absolute top-0 left-0"
        />
        {showCloseButton && (
          <DialogClosePrimitive
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                // In a sheet the hit area grows to 48px; the icon stays the same size.
                className="absolute top-2 right-2 in-data-[presentation=sheet]:after:absolute in-data-[presentation=sheet]:after:-inset-2.5"
                size="icon-sm"
              />
            }
          >
            <XIcon />
            <span className="sr-only">{l.close}</span>
          </DialogClosePrimitive>
        )}
      </DialogContentPrimitive>
    </>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="dialog-header" className={cn("flex flex-col gap-2", className)} {...props} />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  const l = useLabels()
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-bg-elevated/50 p-4 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogClosePrimitive render={<Button variant="outline" />}>{l.close}</DialogClosePrimitive>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogTitlePrimitive>) {
  return (
    <DialogTitlePrimitive
      data-slot="dialog-title"
      className={cn("text-base leading-none font-medium", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogDescriptionPrimitive>) {
  return (
    <DialogDescriptionPrimitive
      data-slot="dialog-description"
      className={cn(
        "text-sm text-text-muted *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-text-primary",
        className,
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
