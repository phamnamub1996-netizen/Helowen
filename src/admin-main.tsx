import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import FirebaseErrorBoundary from './components/FirebaseErrorBoundary';
import StandaloneAdminApp from './pages/StandaloneAdminApp';

const mountNode = document.getElementById('admin-root') ?? document.getElementById('root');

if (mountNode) {
  createRoot(mountNode).render(
    <StrictMode>
      <FirebaseErrorBoundary>
        <StandaloneAdminApp />
      </FirebaseErrorBoundary>
    </StrictMode>,
  );
}
