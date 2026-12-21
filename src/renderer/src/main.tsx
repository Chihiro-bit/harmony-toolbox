import { createRoot } from 'react-dom/client'
import App from './App'
import ScreenPage from './pages/Screen'
import { AppProvider } from './state'
import { UiProvider } from './ui'
import './styles.css'

const casting = window.location.hash === '#cast'
if (casting) document.title = '屏幕控制 · 鸿蒙工具箱'

createRoot(document.getElementById('root')!).render(
  <AppProvider>
    <UiProvider>
      {casting ? <ScreenPage /> : <App />}
    </UiProvider>
  </AppProvider>
)
