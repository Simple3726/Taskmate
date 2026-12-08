import type { TaskmateBridgeApi } from './index'

declare global {
  interface Window {
    taskmate?: TaskmateBridgeApi
  }
}
