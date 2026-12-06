import {
  rating,
  ratingItemValues,
  type RatingController,
  type RatingItemState,
  type RatingOptions,
  type RatingState,
} from "@ui-sdk/core/rating"
import * as React from "react"
import { Pressable, View } from "react-native"
import { usePart, usePrimitive, type PartProps } from "./use-primitive"

const ItemContext = React.createContext<{ index: number; step: number } | null>(
  null
)

/**
 * A score picked from a row of stars, a radio per star or half star. Its
 * children render once per star, and a press on a star's radio rates it. It
 * keeps its score in state, with no hidden native input, so `name`, `form` and
 * `required` are accepted and ignored. There is no preview: native has no hover.
 * @experimental
 */
function Rating({
  value,
  defaultValue,
  onValueChange,
  max = 5,
  step = 1,
  deselectable,
  disabled,
  readOnly,
  required,
  name,
  form,
  loop,
  getValueLabel,
  controller,
  debug,
  children,
  ...props
}: RatingOptions &
  Omit<
    PartProps<typeof View, RatingState>,
    "defaultValue" | "onChange" | "onSelect" | "children"
  > & {
    children?: React.ReactNode
  }) {
  const control = usePrimitive(rating, {
    value,
    defaultValue,
    onValueChange,
    max,
    step,
    deselectable,
    disabled,
    readOnly,
    required,
    name,
    form,
    loop,
    getValueLabel,
    controller: controller as RatingController | undefined,
    debug,
  })
  const stars = Array.from({ length: max }, (_, at) => (
    <ItemContext.Provider key={at} value={{ index: at + 1, step }}>
      {children ?? <RatingItem />}
    </ItemContext.Provider>
  ))
  return usePart(control, "root", {}, { ...props, children: stars }, View)
}

// The radios split their star between them, over its icon.
function RatingRadio({
  value,
  at,
  parts,
}: {
  value: string
  at: number
  parts: number
}) {
  return usePart(
    rating,
    "radio",
    { value },
    {
      style: {
        position: "absolute",
        top: 0,
        bottom: 0,
        left: `${(at / parts) * 100}%`,
        width: `${100 / parts}%`,
      },
    },
    Pressable
  )
}

/**
 * One star. Put its icon inside: the state says how full it is, and the
 * radios that pick its score sit over it.
 * @experimental
 */
function RatingItem({
  children,
  ...props
}: PartProps<typeof View, RatingItemState>) {
  const item = React.useContext(ItemContext)
  if (!item) {
    throw new Error("RatingItem must be used inside <Rating>.")
  }
  const scores = ratingItemValues(item.index, item.step)
  const radios = scores.map((score, at) => (
    <RatingRadio
      key={score}
      value={String(score)}
      at={at}
      parts={scores.length}
    />
  ))
  return usePart(
    rating,
    "item",
    { index: item.index },
    {
      ...props,
      children: (state: RatingItemState) => (
        <>
          {typeof children === "function" ? children(state) : children}
          {radios}
        </>
      ),
    },
    View
  )
}

export { createRatingController } from "@ui-sdk/core/rating"
export type {
  RatingApi,
  RatingChangeOptions,
  RatingController,
  RatingItemProps,
  RatingItemState,
  RatingOptions,
  RatingPrimitive,
  RatingState,
  RatingValueChangeReason,
} from "@ui-sdk/core/rating"

export { Rating, RatingItem }
