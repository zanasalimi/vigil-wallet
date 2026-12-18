import { BackupFileScreen } from '../src/screens/BackupFileScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function BackupFileRoute() {
  const nav = useNav();
  return (
    <BackupFileScreen
      onLeave={(failed) => {
        // A save that did not finish is told on the Backup page, in its banner and its card.
        if (failed) nav.replace(withParams('/backup', { failed: '1' }));
        else nav.back();
      }}
    />
  );
}
