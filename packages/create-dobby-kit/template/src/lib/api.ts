import { createApiClient } from "@dobby-ai/kit-lib/api"

export const api = createApiClient({
  baseUrl: import.meta.env.VITE_API_BASE ?? "/api",
})

export { ApiError, AuthError } from "@dobby-ai/kit-lib/api"
