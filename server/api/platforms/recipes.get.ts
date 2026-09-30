import { listAllProfiles } from '../../utils/profiles'

export default defineEventHandler(async () => {
  try {
    const recipes = await listAllProfiles()
    return {
      ok: true,
      recipes,
      total: recipes.length,
    }
  } catch (error: any) {
    return {
      ok: false,
      recipes: [],
      error: error.message || 'Failed to list recipes',
    }
  }
})
