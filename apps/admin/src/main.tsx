import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AuthProvider } from './auth';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('ไม่พบจุดแสดงผลของหน้าหลังบ้าน');

createRoot(root).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);
