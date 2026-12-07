/*
 * The calls the portal makes to the AI providers when its platform's AI is set up (its ai/*.ts,
 * integrations/models.ts, embeddings.ts, media/transcription.ts): one tiny request per model to see
 * the key works, and the lists of models and voices to choose from. Only the vendors' fixed
 * addresses (Config.ai, which tests point elsewhere) and the address a provider was given are
 * called, never following a redirect, and in production never a private address. A key never goes
 * into an error. Change a request only together with the portal.
 */

export {
  type AiUrls,
  type Caller,
  type Server,
  isPrivateAddress,
  outbound,
  providerCall,
  providerFailure,
  checkServerEndpoint,
  normalEndpoint,
  keyHint,
  vendorBase,
  serverBase,
} from "./ai-providers/net.js";
export { checkLlm } from "./ai-providers/llm.js";
export {
  type ModelOption,
  type ListModelsResponse,
  listChatModels,
  listEmbeddingsModels,
  listAudioModels,
  checkEmbeddings,
} from "./ai-providers/models.js";
export {
  silence,
  checkTranscription,
  azureHosts,
  checkAzure,
  ELEVENLABS_BASE,
  checkElevenLabs,
  ELEVEN_SCRIBE_MODELS,
} from "./ai-providers/speech.js";
export {
  type AiVoiceOption,
  type ListAiVoicesResponse,
  OPENAI_VOICES,
  checkSpeechOutput,
  listVoices,
  readsIn,
  checkRealtime,
  checkDeepl,
} from "./ai-providers/voices.js";
