// Chat naming on agy runs each time on a home of its own, never agy's ~/.gemini or Orca's chat home,
// so its session lands in no history anyone reads; Orca removes the home once agy exits.

import { stat } from 'node:fs/promises'
import type { AcpLaunchSpec, AcpTextTaskHome } from '../acp/launch/acp-launch-contract'
import { reportAcpTextTaskSkipReason } from '../acp/text-task/acp-text-task-launch'
import type { AntigravityNamingDenialReason } from '../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'
import {
  requireLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { resolveAntigravityChatAuthConfig } from '../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import { agyCredentialPresence } from './agy-credential-presence'
import { antigravityKeyringFallbackMarker } from './native-credential-backend'
import { agySignsInWithPersonalGoogle, isAntigravityHostAccountHome } from './antigravity-host-acp'
import { agyHomeMayUseFileGateway } from './agy-non-google-auth'
import {
  agyOrcaHomeArgs,
  antigravityAgyNamingAccount,
  antigravityOrcaHomeFolder
} from './antigravity-agy-orca-home'
import {
  isAgySignInSelector,
  scrubAgyOrcaHomeEnvironment
} from './antigravity-agy-orca-home-environment'
import { antigravityUserHome } from './antigravity-chat-user-skills'
import { antigravityCanonicalAppDataDir } from './antigravity-session-store'

export type AntigravityNamingHomeSupport =
  | { supported: true; onAgyHome: boolean }
  | { supported: false; reason: 'unsupported-home' }

export type AntigravityNamingAdmissionResult =
  | { admitted: true }
  | { admitted: false; reason: Exclude<AntigravityNamingDenialReason, 'unsupported-home'> }

export function evaluateAntigravityNamingHomeSupport(
  chatHome: AgentSessionAccountHome
): AntigravityNamingHomeSupport {
  const onAgyHome = isAntigravityHostAccountHome(chatHome)
  if (!onAgyHome && !antigravityOrcaHomeFolder(chatHome)) {
    return { supported: false, reason: 'unsupported-home' }
  }
  return { supported: true, onAgyHome }
}

/** A naming run for a chat on agy's own home or one Orca owns, signed in as that chat is. */
export function antigravityChatNamingHome(
  orcaHomeSpec: AcpLaunchSpec,
  chatHome: AgentSessionAccountHome,
  folder: string
): AcpTextTaskHome | null {
  const support = evaluateAntigravityNamingHomeSupport(chatHome)
  if (!support.supported) {
    reportAcpTextTaskSkipReason(`admission-denied:${support.reason}`)
    return null
  }
  const { onAgyHome } = support
  const home = { variable: 'GEMINI_HOME', path: folder }
  const chatAppDataDir = antigravityCanonicalAppDataDir(
    requireLegacyAgentSessionAccountHome(chatHome).path,
    !onAgyHome
  )
  return {
    home,
    spec: {
      ...orcaHomeSpec,
      scrubEnvironment: scrubAgyOrcaHomeEnvironment,
      prepareSessionStore: undefined,
      prepareCopyStore: undefined,
      account: antigravityAgyNamingAccount(folder, chatAppDataDir),
      args: (options) => [...orcaHomeSpec.args(options), ...agyOrcaHomeArgs(home)]
    },
    admits: (launch) => admitsAntigravityNaming(onAgyHome, launch)
  }
}

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

/** Pure admission decision with exact denial reason; preserves short-circuit order. */
export async function evaluateAntigravityNamingAdmission(
  chatOnAgyHome: boolean,
  launch: Parameters<AcpTextTaskHome['admits']>[0]
): Promise<AntigravityNamingAdmissionResult> {
  const user = antigravityUserHome(launch.env)
  const { method } = resolveAntigravityChatAuthConfig(launch.antigravityChatAuth)
  // Personal chats follow agy's own settings/gateway on both homes; naming runs must not fall back to Google.
  if (
    chatOnAgyHome &&
    method !== 'gemini-api-key' &&
    method !== 'agent-platform' &&
    method !== 'oauth-personal'
  ) {
    return { admitted: false, reason: 'non-personal-auth-method' }
  }
  if (method === 'oauth-personal') {
    if (launch.envToDelete.some((key) => isAgySignInSelector(key))) {
      return { admitted: false, reason: 'sign-in-selector-stripped' }
    }
    if (!(await agySignsInWithPersonalGoogle(user))) {
      return { admitted: false, reason: 'non-personal-google-account' }
    }
    if (await agyHomeMayUseFileGateway(user, launch.env)) {
      return { admitted: false, reason: 'file-gateway-configured' }
    }
  }
  // After a keyring timeout agy may read either store, and a naming home lacks the note saying so.
  if (await exists(antigravityKeyringFallbackMarker(user))) {
    return { admitted: false, reason: 'keyring-fallback-marker' }
  }
  const presence = await agyCredentialPresence(user)
  const google = method === 'oauth-personal' || method === 'oauth-business'
  if (presence === 'present') {
    return { admitted: true }
  }
  if (presence === 'absent') {
    return google ? { admitted: false, reason: 'credentials-absent' } : { admitted: true }
  }
  return { admitted: false, reason: 'credentials-locked' }
}

/** Naming never asks for a keyring unlock, and runs only where its home signs in as the chat. */
export async function admitsAntigravityNaming(
  chatOnAgyHome: boolean,
  launch: Parameters<AcpTextTaskHome['admits']>[0]
): Promise<boolean> {
  const result = await evaluateAntigravityNamingAdmission(chatOnAgyHome, launch)
  if (!result.admitted) {
    reportAcpTextTaskSkipReason(`admission-denied:${result.reason}`)
    return false
  }
  return true
}
