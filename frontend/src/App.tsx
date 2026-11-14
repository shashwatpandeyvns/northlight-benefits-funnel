import { useEffect } from 'react';
import { guardRedirect, parseRoute } from './lib/guards';
import { navigate, usePath } from './lib/router';
import { useAppState } from './lib/store';
import { ContactScreen } from './screens/ContactScreen';
import { EmailScreen } from './screens/EmailScreen';
import { LegalScreen } from './screens/LegalScreen';
import { QuestionScreen } from './screens/QuestionScreen';
import { ResultScreen } from './screens/ResultScreen';
import { StartScreen } from './screens/StartScreen';

export function App() {
  const path = usePath();
  const state = useAppState();
  const route = parseRoute(path);
  const redirect = guardRedirect(route, state);

  useEffect(() => {
    if (redirect !== null) navigate(redirect, { replace: true });
  }, [redirect]);

  // Every route change starts at the top (a long option list must not leave the next step scrolled away).
  useEffect(() => {
    (document.scrollingElement ?? document.documentElement).scrollTop = 0;
  }, [path]);

  if (redirect !== null) return null;

  switch (route.kind) {
    case 'question':
      return <QuestionScreen key={route.id} questionId={route.id} />;
    case 'email':
      return <EmailScreen />;
    case 'contact':
      return <ContactScreen />;
    case 'result':
      return <ResultScreen />;
    case 'legal':
      return <LegalScreen kind={route.page} />;
    default:
      return <StartScreen />;
  }
}
