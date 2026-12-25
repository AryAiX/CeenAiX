import { RouterProvider } from 'react-router-dom';
import { PhoneRemindersSync } from './components/PhoneRemindersSync';
import { PreviewPinGate } from './components/PreviewPinGate';
import { AuthProvider } from './lib/auth-context';
import { router } from './lib/router';

function App() {
  return (
    <AuthProvider>
      <PhoneRemindersSync />
      <PreviewPinGate>
        <RouterProvider router={router} />
      </PreviewPinGate>
    </AuthProvider>
  );
}

export default App;
