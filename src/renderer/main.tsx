import React from 'react'
import ReactDOM from 'react-dom/client'
import { MotionConfig } from 'framer-motion'
import { Toaster } from 'sonner'
import { QuickCaptureApp } from '@renderer/features/capture/QuickCaptureApp'
import { ReminderPopupApp } from '@renderer/features/reminders/ReminderPopupApp'
import { App } from './App'
import './styles/ocean-glass.css'

const params = new URLSearchParams(window.location.search)
const windowType = params.get('window')
const isCaptureWindow = windowType === 'capture'
const isReminderWindow = windowType === 'reminder'

if (isCaptureWindow || isReminderWindow) {
  document.documentElement.dataset.windowMode = 'transparent'
}

const rootElement = document.getElementById('root')
if (!rootElement) {
  throw new Error('Root element #root not found')
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      {isCaptureWindow ? (
        <QuickCaptureApp />
      ) : isReminderWindow ? (
        <ReminderPopupApp />
      ) : (
        <>
          <App />
          <Toaster
            position="bottom-right"
            richColors
            toastOptions={{
              style: {
                borderRadius: '14px',
                fontFamily: '"Be Vietnam Pro", Inter, system-ui, sans-serif'
              }
            }}
          />
        </>
      )}
    </MotionConfig>
  </React.StrictMode>
)
