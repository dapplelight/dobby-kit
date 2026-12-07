"use client"

/**
 * Themed, responsive, printable QR code card with optional standalone SVG export.
 */

import { Download } from "lucide-react"
import * as React from "react"
import { useLabels } from "../../lib/labels.js"
import {
  encodeQr,
  normalizeErrorCorrectionLevel,
  QR_CAPACITY_BYTES,
  QR_QUIET_ZONE,
  QrCapacityError,
  type QrErrorCorrectionCode,
  type QrErrorCorrectionLevel,
  type QrErrorCorrectionName,
  type QrMatrix,
  qrMatrixToPath,
  renderQrSvg,
} from "../../lib/qr.js"
import { cn } from "../../lib/utils.js"
import { Alert, AlertDescription, AlertTitle } from "./alert.js"
import { Button } from "./button.js"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./card.js"
import { EmptyState } from "./empty-state.js"
import { Skeleton } from "./skeleton.js"

const DEFAULT_QR_SIZE = 224
const DEFAULT_FILENAME = "qr-code.svg"

export interface QrCodeProps extends Omit<React.ComponentProps<"div">, "title"> {
  /** Text or URL payload to encode. Blank strings render the empty state. */
  value: string
  /**
   * Error-correction level: `"low"`, `"medium"`, `"quartile"`, `"high"`
   * (or `"L"`, `"M"`, `"Q"`, `"H"`). Defaults to `"medium"`.
   */
  level?: QrErrorCorrectionLevel
  /** Preferred QR square size in pixels; shrinks fluidly on narrow screens. Defaults to `224`. */
  size?: number
  /** Accessible label applied to the SVG (`role="img"`). Defaults to `labels.qrCodeLabel`. */
  label?: string
  /** Optional heading rendered above the QR code. */
  title?: React.ReactNode
  /** Optional supporting text rendered below the QR code. */
  caption?: React.ReactNode
  /** Render the optional "Download SVG" control. Defaults to `false`. */
  downloadable?: boolean
  /** Filename for the downloaded SVG. Defaults to `"qr-code.svg"`. */
  filename?: string
  /** Override text for the download button. Defaults to `labels.qrDownloadSvg`. */
  downloadLabel?: string
  /** Show a square loading skeleton with `aria-busy="true"` instead of the QR code. */
  loading?: boolean
  /** Override title for the empty state when `value` is blank. */
  emptyTitle?: React.ReactNode
  /** Override description for the empty state when `value` is blank. */
  emptyDescription?: React.ReactNode
  /** Override title for the capacity error alert. */
  errorTitle?: React.ReactNode
  /** Override description for the capacity error alert. */
  errorDescription?: React.ReactNode
  /** Called with the standalone SVG string and filename when the download button is activated. */
  onDownload?: (svg: string, filename: string) => void
}

function triggerSvgDownload(svg: string, filename: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.rel = "noopener"
  link.click()
  queueMicrotask(() => {
    URL.revokeObjectURL(url)
  })
}

