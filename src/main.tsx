import React, { useLayoutEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import App from './App'
import SmsPreferences from './components/SmsPreferences'
import AccountEmailAction from './components/AccountEmailAction'
import { BackendAccountProvider } from './lib/BackendAccountContext'
import { apiConnectionRequested } from './lib/apiTransport'
import { emailActionFromHash } from './lib/emailAction'
import { smsPreferencesPath } from './lib/smsPreferences'
import './index.css'
import './auth-connection.css'

function consumeEmailAction() {
  const action = emailActionFromHash(window.location.hash)
  if (action) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  return action
}
const initialEmailAction = consumeEmailAction()
const smsPage = window.location.pathname.replace(/\/$/, '') === smsPreferencesPath
const retiredPreviews = new Set([
  'stagelink-git-integration-connected-booking-journey-nezz77.vercel.app',
  'stagelink-git-integration-connected-booking-conversation-nezz77.vercel.app',
  'stagelink-git-integration-connected-email-campaigns-nezz77.vercel.app',
  'stagelink-git-integration-live-support-cases-nezz77.vercel.app',
  'stagelink-pm607yq0w-nezz77.vercel.app',
])
const retiredPreview = retiredPreviews.has(window.location.hostname)
const currentSite = 'https://stagelink-kohl.vercel.app/'

function Root() {
  const [emailRoute, setEmailRoute] = useState(initialEmailAction ? { action: initialEmailAction, version: 0 } : null)
  const emailAction = emailRoute?.action ?? null
  useLayoutEffect(() => {
    const read = () => { const action = consumeEmailAction(); if (action) setEmailRoute(previous => ({ action, version: (previous?.version ?? 0) + 1 })) }
    window.addEventListener('hashchange', read, true)
    return () => window.removeEventListener('hashchange', read, true)
  }, [])
  if (retiredPreview) {
    document.title = 'Outdated preview | StageLink'
    return <main className="sl-email-page"><section className="sl-email-card" aria-labelledby="retired-preview-title">
      <h1 id="retired-preview-title">Outdated StageLink preview</h1>
      <p>For account access, open the current site and request a fresh email from there.</p>
      <a className="btn-primary" href={currentSite}>Open current StageLink</a>
    </section></main>
  }
  document.title = !apiConnectionRequested ? 'Outdated demo | StageLink' :
    emailAction ? 'Account confirmation | StageLink' : smsPage ? 'SMS preferences | StageLink' : 'StageLink'
  return <BackendAccountProvider>
    {!apiConnectionRequested && <aside className="sl-outdated-demo" aria-label="Demo status">
      <strong>Outdated demo</strong> <a href={currentSite}>Open current StageLink</a>
    </aside>}
    {emailAction ? <AccountEmailAction key={emailRoute?.version} action={emailAction} /> :
      smsPage ? <SmsPreferences /> : <><App /><Analytics /></>}
  </BackendAccountProvider>
}
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><Root /></React.StrictMode>)
