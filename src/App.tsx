import { RouterProvider } from 'react-router-dom';
import { PhonePushSync } from './components/PhonePushSync';
import { PhoneRemindersSync } from './components/PhoneRemindersSync';
import { PreviewPinGate } from './components/PreviewPinGate';
import { AuthProvider } from './lib/auth-context';
import { router } from './lib/router';

function App() {
  return (
    <AuthProvider>
      <PhoneRemindersSync />
      <PhonePushSync />
      <PreviewPinGate>
        <RouterProvider router={router} />
      </PreviewPinGate>
    </AuthProvider>
  );
}

export default App;
