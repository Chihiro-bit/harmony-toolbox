/// <reference types="vite/client" />
import type { ToolboxApi } from '@shared/types'

declare global {
  interface Window {
    toolbox: ToolboxApi
  }
}

export {}
