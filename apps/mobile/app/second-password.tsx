import { useNav } from '../src/nav/useNav';
import { SecondPasswordIntroScreen } from '../src/screens/SecondPasswordIntroScreen';

export default function SecondPasswordRoute() {
  const nav = useNav();
  return (
    <SecondPasswordIntroScreen
      onBack={() => {
        nav.back();
      }}
      onStart={() => {
        nav.open('/second-password-new');
      }}
    />
  );
}
