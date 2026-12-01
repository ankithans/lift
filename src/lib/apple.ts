import { api } from '../../convex/_generated/api'
import { getConvex } from './convex'

export const APPLE_SERVICES_ID = import.meta.env.VITE_APPLE_SERVICES_ID as string | undefined
const SCRIPT = 'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js'

type AppleAnswer = {
  authorization: { id_token: string; code: string }
  user?: { name?: { firstName?: string; lastName?: string } }
}
type AppleId = {
  auth: {
    init(config: { clientId: string; scope: string; redirectURI: string; usePopup: boolean; nonce: string }): void
    signIn(): Promise<AppleAnswer>
  }
}
declare global {
  interface Window {
    AppleID?: AppleId
  }
}
const appleId = () => window.AppleID

let loading: Promise<void> | null = null
function loadScript() {
  loading ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement('script')
    tag.src = SCRIPT
    tag.async = true
    tag.onload = () => resolve()
    tag.onerror = () => {
      loading = null
      reject(new Error('Apple sign-in could not load.'))
    }
    document.head.appendChild(tag)
  })
  return loading
}

export async function prepareApple(): Promise<string | null> {
  if (!APPLE_SERVICES_ID) return null
  await loadScript()
  const nonce = await getConvex().mutation(api.signin.nonce, {})
  appleId()?.auth.init({
    clientId: APPLE_SERVICES_ID,
    scope: 'name email',
    redirectURI: `${window.location.origin}/signin`,
    usePopup: true,
    nonce,
  })
  return nonce
}

export async function appleCredential(nonce: string) {
  const id = appleId()
  if (!id) return null
  try {
    const answer = await id.auth.signIn()
    const name = [answer.user?.name?.firstName, answer.user?.name?.lastName].filter(Boolean).join(' ')
    return {
      token: answer.authorization.id_token,
      code: answer.authorization.code,
      nonce,
      ...(name ? { name } : {}),
    }
  } catch {
    return null
  }
}
