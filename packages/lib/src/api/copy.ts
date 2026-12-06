/**
 * Default user-facing copy for every code in ERROR_CODES.
 *
 * Dobby Kit owns these codes, so it ships working copy for them; an app overrides
 * the ones its product needs to phrase differently and adds its own codes:
 *
 *   export const COPY = {
 *     ...DEFAULT_ERROR_COPY,
 *     RATE_LIMITED: { title: "Easy there", detail: "Search again shortly.", action: "wait" },
 *     PROVIDER_UNAVAILABLE: { ... },
 *   } satisfies Record<ErrorCode | AppErrorCode, ErrorCopy>
 *
 * A new Dobby Kit code arrives with its default; a new app code still fails the
 * build until it has copy. Wording is product-neutral on purpose — no product
 * nouns, no blame.
 */

import type { ErrorCode } from "./codes.js"

/** What the UI should offer. "wait" pairs with ApiError.retryAfter. */
export type ErrorAction = "retry" | "wait" | "edit" | "sign_in" | "go_back"

/**
 * Generic over the action, so an app can add its own: `ErrorCopy<ErrorAction |
 * "new_search">`. The spread defaults still fit, since ErrorAction is a subset.
 */
export type ErrorCopy<A extends string = ErrorAction> = { title: string; detail: string; action: A }

