// First, so every stylesheet the app imports can override a text role.
import './styles/text.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { queryClient, sessionQuery } from './api/queries';
import { App } from './app/App';
import { inBackground } from './app/background';
import { createBrowserRouter } from './app/router';
import { routes } from './app/routes';
import { showFirstScreen } from './app/screen-move';
import { startAmounts } from './components/hidden-amounts';
import { startTheme } from './features/theme/theme';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/forms.css';
import './styles/theme.css';
import './styles/motion.css';

startTheme();
startAmounts();
const router = createBrowserRouter(routes);

// index.html holds the root, empty, then the boot screen over it until the first screen is whole.
const root = document.body.firstElementChild;
if (root?.id !== 'root') throw new Error('Missing #root element');
const app = createRoot(root);
inBackground(
  showFirstScreen(
    // Whether this browser is signed in decides the first screen. A failure shows there.
    queryClient.prefetchQuery(sessionQuery),
    () =>
      app.render(
        <StrictMode>
          <App router={router} />
        </StrictMode>,
      ),
    root.nextElementSibling,
  ),
);
