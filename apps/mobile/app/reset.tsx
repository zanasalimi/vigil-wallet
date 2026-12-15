import { ResetScreen } from '../src/screens/ResetScreen';
import { useNav } from '../src/nav/useNav';

export default function ResetRoute() {
  const nav = useNav();
  return (
    <ResetScreen
      onBack={() => {
        nav.back();
      }}
      onBackUp={() => {
        nav.replace('/backup');
      }}
    />
  );
}
