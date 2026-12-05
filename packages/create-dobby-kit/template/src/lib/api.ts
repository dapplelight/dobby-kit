import { createApiClient } from "@dobbykit/lib/api"

export const api = createApiClient({
  baseUrl: import.meta.env.VITE_API_BASE ?? "/api",
})

export { ApiError, AuthError } from "@dobbykit/lib/api"
