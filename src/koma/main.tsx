import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { KomaApp } from './KomaApp'
import '../styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <KomaApp />
  </StrictMode>,
)
