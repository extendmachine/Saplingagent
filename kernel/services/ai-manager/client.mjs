// Compatibility for an application Agent copied from the original 1.0.2 release.
export async function openAIManager() {
  throw Object.assign(new Error('Configure an AI connection for this project.'), { code: 'SHARED_AI_DISABLED' });
}
