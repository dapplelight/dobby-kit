import { avatar, type AvatarLoadingStatus } from "@ui-sdk/core/avatar"
import { Image, View } from "react-native"
import {
  createParts,
  hostElementOf,
  useHandle,
  usePart,
  type PartProps,
} from "./use-primitive"

const parts = createParts(avatar, { root: View, fallback: View })

// Until it loads, the image keeps a 1px box, so it still loads.
const hiddenImage = {
  position: "absolute",
  width: 1,
  height: 1,
  opacity: 0,
} as const

type AvatarImageState = { loadingStatus: AvatarLoadingStatus }

/**
 * The root: a box for the image and its fallback.
 * @stable
 */
const Avatar = parts.Root

/**
 * An `Image`, hidden until it loads. Core follows its `source` through the image's `onLoadStart`, `onLoad` and `onError`.
 * @stable
 */
function AvatarImage({
  source,
  style,
  onLoad,
  onError,
  onLoadStart,
  ...props
}: PartProps<typeof Image, AvatarImageState>) {
  const handle = useHandle(avatar)
  const element = hostElementOf(handle, "image", {})
  const uri =
    source && typeof source === "object" && "uri" in source
      ? source.uri
      : source
        ? String(source)
        : undefined
  if (uri) {
    element.setAttribute("src", uri)
  } else {
    element.removeAttribute("src")
  }
  const tell = (type: string, event: unknown) =>
    element.dispatchEvent({ type, nativeEvent: event } as unknown as Event)
  return usePart(
    handle,
    "image",
    {},
    {
      ...props,
      source,
      style: (state: AvatarImageState) => [
        state.loadingStatus === "loaded" ? undefined : hiddenImage,
        typeof style === "function" ? style(state) : style,
      ],
      onLoadStart: () => {
        onLoadStart?.()
        tell("loadstart", undefined)
      },
      onLoad: (event: Parameters<NonNullable<typeof onLoad>>[0]) => {
        onLoad?.(event)
        tell("load", event)
      },
      onError: (event: Parameters<NonNullable<typeof onError>>[0]) => {
        onError?.(event)
        tell("error", event)
      },
    },
    Image
  )
}

/**
 * Shown while there's no loaded image, after its `delay`.
 * @stable
 */
const AvatarFallback = parts.Fallback

export type {
  AvatarFallbackProps,
  AvatarLoadingStatus,
  AvatarLoadingStatusChangeReason,
  AvatarOptions,
  AvatarPrimitive,
  AvatarState,
} from "@ui-sdk/core/avatar"

export { Avatar, AvatarFallback, AvatarImage }
