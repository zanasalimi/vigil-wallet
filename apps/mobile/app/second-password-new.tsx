import { useNav } from '../src/nav/useNav';
import { SecondPasswordCreateScreen } from '../src/screens/SecondPasswordCreateScreen';

export default function SecondPasswordNewRoute() {
  const nav = useNav();
  return (
    <SecondPasswordCreateScreen
      onBack={() => {
        nav.back();
      }}
      onSet={() => {
        nav.replace('/second-password-set');
      }}
    />
  );
}