export const DEFAULT_ERROR_COPY: Record<ErrorCode, ErrorCopy> = {
  VALIDATION_FAILED: {
    title: "Check the highlighted fields",
    detail: "Some of what you entered needs another look.",
    action: "edit",
  },
  INVALID_JSON: {
    title: "We couldn't read that",
    detail: "The request was malformed. Try again.",
    action: "retry",
  },
  RATE_LIMITED: {
    title: "Too many requests",
    detail: "Wait a moment, then try again.",
    action: "wait",
  },
  RATE_LIMIT_UNAVAILABLE: {
    title: "Temporarily unavailable",
    detail: "Try again in a moment.",
    action: "retry",
  },
  MAINTENANCE: {
    title: "Down for maintenance",
    detail: "We'll be back shortly. Try again in a few minutes.",
    action: "wait",
  },
  INTERNAL_ERROR: {
    title: "Something went wrong",
    detail: "It's on our side. Try again in a moment.",
    action: "retry",
  },
  BAD_REQUEST: {
    title: "We couldn't do that",
    detail: "The request wasn't valid. Try again.",
    action: "retry",
  },
  UNAUTHORIZED: {
    title: "Sign in to continue",
    detail: "Your session has ended or you're not signed in.",
    action: "sign_in",
  },
  FORBIDDEN: {
    title: "You don't have access",
    detail: "Your account can't open this.",
    action: "go_back",
  },
  NOT_FOUND: {
    title: "Not found",
    detail: "It may have been moved or deleted.",
    action: "go_back",
  },
  METHOD_NOT_ALLOWED: {
    title: "We couldn't do that",
    detail: "That action isn't available here.",
    action: "go_back",
  },
  CONFLICT: {
    title: "Something changed",
    detail: "This was updated elsewhere. Refresh and try again.",
    action: "retry",
  },
  GONE: { title: "No longer available", detail: "This has been removed.", action: "go_back" },
  PAYLOAD_TOO_LARGE: { title: "Too large", detail: "Try something smaller.", action: "edit" },
  UNPROCESSABLE: {
    title: "We couldn't process that",
    detail: "Check what you entered and try again.",
    action: "edit",
  },
  HTTP_ERROR: { title: "Something went wrong", detail: "Try again in a moment.", action: "retry" },
  INVALID_PAYLOAD: {
    title: "We couldn't read that",
    detail: "The request was malformed. Try again.",
    action: "retry",
  },
  TIMEOUT: {
    title: "That took too long",
    detail: "It was stopped before it finished. Try again.",
    action: "retry",
  },
  APPROVAL_REQUIRED: {
    title: "Needs your approval",
    detail: "Nothing was changed. Approve it, then try again.",
    action: "retry",
  },
  APPROVAL_DECLINED: {
    title: "Not approved",
    detail: "Nothing was changed.",
    action: "go_back",
  },
  APPROVAL_PENDING: {
    title: "Waiting for your approval",
    detail: "Nothing was changed yet. Approve or deny it in your approvals.",
    action: "retry",
  },
  BAD_INPUT: {
    title: "Check what you entered",
    detail: "Some of the details weren't valid, so nothing was started.",
    action: "edit",
  },
  JOB_FAILED: {
    title: "That didn't finish",
    detail: "It stopped after several tries. Try again later.",
    action: "retry",
  },
  UNKNOWN_JOB: {
    title: "We couldn't do that",
    detail: "That task isn't available. Try again later.",
    action: "go_back",
  },
  CANCELLED: {
    title: "Cancelled",
    detail: "It was stopped before it finished.",
    action: "go_back",
  },
  BUDGET_EXCEEDED: {
    title: "Limit reached",
    detail: "You've used up this allowance for now. Try again later.",
    action: "wait",
  },
  JOBS_NOT_CREATED: {
    title: "Something went wrong",
    detail: "It's on our side. Try again in a moment.",
    action: "retry",
  },
  DUPLICATE_JOB: {
    title: "Something went wrong",
    detail: "It's on our side. Try again in a moment.",
    action: "retry",
  },
  NO_BUDGET_STORE: {
    title: "Something went wrong",
    detail: "It's on our side. Try again in a moment.",
    action: "retry",
  },
  TOO_LARGE: { title: "File too large", detail: "Choose a smaller file.", action: "edit" },
  EMPTY: {
    title: "Empty file",
    detail: "That file has nothing in it. Choose another.",
    action: "edit",
  },
  TYPE_NOT_ALLOWED: {
    title: "File type not supported",
    detail: "Choose a file in one of the supported formats.",
    action: "edit",
  },
  TYPE_MISMATCH: {
    title: "File doesn't match its type",
    detail: "Its contents aren't what its name says. Choose the original file.",
    action: "edit",
  },
  BAD_KEY: {
    title: "We couldn't find that file",
    detail: "The file reference isn't valid.",
    action: "go_back",
  },
  QUOTA_EXCEEDED: {
    title: "Storage full",
    detail: "Delete some files to make room, then try again.",
    action: "go_back",
  },
  INVALID_PHONE: {
    title: "Check the phone number",
    detail: "Enter a mobile number, with the country code if it's outside India.",
    action: "edit",
  },
  INVALID_CODE: {
    title: "That code didn't match",
    detail: "Check the code in the message and try again.",
    action: "edit",
  },
  CODE_EXPIRED: {
    title: "That code has expired",
    detail: "Ask for a new code and try again.",
    action: "retry",
  },
  BAD_TOKEN: {
    title: "This link doesn't work",
    detail: "It may have expired. Open the latest link from your purchase email.",
    action: "go_back",
  },
  REDEEM_REFUSED: {
    title: "This purchase can't be unlocked here",
    detail: "It may already be unlocked on another account. Contact support if that's wrong.",
    action: "go_back",
  },
  TOO_MANY_ATTEMPTS: {
    title: "Too many tries",
    detail: "Ask for a new code to try again.",
    action: "retry",
  },
  OFFER_REFUSED: {
    title: "Offer not available",
    detail: "This offer has been used or isn't available to you.",
    action: "go_back",
  },
  PRESIGN_UNSUPPORTED: {
    title: "Upload unavailable",
    detail: "Uploads aren't set up here yet. Try again later.",
    action: "retry",
  },
  RESUMABLE_UNSUPPORTED: {
    title: "Large uploads unavailable",
    detail: "Try a smaller file, or try again later.",
    action: "edit",
  },
  invalid_token: {
    title: "Sign in to continue",
    detail: "Your access has expired or isn't valid.",
    action: "sign_in",
  },
  CAPTCHA_REQUIRED: {
    title: "Complete the check",
    detail: "Finish the bot check, then try again.",
    action: "retry",
  },
  CAPTCHA_FAILED: {
    title: "The check didn't pass",
    detail: "Try the bot check again.",
    action: "retry",
  },
  CAPTCHA_UNAVAILABLE: {
    title: "Temporarily unavailable",
    detail: "The bot check couldn't load. Try again in a moment.",
    action: "retry",
  },
  DISPOSABLE_EMAIL: {
    title: "Use a permanent email",
    detail: "Temporary email addresses can't be used here.",
    action: "edit",
  },
  AI_SPEND_CAP_EXCEEDED: {
    title: "AI limit reached",
    detail: "You've used this period's AI allowance. It resets soon.",
    action: "wait",
  },
  AI_SPEND_UNAVAILABLE: {
    title: "Temporarily unavailable",
    detail: "Try again in a moment.",
    action: "retry",
  },
  insufficient_scope: {
    title: "More access needed",
    detail: "Grant the requested permission, then try again.",
    action: "sign_in",
  },
}

const NETWORK_ERROR_COPY: ErrorCopy = {
  title: "You're offline",
  detail: "Check your connection and try again.",
  action: "retry",
}

/**
 * Copy for a code from an ApiError. Unknown or missing codes get the table's
 * INTERNAL_ERROR copy, else Dobby Kit's — so the UI always has something to show,
 * and the result's action may be one of Dobby Kit's even with an app table.
 */
export function errorCopy(code: string | undefined): ErrorCopy
export function errorCopy<A extends string>(
  code: string | undefined,
  copy: { readonly [code: string]: ErrorCopy<A> },
): ErrorCopy<A | ErrorAction>
export function errorCopy(
  code: string | undefined,
  copy: { readonly [code: string]: ErrorCopy<string> } = DEFAULT_ERROR_COPY,
): ErrorCopy<string> {
  const table = copy as Record<string, ErrorCopy<string> | undefined>
  if (code !== undefined && Object.hasOwn(table, code) && table[code]) return table[code]
  if (code === "NETWORK_ERROR") return NETWORK_ERROR_COPY
  return table.INTERNAL_ERROR ?? DEFAULT_ERROR_COPY.INTERNAL_ERROR
}
