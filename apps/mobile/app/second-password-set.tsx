import { useNav } from '../src/nav/useNav';
import { SecondPasswordReadyScreen } from '../src/screens/SecondPasswordReadyScreen';

export default function SecondPasswordSetRoute() {
  const nav = useNav();
  return (
    <SecondPasswordReadyScreen
      onDone={() => {
        nav.goTo('/advanced-security');
      }}
    />
  );
}
