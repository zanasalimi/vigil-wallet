import { SecondWalletScreen } from '../src/screens/SecondWalletScreen';
import { useNav } from '../src/nav/useNav';

export default function SecondWalletRoute() {
  const nav = useNav();
  return (
    <SecondWalletScreen
      onBack={() => {
        nav.back();
      }}
    />
  );
}
