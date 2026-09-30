import { saveCustomProfile } from '../../utils/profiles'
import type { RecipeDefinition } from '#shared/types/recipe'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ recipe?: RecipeDefinition }>(event)
  const recipe = body?.recipe

  if (!recipe || !recipe.hostname || !recipe.validationUrl) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid recipe: hostname and validationUrl are required',
    })
  }

  try {
    await saveCustomProfile(recipe)
    return {
      ok: true,
      recipe,
    }
  } catch (error: any) {
    throw createError({
      statusCode: 500,
      statusMessage: error.message || 'Failed to save recipe',
    })
  }
})