function QrCode({
  value,
  level = "medium",
  size = DEFAULT_QR_SIZE,
  label,
  title,
  caption,
  downloadable = false,
  filename = DEFAULT_FILENAME,
  downloadLabel,
  loading = false,
  emptyTitle,
  emptyDescription,
  errorTitle,
  errorDescription,
  onDownload,
  className,
  ...props
}: QrCodeProps) {
  const labels = useLabels()
  const normalizedLevel = normalizeErrorCorrectionLevel(level)
  const pixelSize = Math.max(96, Math.floor(size))
  const isEmpty = !loading && value.trim().length === 0

  const encoded = React.useMemo<{ matrix: QrMatrix | null; error: QrCapacityError | null }>(() => {
    if (loading || value.trim().length === 0) {
      return { matrix: null, error: null }
    }
    try {
      return { matrix: encodeQr(value, normalizedLevel), error: null }
    } catch (err) {
      if (err instanceof QrCapacityError) {
        return { matrix: null, error: err }
      }
      throw err
    }
  }, [loading, value, normalizedLevel])

  const state = loading ? "loading" : isEmpty ? "empty" : encoded.error ? "error" : "ready"
  const accessibleLabel = label ?? labels.qrCodeLabel
  const resolvedDownloadLabel = downloadLabel ?? labels.qrDownloadSvg
  const resolvedFilename = filename.trim().length > 0 ? filename.trim() : DEFAULT_FILENAME

  const pathData = React.useMemo(
    () => (encoded.matrix ? qrMatrixToPath(encoded.matrix, QR_QUIET_ZONE) : ""),
    [encoded.matrix],
  )

  const handleDownload = React.useCallback(() => {
    if (!encoded.matrix) return
    const svg = renderQrSvg(encoded.matrix, {
      quietZone: QR_QUIET_ZONE,
      foreground: "#000000",
      background: "#ffffff",
      size: Math.max(pixelSize, 256),
    })
    onDownload?.(svg, resolvedFilename)
    triggerSvgDownload(svg, resolvedFilename)
  }, [encoded.matrix, onDownload, pixelSize, resolvedFilename])

  const viewBoxSize = encoded.matrix ? encoded.matrix.size + QR_QUIET_ZONE * 2 : 0

  return (
    <Card
      data-slot="qr-code"
      data-state={state}
      data-level={normalizedLevel}
      aria-busy={loading || undefined}
      className={cn(
        "w-full max-w-full min-w-0 gap-3 py-3 sm:w-fit sm:max-w-full sm:gap-4 sm:py-4 break-inside-avoid print:w-fit print:break-inside-avoid print:bg-white print:text-black print:shadow-none print:ring-0",
        className,
      )}
      {...props}
    >
      {title ? (
        <CardHeader className="min-w-0 px-3 sm:px-4">
          <CardTitle className="min-w-0 break-words">{title}</CardTitle>
        </CardHeader>
      ) : null}

      <CardContent className="flex min-w-0 flex-col items-center gap-3 px-3 sm:px-4">
        {loading ? (
          <Skeleton
            data-slot="qr-code-skeleton"
            className="mx-auto aspect-square w-full max-w-full rounded-lg"
            style={{ maxWidth: `${pixelSize}px` }}
          />
        ) : isEmpty ? (
          <EmptyState
            size="section"
            title={emptyTitle ?? labels.qrEmptyTitle}
            description={emptyDescription ?? labels.qrEmptyDescription}
            className="w-full min-w-0 break-words"
          />
        ) : encoded.error ? (
          <Alert
            variant="destructive"
            data-slot="qr-code-error"
            className="w-full min-w-0 break-words"
          >
            <AlertTitle className="break-words">{errorTitle ?? labels.qrErrorTitle}</AlertTitle>
            <AlertDescription className="break-words">
              {errorDescription ?? labels.qrErrorDetail}
            </AlertDescription>
          </Alert>
        ) : encoded.matrix ? (
          <div
            data-slot="qr-code-frame"
            className="mx-auto aspect-square w-full max-w-full min-w-0 overflow-hidden rounded-lg border border-border-default bg-bg-base text-text-primary print:border-0 print:bg-white print:text-black [print-color-adjust:exact]"
            style={{ maxWidth: `${pixelSize}px` }}
          >
            <svg
              data-slot="qr-code-svg"
              role="img"
              aria-label={accessibleLabel}
              viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
              shapeRendering="crispEdges"
              className="block size-full max-w-full"
            >
              <rect
                width={viewBoxSize}
                height={viewBoxSize}
                className="fill-bg-base print:fill-white"
              />
              <path d={pathData} className="fill-text-primary print:fill-black" />
            </svg>
          </div>
        ) : null}

        {caption ? (
          <CardDescription
            data-slot="qr-code-caption"
            className="w-full min-w-0 break-words text-center sm:text-left"
          >
            {caption}
          </CardDescription>
        ) : null}
      </CardContent>

      {downloadable && state === "ready" ? (
        <CardFooter
          data-slot="qr-code-actions"
          data-print-hide=""
          className="justify-center px-3 py-3 sm:justify-start sm:px-4 sm:py-3 print:hidden"
        >
          <Button
            type="button"
            variant="outline"
            size="touch"
            onClick={handleDownload}
            className="w-full min-h-11 sm:h-8 sm:min-h-0 sm:w-auto sm:gap-1.5 sm:px-2.5"
          >
            <Download aria-hidden="true" data-icon="inline-start" />
            {resolvedDownloadLabel}
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}

export {
  encodeQr,
  normalizeErrorCorrectionLevel,
  QR_CAPACITY_BYTES,
  QR_QUIET_ZONE,
  QrCapacityError,
  QrCode,
  type QrErrorCorrectionCode,
  type QrErrorCorrectionLevel,
  type QrErrorCorrectionName,
  type QrMatrix,
  qrMatrixToPath,
  renderQrSvg,
}
