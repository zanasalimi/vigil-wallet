import { ChangePasswordScreen } from '../src/screens/ChangePasswordScreen';
import { useNav } from '../src/nav/useNav';

export default function ChangePasswordRoute() {
  const nav = useNav();
  return (
    <ChangePasswordScreen
      onBack={() => {
        nav.back();
      }}
    />
  );
}
