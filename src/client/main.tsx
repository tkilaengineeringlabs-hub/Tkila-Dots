import './connectors/connectors.css';
import './routines/routines.css';
import './capabilities/capabilities.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './style.css';
import './editor.css';
import './theme/tokens.css';
import './theme';
import './dots/dots.css';
import './tasks/tasks.css';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
