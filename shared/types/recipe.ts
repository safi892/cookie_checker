export type RecipeSuccessType = 'url' | 'selector' | 'response' | 'custom'

export interface RecipeDefinition {
  id?: string
  name: string
  category?: 'social' | 'ai' | 'streaming' | 'gaming' | 'productivity' | 'commerce' | 'seo' | 'other'
  hostname: string
  aliases?: string[]
  validationUrl: string
  successType: RecipeSuccessType
  successValue: string | null
  failureUrls?: string[]
  failureSelectors?: string[]
  requiredCookies?: string[]
  timeoutMs?: number
  description?: string
  isBuiltin?: boolean
  confidence?: number
}

export interface AutoDetectEvidence {
  unauthFinalUrl: string
  authFinalUrl: string
  unauthHttpStatus?: number
  authHttpStatus?: number
  redirectDivergence: boolean
  domDivergence: {
    authUniqueSelectors: string[]
    unauthUniqueSelectors: string[]
  }
  detectedAuthCookies: string[]
}

export interface AutoDetectResult {
  recipe: RecipeDefinition
  confidence: number
  evidence: AutoDetectEvidence
}
