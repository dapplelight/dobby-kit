import { createApiClient } from "@dobbykit/kit-lib/api"

export const api = createApiClient({
  baseUrl: import.meta.env.VITE_API_BASE ?? "/api",
})

export { ApiError, AuthError } from "@dobbykit/kit-lib/api"
