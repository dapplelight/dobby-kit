import {
  pagination,
  type PaginationLinkProps,
  type PaginationLinkState,
  type PaginationStepState,
} from "@ui-sdk/core/pagination"
import { Pressable, Text, View } from "react-native"
import { createParts, usePart, type PartProps } from "./use-primitive"

const parts = createParts(pagination, {
  root: View,
  list: View,
  item: View,
  ellipsis: View,
})

/**
 * A landmark around the page buttons. Name it with `aria-label`. With
 * `getHref`, the parts are still buttons: native has no links, and an
 * `href` has nowhere to go, so `onPageChange` is how the app follows a page.
 * @stable
 */
const Pagination = parts.Root

/**
 * The list of pages and steps. Its children can be a function of the state,
 * whose `items` are the pages to show.
 * @stable
 */
const PaginationList = parts.List

/**
 * One entry in the list, around a page, a step or an ellipsis.
 * @stable
 */
const PaginationItem = parts.Item

/**
 * A page. The current one is `selected`. Shows its number unless it has children.
 * @stable
 */
function PaginationLink({
  page,
  children,
  ...props
}: PartProps<typeof Pressable, PaginationLinkState> & PaginationLinkProps) {
  return usePart(
    pagination,
    "link",
    { page, id: String(page) },
    { ...props, children: children ?? <Text>{page}</Text> },
    Pressable
  )
}

type StepProps = PartProps<typeof Pressable, PaginationStepState>

/**
 * Goes to the previous page. Disabled on the first page, where it stays focusable.
 * @stable
 */
function PaginationPrevious(props: StepProps) {
  return usePart(pagination, "previous", {}, props, Pressable)
}

/**
 * Goes to the next page. Disabled on the last page, where it stays focusable.
 * @stable
 */
function PaginationNext(props: StepProps) {
  return usePart(pagination, "next", {}, props, Pressable)
}

/**
 * Goes to the first page. Disabled there.
 * @stable
 */
function PaginationFirst(props: StepProps) {
  return usePart(pagination, "first", {}, props, Pressable)
}

/**
 * Goes to the last page. Disabled there.
 * @stable
 */
function PaginationLast(props: StepProps) {
  return usePart(pagination, "last", {}, props, Pressable)
}

/**
 * A gap in the range. Hidden from screen readers, since the pages around it
 * say which pages there are. Shows "…" unless it has children.
 * @stable
 */
function PaginationEllipsis({ children, ...props }: PartProps<typeof View>) {
  return (
    <parts.Ellipsis {...props}>{children ?? <Text>…</Text>}</parts.Ellipsis>
  )
}

export {
  createPaginationController,
  paginationRange,
} from "@ui-sdk/core/pagination"
export type {
  PaginationChangeOptions,
  PaginationController,
  PaginationLinkProps,
  PaginationLinkState,
  PaginationOptions,
  PaginationPageChangeReason,
  PaginationPrimitive,
  PaginationRangeItem,
  PaginationRangeOptions,
  PaginationState,
  PaginationStepState,
} from "@ui-sdk/core/pagination"

export {
  Pagination,
  PaginationEllipsis,
  PaginationFirst,
  PaginationItem,
  PaginationLast,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
}
